import {
  generateHeuristicQuestions,
  generateLocalAiQuestions,
  probeLocalAiRuntime,
} from './prompt-suggester.js';
import { deleteReflection, loadReflectionsForTrip, saveReflection } from './scan-cache.js';

const aiPromptCache = new Map();

/**
 * Grain-aware Chat-Dialogue Narrative & Audio/Video/Text Reflection Composer.
 *
 * - Permissions (`getUserMedia`) are requested ONLY when the user explicitly
 *   taps Voice or Video.
 * - Releases camera & microphone tracks immediately on Stop or Cancel.
 * - Persists all trip, stop, and day narrations in IndexedDB under `tripKey`
 *   with `grain` + `grainLabel` metadata so lower grains automatically roll up
 *   into the trip's unified narrative thread.
 */

export function stableTripKey(trip) {
  if (!trip) return '';
  const seg =
    (trip.segments || []).find((s) => s.role === 'primary_destination') ||
    (trip.segments || [])[0];
  const lat = seg ? Math.round(seg.centroidLat * 10) / 10 : 0;
  const lon = seg ? Math.round(seg.centroidLon * 10) / 10 : 0;
  return `${trip.startDay}_${lat.toFixed(1)}_${lon.toFixed(1)}`;
}

function pickSupportedMime(kind) {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates =
    kind === 'video'
      ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
      : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function formatDuration(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function buildGrainPrompts(grainInfo, trip, osmCache) {
  if (grainInfo.grain === 'day') {
    const place = grainInfo.stopLabel || trip.destinationLabel || 'this stop';
    const day = grainInfo.dayLabel || grainInfo.day;
    const count = grainInfo.photoCount || 0;
    return [
      `On ${day} in ${place} (${count} photos), what moment stood out that the camera didn't quite capture?`,
      `How did the rhythm of ${day} start and end in ${place}?`,
      `Who were you with or talking to during ${day}, and what lingered from it?`,
    ];
  }
  if (grainInfo.grain === 'stop' && grainInfo.segment) {
    const seg = grainInfo.segment;
    const place = seg.place?.shortLabel || seg.place?.label || 'this stop';
    return [
      `Arriving in ${place} (${seg.observedDays}d, ${seg.photoCount} photos) — what was your first impression?`,
      `What small corner, meal, or routine in ${place} would you go back to first?`,
      `How did ${place} contrast with the rest of ${trip.destinationLabel || 'this trip'}?`,
    ];
  }
  return generateHeuristicQuestions(trip, osmCache).slice(0, 4);
}

export function createReflectionSection(trip, { onLockNav, onCountChanged, osmCache = null } = {}) {
  let activeTrip = trip;
  let activeOsmCache = osmCache;
  const tripKey = stableTripKey(trip);

  let activeGrain = {
    grain: 'trip',
    key: 'trip',
    label: trip.destinationLabel || trip.title || 'Trip',
    breadcrumb: [trip.destinationLabel || trip.title || 'Trip'],
    segment: null,
    day: null,
    dayLabel: null,
    stopLabel: null,
    photoCount: trip.awayPhotoCount ?? trip.photoCount ?? 0,
  };

  const wrap = document.createElement('div');
  wrap.className = 'reflections-wrap narrative-dialogue';

  // Header: grain breadcrumb + local AI button
  const headEl = document.createElement('div');
  headEl.className = 'narrative-head';

  const breadcrumbEl = document.createElement('div');
  breadcrumbEl.className = 'narrative-breadcrumb';

  const headRight = document.createElement('div');
  headRight.className = 'narrative-head-actions';

  const aiStatusEl = document.createElement('span');
  aiStatusEl.className = 'narrative-ai-status mono';
  aiStatusEl.hidden = true;

  const aiBtn = document.createElement('button');
  aiBtn.type = 'button';
  aiBtn.className = 'text-link reflection-ai-link';
  aiBtn.textContent = 'Ask local AI';

  headRight.append(aiStatusEl, aiBtn);
  headEl.append(breadcrumbEl, headRight);

  // Dialogue thread: AI guide bubble + saved user narration bubbles
  const threadEl = document.createElement('div');
  threadEl.className = 'narrative-thread';

  const aiBubbleEl = document.createElement('div');
  aiBubbleEl.className = 'narrative-bubble is-ai';

  const savedListEl = document.createElement('div');
  savedListEl.className = 'narrative-saved-stream';

  threadEl.append(aiBubbleEl, savedListEl);

  // Bottom chat composer bar (or active recording/preview strip)
  const composerEl = document.createElement('div');
  composerEl.className = 'narrative-composer';

  wrap.append(headEl, threadEl, composerEl);

  let activeStream = null;
  let recorder = null;
  let chunks = [];
  let timerId = null;
  let startedAt = 0;
  let draftBlob = null;
  let draftKind = null;
  let draftMime = '';
  let draftDuration = 0;
  let aiRunning = false;
  let destroyed = false;
  let activeTextInput = null;
  const objectUrls = [];

  const getCacheKey = () => `${tripKey}::${activeGrain.key}`;
  let currentQuestions = aiPromptCache.get(getCacheKey())?.questions || buildGrainPrompts(activeGrain, activeTrip, activeOsmCache);
  let promptSourceNote = aiPromptCache.get(getCacheKey())?.note || '';
  let selectedPrompt = currentQuestions[0] || '';

  const renderBreadcrumb = () => {
    breadcrumbEl.replaceChildren();
    const tag = document.createElement('span');
    tag.className = 'narrative-grain-pill mono';
    tag.textContent = activeGrain.grain === 'day' ? 'Day' : activeGrain.grain === 'stop' ? 'Stop' : 'Trip';
    breadcrumbEl.appendChild(tag);

    const crumbText = document.createElement('span');
    crumbText.className = 'narrative-crumb-path';
    crumbText.textContent = (activeGrain.breadcrumb || [activeGrain.label]).join(' › ');
    breadcrumbEl.appendChild(crumbText);
  };

  const renderAiBubble = () => {
    aiBubbleEl.replaceChildren();

    const sender = document.createElement('div');
    sender.className = 'narrative-bubble-meta';
    sender.textContent = promptSourceNote
      ? `Story Guide · ${promptSourceNote}`
      : `Story Guide · ${activeGrain.label}`;

    const activeQ = document.createElement('p');
    activeQ.className = 'narrative-ai-question';
    activeQ.textContent = selectedPrompt || currentQuestions[0] || 'What stands out most from this part of the journey?';

    const chips = document.createElement('div');
    chips.className = 'narrative-prompt-chips';
    currentQuestions.forEach((q, idx) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'narrative-prompt-chip' + (q === selectedPrompt ? ' is-selected' : '');
      chip.textContent = `Prompt ${idx + 1}`;
      chip.title = q;
      chip.addEventListener('click', () => {
        selectedPrompt = q;
        renderAiBubble();
        activeTextInput?.focus();
      });
      chips.appendChild(chip);
    });

    aiBubbleEl.append(sender, activeQ, chips);
  };

  const cleanupStream = () => {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
    if (activeStream) {
      for (const track of activeStream.getTracks()) {
        try {
          track.stop();
        } catch {}
      }
      activeStream = null;
    }
    recorder = null;
    onLockNav?.(false);
  };

  const renderSavedList = async () => {
    for (const u of objectUrls.splice(0)) {
      try {
        URL.revokeObjectURL(u);
      } catch {}
    }
    const items = await loadReflectionsForTrip(tripKey).catch(() => []);
    if (destroyed) return;
    savedListEl.replaceChildren();
    if (items.length === 0) return;

    // Show chronological order like a dialogue
    const ordered = [...items].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

    for (const item of ordered) {
      const bubble = document.createElement('div');
      bubble.className = 'narrative-bubble is-user';
      if (item.grainKey && item.grainKey === activeGrain.key) {
        bubble.classList.add('is-active-grain');
      }

      const meta = document.createElement('div');
      meta.className = 'narrative-bubble-meta';

      const leftMeta = document.createElement('span');
      const grainTag = item.grainLabel ? `${item.grainLabel} · ` : '';
      const kindLabel =
        item.kind === 'video' ? 'Video' : item.kind === 'text' ? 'Note' : 'Voice';
      const durPart = item.kind === 'text' ? '' : ` · ${formatDuration(item.durationSec)}`;
      const dateStr = new Date(item.createdAt).toLocaleDateString();
      leftMeta.textContent = `${grainTag}${kindLabel}${durPart} · ${dateStr}`;

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'text-link danger-link';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        await deleteReflection(item.id).catch(() => {});
        await renderSavedList();
        onCountChanged?.();
      });

      meta.append(leftMeta, delBtn);
      bubble.appendChild(meta);

      if (item.note) {
        const promptRef = document.createElement('div');
        promptRef.className = 'narrative-prompt-ref';
        promptRef.textContent = `Re: ${item.note}`;
        bubble.appendChild(promptRef);
      }

      if (item.kind === 'text' && item.text) {
        const body = document.createElement('p');
        body.className = 'reflection-text-body';
        body.textContent = item.text;
        bubble.appendChild(body);
      } else if (item.blob instanceof Blob) {
        const url = URL.createObjectURL(item.blob);
        objectUrls.push(url);
        if (item.kind === 'video') {
          const video = document.createElement('video');
          video.className = 'reflection-video';
          video.controls = true;
          video.playsInline = true;
          video.src = url;
          bubble.appendChild(video);
        } else {
          const audio = document.createElement('audio');
          audio.className = 'reflection-audio';
          audio.controls = true;
          audio.src = url;
          bubble.appendChild(audio);
        }
      }

      savedListEl.appendChild(bubble);
    }
  };

  const renderChatBar = () => {
    cleanupStream();
    draftBlob = null;
    composerEl.replaceChildren();

    const bar = document.createElement('div');
    bar.className = 'narrative-chat-bar';

    const textInput = document.createElement('textarea');
    textInput.className = 'narrative-chat-input';
    textInput.rows = 1;
    textInput.placeholder = `Narrate ${activeGrain.label} or reply to prompt… (⌘↵)`;
    textInput.setAttribute('aria-label', `Write a narration for ${activeGrain.label}`);
    activeTextInput = textInput;

    const actions = document.createElement('div');
    actions.className = 'narrative-chat-actions';

    const voiceBtn = document.createElement('button');
    voiceBtn.type = 'button';
    voiceBtn.className = 'btn btn-small';
    voiceBtn.textContent = 'Voice';
    voiceBtn.addEventListener('click', () => startRecording('audio'));

    const videoBtn = document.createElement('button');
    videoBtn.type = 'button';
    videoBtn.className = 'btn btn-small';
    videoBtn.textContent = 'Video';
    videoBtn.addEventListener('click', () => startRecording('video'));

    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.className = 'btn btn-primary btn-small';
    sendBtn.textContent = 'Send';
    sendBtn.disabled = true;

    const commitText = async () => {
      const text = textInput.value.trim();
      if (!text) return;
      sendBtn.disabled = true;
      try {
        await saveReflection({
          tripKey,
          grain: activeGrain.grain,
          grainKey: activeGrain.key,
          grainLabel: activeGrain.label,
          kind: 'text',
          mimeType: 'text/plain',
          durationSec: 0,
          note: selectedPrompt || '',
          text,
          createdAt: Date.now(),
        });
        textInput.value = '';
        textInput.style.height = 'auto';
        await renderSavedList();
        onCountChanged?.();
      } catch {
        sendBtn.disabled = false;
      }
    };

    textInput.addEventListener('input', () => {
      sendBtn.disabled = textInput.value.trim().length === 0;
      textInput.style.height = 'auto';
      textInput.style.height = `${Math.min(140, textInput.scrollHeight)}px`;
    });
    textInput.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        commitText();
      }
    });
    sendBtn.addEventListener('click', commitText);

    actions.append(voiceBtn, videoBtn, sendBtn);
    bar.append(textInput, actions);
    composerEl.appendChild(bar);
  };

  const showPreviewStep = () => {
    composerEl.replaceChildren();
    activeTextInput = null;
    const url = URL.createObjectURL(draftBlob);
    objectUrls.push(url);

    if (draftKind === 'video') {
      const video = document.createElement('video');
      video.className = 'reflection-video';
      video.controls = true;
      video.playsInline = true;
      video.src = url;
      composerEl.appendChild(video);
    } else {
      const audio = document.createElement('audio');
      audio.className = 'reflection-audio';
      audio.controls = true;
      audio.src = url;
      composerEl.appendChild(audio);
    }

    const noteInput = document.createElement('input');
    noteInput.type = 'text';
    noteInput.className = 'reflection-note-input';
    noteInput.placeholder = `Optional note for ${activeGrain.label}`;
    noteInput.value = selectedPrompt || '';
    noteInput.maxLength = 140;

    const row = document.createElement('div');
    row.className = 'reflection-choice-row';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-primary btn-small';
    saveBtn.textContent = `Save to ${activeGrain.label}`;
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      try {
        await saveReflection({
          tripKey,
          grain: activeGrain.grain,
          grainKey: activeGrain.key,
          grainLabel: activeGrain.label,
          kind: draftKind,
          mimeType: draftMime || draftBlob.type,
          durationSec: draftDuration,
          note: noteInput.value.trim(),
          blob: draftBlob,
          createdAt: Date.now(),
        });
        renderChatBar();
        await renderSavedList();
        onCountChanged?.();
      } catch {
        saveBtn.disabled = false;
      }
    });

    const discardBtn = document.createElement('button');
    discardBtn.type = 'button';
    discardBtn.className = 'text-link';
    discardBtn.textContent = 'Discard';
    discardBtn.addEventListener('click', renderChatBar);

    row.append(saveBtn, discardBtn);
    composerEl.append(noteInput, row);
  };

  const startRecording = async (kind) => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      composerEl.replaceChildren();
      const err = document.createElement('p');
      err.className = 'reflection-error';
      err.textContent = 'Audio/video recording is not supported in this browser.';
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'text-link';
      back.textContent = 'Back';
      back.addEventListener('click', renderChatBar);
      composerEl.append(err, back);
      return;
    }

    try {
      activeStream = await navigator.mediaDevices.getUserMedia(
        kind === 'video' ? { audio: true, video: { facingMode: 'user' } } : { audio: true },
      );
    } catch (err) {
      composerEl.replaceChildren();
      const msg = document.createElement('p');
      msg.className = 'reflection-error';
      msg.textContent = `Permission declined: ${err?.message || 'camera/microphone unavailable'}`;
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'text-link';
      back.textContent = 'Back';
      back.addEventListener('click', renderChatBar);
      composerEl.append(msg, back);
      return;
    }

    onLockNav?.(true);
    chunks = [];
    draftKind = kind;
    draftMime = pickSupportedMime(kind);
    recorder = draftMime
      ? new MediaRecorder(activeStream, { mimeType: draftMime })
      : new MediaRecorder(activeStream);

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = () => {
      draftDuration = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      draftBlob = new Blob(chunks, {
        type: draftMime || recorder?.mimeType || (kind === 'video' ? 'video/webm' : 'audio/webm'),
      });
      cleanupStream();
      showPreviewStep();
    };

    composerEl.replaceChildren();
    activeTextInput = null;

    if (kind === 'video') {
      const liveVideo = document.createElement('video');
      liveVideo.className = 'reflection-video';
      liveVideo.muted = true;
      liveVideo.autoplay = true;
      liveVideo.playsInline = true;
      liveVideo.srcObject = activeStream;
      composerEl.appendChild(liveVideo);
    }

    const bar = document.createElement('div');
    bar.className = 'reflection-recording-bar';

    const dot = document.createElement('span');
    dot.className = 'rec-dot';
    dot.setAttribute('aria-hidden', 'true');

    const elapsed = document.createElement('span');
    elapsed.className = 'rec-timer mono';
    elapsed.textContent = '00:00';

    const grainNote = document.createElement('span');
    grainNote.className = 'narrative-ai-status mono';
    grainNote.textContent = `Recording for ${activeGrain.label}`;

    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'btn btn-primary btn-small';
    stopBtn.textContent = 'Stop';
    stopBtn.addEventListener('click', () => {
      if (recorder && recorder.state !== 'inactive') {
        recorder.stop();
      }
    });

    bar.append(dot, elapsed, grainNote, stopBtn);
    composerEl.appendChild(bar);

    startedAt = Date.now();
    timerId = setInterval(() => {
      elapsed.textContent = formatDuration((Date.now() - startedAt) / 1000);
    }, 250);
    recorder.start();
  };

  aiBtn.addEventListener('click', async () => {
    if (aiRunning) return;
    aiRunning = true;
    aiBtn.disabled = true;
    aiStatusEl.hidden = false;
    aiStatusEl.textContent = 'Thinking locally…';

    const contextTrip =
      activeGrain.grain === 'stop' && activeGrain.segment
        ? {
            ...activeTrip,
            destinationLabel: activeGrain.label,
            segments: [activeGrain.segment],
          }
        : activeTrip;

    const result = await generateLocalAiQuestions(contextTrip, {
      osmCache: activeOsmCache,
      onProgress: (info) => {
        if (destroyed) return;
        if (info?.message) {
          aiStatusEl.hidden = false;
          aiStatusEl.textContent = info.message;
        }
      },
    });

    aiRunning = false;
    if (destroyed) return;
    aiBtn.disabled = false;

    if (result.source === 'chrome-ai' || result.source === 'transformers-js') {
      currentQuestions = result.questions.slice(0, 4);
      promptSourceNote = result.model;
      aiPromptCache.set(getCacheKey(), { questions: currentQuestions, note: promptSourceNote });
      selectedPrompt = currentQuestions[0] || '';
      aiStatusEl.hidden = true;
    } else {
      aiStatusEl.textContent = 'Using geo prompts';
    }
    renderAiBubble();
  });

  const setGrain = (nextGrain) => {
    if (destroyed || !nextGrain) return;
    activeGrain = { ...activeGrain, ...nextGrain };
    const cached = aiPromptCache.get(getCacheKey());
    currentQuestions = cached ? cached.questions : buildGrainPrompts(activeGrain, activeTrip, activeOsmCache);
    promptSourceNote = cached ? cached.note : '';
    selectedPrompt = currentQuestions[0] || '';
    renderBreadcrumb();
    renderAiBubble();
    if (!activeStream && !draftBlob) {
      renderChatBar();
    }
    renderSavedList();
  };

  const openComposer = () => {
    if (!activeStream && !draftBlob) {
      activeTextInput?.focus();
      composerEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  const refreshGeoContext = (updatedTrip, updatedOsmCache) => {
    if (destroyed) return;
    if (updatedTrip) activeTrip = updatedTrip;
    if (updatedOsmCache) activeOsmCache = updatedOsmCache;
    if (!aiPromptCache.has(getCacheKey())) {
      currentQuestions = buildGrainPrompts(activeGrain, activeTrip, activeOsmCache);
      selectedPrompt = currentQuestions[0] || '';
      renderAiBubble();
    }
  };

  renderBreadcrumb();
  renderAiBubble();
  renderChatBar();
  renderSavedList();

  // Auto-upgrade trip-level prompts with zero-download Chrome Built-in AI if ready
  if (!aiPromptCache.has(getCacheKey())) {
    probeLocalAiRuntime()
      .then(async (probe) => {
        if (destroyed || probe?.kind !== 'chrome-ai' || !probe.ready || activeGrain.grain !== 'trip') return;
        const result = await generateLocalAiQuestions(activeTrip, { osmCache: activeOsmCache });
        if (destroyed || result.source !== 'chrome-ai' || activeGrain.grain !== 'trip') return;
        currentQuestions = result.questions.slice(0, 4);
        promptSourceNote = result.model;
        aiPromptCache.set(getCacheKey(), { questions: currentQuestions, note: promptSourceNote });
        selectedPrompt = currentQuestions[0] || '';
        renderAiBubble();
      })
      .catch(() => {});
  }

  return {
    element: wrap,
    openComposer,
    refreshGeoContext,
    setGrain,
    destroy: () => {
      destroyed = true;
      cleanupStream();
      for (const u of objectUrls) {
        try {
          URL.revokeObjectURL(u);
        } catch {}
      }
    },
  };
}
