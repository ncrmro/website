import {
  generateHeuristicQuestions,
  generateLocalAiQuestions,
  generateNarrativeDraft,
} from './prompt-suggester.js?v=71';
import { deleteReflection, loadReflectionsForTrip, saveReflection } from './scan-cache.js?v=63';

const aiPromptCache = new Map();

/**
 * Quiet, full-width grain-aware Narrative Studio (Text + Voice + Video + On-Demand LLM Questions & Narrative Draft).
 *
 * - Resting state is pure calm writing ("What do you remember?") with zero prompt noise.
 * - Prompts live behind "Ask questions" (2-3 grounded LLM questions) and "Build narrative"
 *   (synthesizes a first-person draft from map stops, photo timeline, OSM places, and saved notes).
 * - Automatically follows active grain (Trip -> Stop -> Day) from the sidebar.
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

function buildGrainQuestions(grainInfo, trip, osmCache) {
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
  const filtered = raw.filter((q) => !/photo output|travel distance|concentrated/i.test(q));
  return [...new Set([...warmDefaults, ...filtered])].slice(0, 3);
}

export function createReflectionSection(trip, { onLockNav, onCountChanged, osmCache = null, allowOnnxDownload = false } = {}) {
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

  // Full-width composer container (borderless editor + calm bottom action bar)
  const composerEl = document.createElement('div');
  composerEl.className = 'narrative-editor-shell';

  // Collapsible LLM Questions tray (hidden by default — revealed only on "Ask questions")
  const questionsTrayEl = document.createElement('div');
  questionsTrayEl.className = 'narrative-questions-tray';
  questionsTrayEl.hidden = true;

  // Saved entries live below the composer so writing never gets pushed away from the map
  const savedListEl = document.createElement('div');
  savedListEl.className = 'narrative-saved-list';

  wrap.append(composerEl, questionsTrayEl, savedListEl);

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
  let drafting = false;
  let destroyed = false;
  let activeTextInput = null;
  let activeSaveBtn = null;
  let selectedQuestion = '';
  let cachedSavedItems = [];
  let tripQuestions = null;
  const objectUrls = [];

  const getCacheKey = () => `${tripKey}::${activeGrain.key}`;
  const getContextTrip = () =>
    activeGrain.grain === 'stop' && activeGrain.segment
      ? { ...activeTrip, destinationLabel: activeGrain.label, segments: [activeGrain.segment] }
      : activeTrip;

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

  const renderQuestionsTray = (questions, statusNote = '') => {
    questionsTrayEl.replaceChildren();
    const head = document.createElement('div');
    head.className = 'narrative-tray-head';

    const label = document.createElement('span');
    label.className = 'narrative-tray-label mono';
    label.textContent = statusNote || `Questions for ${activeGrain.label}`;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'text-link narrative-subtle-link';
    closeBtn.textContent = 'Hide';
    closeBtn.addEventListener('click', () => {
      questionsTrayEl.hidden = true;
    });

    head.append(label, closeBtn);
    questionsTrayEl.appendChild(head);

    const list = document.createElement('div');
    list.className = 'narrative-tray-list';
    for (const q of questions.slice(0, 3)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'narrative-tray-q' + (q === selectedQuestion ? ' is-selected' : '');
      btn.textContent = q;
      btn.addEventListener('click', () => {
        selectedQuestion = q;
        if (activeTextInput) {
          activeTextInput.placeholder = q;
          activeTextInput.focus();
        }
        renderQuestionsTray(questions, statusNote);
      });
      list.appendChild(btn);
    }
    questionsTrayEl.appendChild(list);
  };

  const openQuestionsTray = async (triggerBtn) => {
    if (!questionsTrayEl.hidden && !aiRunning) {
      questionsTrayEl.hidden = true;
      return;
    }
    questionsTrayEl.hidden = false;
    if (activeGrain.grain === 'trip' && tripQuestions?.length) {
      renderQuestionsTray(tripQuestions);
      return;
    }
    const cached = aiPromptCache.get(getCacheKey());
    if (cached) {
      renderQuestionsTray(cached.questions, cached.note);
      return;
    }

    // Show immediate grounded questions, then upgrade seamlessly with local AI
    const fallback = buildGrainQuestions(activeGrain, activeTrip, activeOsmCache);
    renderQuestionsTray(fallback, 'Refining with local AI…');

    if (aiRunning) return;
    aiRunning = true;
    if (triggerBtn) triggerBtn.disabled = true;

    const result = await generateLocalAiQuestions(getContextTrip(), {
      osmCache: activeOsmCache,
      allowOnnxDownload: typeof allowOnnxDownload === 'function' ? allowOnnxDownload() : Boolean(allowOnnxDownload),
    });
    aiRunning = false;
    if (destroyed) return;
    if (triggerBtn) triggerBtn.disabled = false;

    const finalQuestions =
      result.questions?.length > 0 ? result.questions.slice(0, 3) : fallback;
    const note =
      result.source === 'chrome-ai' || result.source === 'transformers-js'
        ? `Local AI · ${activeGrain.label}`
        : `Questions for ${activeGrain.label}`;
    aiPromptCache.set(getCacheKey(), { questions: finalQuestions, note });
    if (!questionsTrayEl.hidden) {
      if (activeGrain.grain === 'trip' && tripQuestions?.length) renderQuestionsTray(tripQuestions);
      else renderQuestionsTray(finalQuestions, note);
    }
  };

  const handleBuildNarrative = async (triggerBtn) => {
    if (drafting || !activeTextInput) return;
    drafting = true;
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = 'Building…';
    }

    const savedTextNotes = cachedSavedItems
      .filter((i) => i.kind === 'text' && i.text)
      .map((i) => i.text);
    const existing = activeTextInput.value.trim();
    if (existing) savedTextNotes.push(existing);

    const res = await generateNarrativeDraft(getContextTrip(), {
      osmCache: activeOsmCache,
      savedNotes: savedTextNotes,
      grainInfo: activeGrain,
    });

    drafting = false;
    if (destroyed) return;
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = 'Build narrative';
    }

    if (res?.draft && activeTextInput) {
      activeTextInput.value = res.draft;
      activeTextInput.style.height = 'auto';
      activeTextInput.style.height = `${Math.min(280, Math.max(96, activeTextInput.scrollHeight))}px`;
      if (activeSaveBtn) activeSaveBtn.disabled = false;
      activeTextInput.focus();
    }
  };

  const renderSavedList = async () => {
    for (const u of objectUrls.splice(0)) {
      try {
        URL.revokeObjectURL(u);
      } catch {}
    }
    const items = await loadReflectionsForTrip(tripKey).catch(() => []);
    if (destroyed) return;
    cachedSavedItems = items;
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

      if (item.note) {
        const promptRef = document.createElement('div');
        promptRef.className = 'narrative-prompt-ref';
        promptRef.textContent = item.note;
        entry.appendChild(promptRef);
      }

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
      selectedQuestion ||
      (activeGrain.grain === 'trip'
        ? 'What do you remember?'
        : `What do you remember about ${activeGrain.label}?`);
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

    const questionsBtn = document.createElement('button');
    questionsBtn.type = 'button';
    questionsBtn.className = 'text-link narrative-subtle-link';
    questionsBtn.textContent = 'Ask questions';
    questionsBtn.addEventListener('click', () => openQuestionsTray(questionsBtn));

    const buildBtn = document.createElement('button');
    buildBtn.type = 'button';
    buildBtn.className = 'text-link narrative-subtle-link';
    buildBtn.textContent = 'Build narrative';
    buildBtn.title = 'Draft a narrative from your map stops, photo timeline, and notes';
    buildBtn.addEventListener('click', () => handleBuildNarrative(buildBtn));

    leftActions.append(voiceBtn, videoBtn, questionsBtn, buildBtn);

    const rightActions = document.createElement('div');
    rightActions.className = 'narrative-footer-group';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-primary btn-small';
    saveBtn.textContent = 'Save';
    saveBtn.disabled = true;
    activeSaveBtn = saveBtn;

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
          note: selectedQuestion || '',
          text,
          createdAt: Date.now(),
        });
        textInput.value = '';
        textInput.style.height = 'auto';
        selectedQuestion = '';
        questionsTrayEl.hidden = true;
        await renderSavedList();
        onCountChanged?.();
      } catch {
        saveBtn.disabled = false;
      }
    };

    textInput.addEventListener('input', () => {
      saveBtn.disabled = textInput.value.trim().length === 0;
      textInput.style.height = 'auto';
      textInput.style.height = `${Math.min(280, Math.max(78, textInput.scrollHeight))}px`;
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
    activeSaveBtn = null;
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
          note: selectedQuestion || '',
          blob: draftBlob,
          createdAt: Date.now(),
        });
        selectedQuestion = '';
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
    activeSaveBtn = null;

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
    selectedQuestion = '';
    questionsTrayEl.hidden = true;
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
  };

  renderEditor();
  renderSavedList();

  return {
    element: wrap,
    openComposer,
    refreshGeoContext,
    setTripQuestions(questions) {
      tripQuestions = questions;
      if (activeGrain.grain === 'trip' && !questionsTrayEl.hidden && questions?.length) {
        renderQuestionsTray(questions);
      }
    },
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
