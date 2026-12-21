import {
  generateHeuristicQuestions,
  generateLocalAiQuestions,
} from './prompt-suggester.js';
import { deleteReflection, loadReflectionsForTrip, saveReflection } from './scan-cache.js';

const aiPromptCache = new Map();

/**
 * Quiet, full-width grain-aware Narrative Composer (Text + Voice + Video).
 *
 * Grounded in multi-persona review (Dieter Rams, Design Critic, Yoga Instructor, Art Collector):
 * - Full-width borderless writing surface ("What do you remember?"), 130-150px resting height.
 * - One warm, grounded serif prompt at a time with a subtle cycle button (no 4-question exam wall).
 * - Automatically follows active grain (Trip -> Stop -> Day) from the sidebar.
 * - Saved entries render below the composer so writing always stays anchored to the map.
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
    return [
      `On ${day} in ${place}, what moment stood out that the camera didn't quite capture?`,
      `What sound, meal, or conversation lingered from ${day} in ${place}?`,
      `How did ${day} feel different from the day before?`,
    ];
  }
  if (grainInfo.grain === 'stop' && grainInfo.segment) {
    const place = grainInfo.segment.place?.shortLabel || grainInfo.segment.place?.label || 'this place';
    return [
      `What small corner, meal, or routine in ${place} would you return to first?`,
      `What was your first impression arriving in ${place}?`,
      `What shifted in pace or mood once you reached ${place}?`,
    ];
  }
  const raw = generateHeuristicQuestions(trip, osmCache);
  const primary =
    (trip.segments || []).find((s) => s.role === 'primary_destination')?.place?.shortLabel ||
    trip.destinationLabel ||
    'this trip';
  const warmDefaults = [
    `What moment in ${primary} stood out that the camera didn't quite capture?`,
    `What small corner, meal, or conversation in ${primary} still lingers with you?`,
  ];
  // Prefer warm human questions first, filter out stats-heavy phrasing if possible
  const filtered = raw.filter((q) => !/photo output|travel distance|concentrated/i.test(q));
  return [...new Set([...warmDefaults, ...filtered])].slice(0, 4);
}

export function createReflectionSection(trip, { onLockNav, onCountChanged, osmCache = null } = {}) {
  let activeTrip = trip;
  let activeOsmCache = osmCache;
  const tripKey = stableTripKey(trip);

  let activeGrain = {
    grain: 'trip',
    key: 'trip',
    label: trip.destinationLabel || trip.title || 'this trip',
    segment: null,
    day: null,
    dayLabel: null,
    stopLabel: null,
  };

  const wrap = document.createElement('div');
  wrap.className = 'reflections-wrap narrative-surface';

  // Top quiet single-prompt line
  const promptRow = document.createElement('div');
  promptRow.className = 'narrative-prompt-row';

  const promptTextEl = document.createElement('p');
  promptTextEl.className = 'narrative-single-prompt';

  const promptControls = document.createElement('div');
  promptControls.className = 'narrative-prompt-controls';

  const cycleBtn = document.createElement('button');
  cycleBtn.type = 'button';
  cycleBtn.className = 'text-link narrative-subtle-link';
  cycleBtn.textContent = 'Another prompt';

  const aiBtn = document.createElement('button');
  aiBtn.type = 'button';
  aiBtn.className = 'text-link narrative-subtle-link';
  aiBtn.textContent = 'Inspire with AI';

  promptControls.append(cycleBtn, aiBtn);
  promptRow.append(promptTextEl, promptControls);

  // Full-width composer container (borderless editor + calm bottom action bar)
  const composerEl = document.createElement('div');
  composerEl.className = 'narrative-editor-shell';

  // Saved entries live below the composer so writing never gets pushed away from the map
  const savedListEl = document.createElement('div');
  savedListEl.className = 'narrative-saved-list';

  wrap.append(promptRow, composerEl, savedListEl);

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
  let promptIndex = 0;
  const objectUrls = [];

  const getCacheKey = () => `${tripKey}::${activeGrain.key}`;
  let currentQuestions = aiPromptCache.get(getCacheKey()) || buildGrainPrompts(activeGrain, activeTrip, activeOsmCache);

  const activePromptText = () =>
    currentQuestions[promptIndex % Math.max(1, currentQuestions.length)] ||
    `What do you remember most from ${activeGrain.label}?`;

  const renderPromptLine = () => {
    promptTextEl.textContent = activePromptText();
    cycleBtn.hidden = currentQuestions.length <= 1;
  };

  cycleBtn.addEventListener('click', () => {
    if (currentQuestions.length <= 1) return;
    promptIndex = (promptIndex + 1) % currentQuestions.length;
    renderPromptLine();
    activeTextInput?.focus();
  });

  aiBtn.addEventListener('click', async () => {
    if (aiRunning) return;
    aiRunning = true;
    aiBtn.disabled = true;
    aiBtn.textContent = 'Thinking…';

    const contextTrip =
      activeGrain.grain === 'stop' && activeGrain.segment
        ? { ...activeTrip, destinationLabel: activeGrain.label, segments: [activeGrain.segment] }
        : activeTrip;

    const result = await generateLocalAiQuestions(contextTrip, { osmCache: activeOsmCache });
    aiRunning = false;
    if (destroyed) return;
    aiBtn.disabled = false;
    aiBtn.textContent = 'Inspire with AI';

    if (result.questions?.length > 0) {
      currentQuestions = result.questions.slice(0, 4);
      promptIndex = 0;
      aiPromptCache.set(getCacheKey(), currentQuestions);
      renderPromptLine();
    }
  });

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
    savedListEl.hidden = items.length === 0;
    if (items.length === 0) return;

    for (const item of items) {
      const entry = document.createElement('div');
      entry.className = 'narrative-entry';
      if (item.grainKey && item.grainKey === activeGrain.key) {
        entry.classList.add('is-active-grain');
      }

      const meta = document.createElement('div');
      meta.className = 'narrative-entry-meta';

      const left = document.createElement('span');
      const grainTag = item.grainLabel ? `${item.grainLabel} · ` : '';
      const kindLabel = item.kind === 'video' ? 'Video' : item.kind === 'text' ? 'Note' : 'Voice';
      const durPart = item.kind === 'text' ? '' : ` · ${formatDuration(item.durationSec)}`;
      const dateStr = new Date(item.createdAt).toLocaleDateString();
      left.textContent = `${grainTag}${kindLabel}${durPart} · ${dateStr}`;

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'text-link danger-link';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        await deleteReflection(item.id).catch(() => {});
        await renderSavedList();
        onCountChanged?.();
      });

      meta.append(left, delBtn);
      entry.appendChild(meta);

      if (item.kind === 'text' && item.text) {
        const body = document.createElement('p');
        body.className = 'narrative-entry-body';
        body.textContent = item.text;
        entry.appendChild(body);
      } else if (item.blob instanceof Blob) {
        const url = URL.createObjectURL(item.blob);
        objectUrls.push(url);
        if (item.kind === 'video') {
          const video = document.createElement('video');
          video.className = 'reflection-video';
          video.controls = true;
          video.playsInline = true;
          video.src = url;
          entry.appendChild(video);
        } else {
          const audio = document.createElement('audio');
          audio.className = 'reflection-audio';
          audio.controls = true;
          audio.src = url;
          entry.appendChild(audio);
        }
      }

      savedListEl.appendChild(entry);
    }
  };

  const renderEditor = () => {
    cleanupStream();
    draftBlob = null;
    composerEl.replaceChildren();

    const textInput = document.createElement('textarea');
    textInput.className = 'narrative-editor-textarea';
    textInput.rows = 3;
    textInput.placeholder =
      activeGrain.grain === 'trip'
        ? 'What do you remember?'
        : `What do you remember about ${activeGrain.label}?`;
    textInput.setAttribute('aria-label', `Write a memory for ${activeGrain.label}`);
    activeTextInput = textInput;

    const footer = document.createElement('div');
    footer.className = 'narrative-editor-footer';

    const leftActions = document.createElement('div');
    leftActions.className = 'narrative-footer-group';

    const voiceBtn = document.createElement('button');
    voiceBtn.type = 'button';
    voiceBtn.className = 'btn btn-small';
    voiceBtn.textContent = 'Voice';
    voiceBtn.addEventListener('click', () => startRecording('audio'));

    const videoBtn = document.createElement('button');
    videoBtn.type = 'button';
    videoBtn.className = 'text-link narrative-subtle-link';
    videoBtn.textContent = 'Video';
    videoBtn.addEventListener('click', () => startRecording('video'));

    leftActions.append(voiceBtn, videoBtn);

    const rightActions = document.createElement('div');
    rightActions.className = 'narrative-footer-group';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-primary btn-small';
    saveBtn.textContent = 'Save';
    saveBtn.disabled = true;

    const commitText = async () => {
      const text = textInput.value.trim();
      if (!text) return;
      saveBtn.disabled = true;
      try {
        await saveReflection({
          tripKey,
          grain: activeGrain.grain,
          grainKey: activeGrain.key,
          grainLabel: activeGrain.label,
          kind: 'text',
          mimeType: 'text/plain',
          durationSec: 0,
          note: '',
          text,
          createdAt: Date.now(),
        });
        textInput.value = '';
        textInput.style.height = 'auto';
        await renderSavedList();
        onCountChanged?.();
      } catch {
        saveBtn.disabled = false;
      }
    };

    textInput.addEventListener('input', () => {
      saveBtn.disabled = textInput.value.trim().length === 0;
      textInput.style.height = 'auto';
      textInput.style.height = `${Math.min(220, Math.max(78, textInput.scrollHeight))}px`;
    });
    textInput.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        commitText();
      }
    });
    saveBtn.addEventListener('click', commitText);

    rightActions.append(saveBtn);
    footer.append(leftActions, rightActions);
    composerEl.append(textInput, footer);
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

    const footer = document.createElement('div');
    footer.className = 'narrative-editor-footer';

    const discardBtn = document.createElement('button');
    discardBtn.type = 'button';
    discardBtn.className = 'text-link';
    discardBtn.textContent = 'Discard';
    discardBtn.addEventListener('click', renderEditor);

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-primary btn-small';
    saveBtn.textContent = 'Save recording';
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
          note: '',
          blob: draftBlob,
          createdAt: Date.now(),
        });
        renderEditor();
        await renderSavedList();
        onCountChanged?.();
      } catch {
        saveBtn.disabled = false;
      }
    });

    footer.append(discardBtn, saveBtn);
    composerEl.appendChild(footer);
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
      back.addEventListener('click', renderEditor);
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
      back.addEventListener('click', renderEditor);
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
    bar.className = 'narrative-editor-footer';

    const statusGroup = document.createElement('div');
    statusGroup.className = 'narrative-footer-group';

    const dot = document.createElement('span');
    dot.className = 'rec-dot';
    dot.setAttribute('aria-hidden', 'true');

    const elapsed = document.createElement('span');
    elapsed.className = 'rec-timer mono';
    elapsed.textContent = '00:00';

    statusGroup.append(dot, elapsed);

    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'btn btn-primary btn-small';
    stopBtn.textContent = 'Stop';
    stopBtn.addEventListener('click', () => {
      if (recorder && recorder.state !== 'inactive') {
        recorder.stop();
      }
    });

    bar.append(statusGroup, stopBtn);
    composerEl.appendChild(bar);

    startedAt = Date.now();
    timerId = setInterval(() => {
      elapsed.textContent = formatDuration((Date.now() - startedAt) / 1000);
    }, 250);
    recorder.start();
  };

  const setGrain = (nextGrain) => {
    if (destroyed || !nextGrain) return;
    activeGrain = { ...activeGrain, ...nextGrain };
    currentQuestions = aiPromptCache.get(getCacheKey()) || buildGrainPrompts(activeGrain, activeTrip, activeOsmCache);
    promptIndex = 0;
    renderPromptLine();
    if (!activeStream && !draftBlob) {
      renderEditor();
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
      promptIndex = 0;
      renderPromptLine();
    }
  };

  renderPromptLine();
  renderEditor();
  renderSavedList();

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
