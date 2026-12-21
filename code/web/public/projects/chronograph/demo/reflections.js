import {
  extractTripGeoContext,
  generateHeuristicQuestions,
  generateLocalAiQuestions,
  probeLocalAiRuntime,
} from './prompt-suggester.js';
import { deleteReflection, loadReflectionsForTrip, saveReflection } from './scan-cache.js';

const aiPromptCache = new Map();

/**
 * Calm, on-demand Audio & Webcam Video trip reflection recorder.
 *
 * - Permissions (`getUserMedia`) are requested ONLY when the user explicitly
 *   taps Voice or Video.
 * - Releases camera & microphone tracks immediately on Stop or Cancel.
 * - Persists recordings locally in IndexedDB keyed by a stable trip key
 *   (startDay + rounded primary centroid) so re-clustering never orphans them.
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

export function createReflectionSection(trip, { onLockNav, onCountChanged, osmCache = null } = {}) {
  let activeTrip = trip;
  let activeOsmCache = osmCache;
  const tripKey = stableTripKey(trip);
  const wrap = document.createElement('div');
  wrap.className = 'reflections-wrap';

  const geoStripEl = document.createElement('div');
  geoStripEl.className = 'reflection-geo-strip';

  const listEl = document.createElement('div');
  listEl.className = 'reflections-list';

  const composerEl = document.createElement('div');
  composerEl.className = 'reflection-composer';
  composerEl.hidden = true;

  let activeStream = null;
  let recorder = null;
  let chunks = [];
  let timerId = null;
  let startedAt = 0;
  let draftBlob = null;
  let draftKind = null;
  let draftMime = '';
  let draftDuration = 0;
  const cachedAi = aiPromptCache.get(tripKey);
  let currentQuestions = cachedAi
    ? cachedAi.questions
    : generateHeuristicQuestions(activeTrip, activeOsmCache).slice(0, 4);
  let promptSourceNote = cachedAi ? cachedAi.note : '';
  let selectedPrompt = '';
  let aiRunning = false;
  let destroyed = false;
  let renderComposerPrompts = null;
  const objectUrls = [];

  const formatGeoProvenance = () => {
    const geo = extractTripGeoContext(activeTrip, activeOsmCache);
    if (geo.landmarks.length > 0) {
      return `Story prompts · ${geo.landmarks[0].name}`;
    }
    if (geo.neighborhoods.length > 0) {
      return `Story prompts · ${geo.neighborhoods[0].name}`;
    }
    return 'Story prompts';
  };

  const renderGeoStrip = () => {
    geoStripEl.replaceChildren();
    if (!composerEl.hidden || currentQuestions.length === 0) {
      geoStripEl.hidden = true;
      return;
    }
    geoStripEl.hidden = false;

    const meta = document.createElement('div');
    meta.className = 'reflection-geo-meta';
    meta.textContent = formatGeoProvenance();

    const previewList = document.createElement('div');
    previewList.className = 'reflection-geo-list';

    // Show the most place-specific question first (if 4 questions and OSM landmark exists, lead with it)
    const geo = extractTripGeoContext(activeTrip, activeOsmCache);
    const ordered =
      (geo.landmarks.length > 0 || geo.neighborhoods.length > 0) && currentQuestions.length >= 4
        ? [currentQuestions[3], currentQuestions[0]]
        : currentQuestions.slice(0, 2);

    for (const q of ordered) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'reflection-geo-prompt';
      btn.textContent = `“${q}”`;
      btn.title = 'Click to record a reflection for this prompt';
      btn.addEventListener('click', () => {
        selectedPrompt = q;
        openComposer();
      });
      previewList.appendChild(btn);
    }

    geoStripEl.append(meta, previewList);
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
    const items = await loadReflectionsForTrip(tripKey).catch(() => []);
    listEl.replaceChildren();
    if (items.length === 0) return;

    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'reflection-row';

      const meta = document.createElement('div');
      meta.className = 'reflection-row-meta';
      const label = document.createElement('span');
      label.className = 'reflection-row-title';
      const kindLabel =
        item.kind === 'video' ? 'Video note' : item.kind === 'text' ? 'Text note' : 'Voice note';
      const dateStr = new Date(item.createdAt).toLocaleDateString();
      const durPart = item.kind === 'text' ? '' : ` · ${formatDuration(item.durationSec)}`;
      label.textContent = item.note
        ? `${item.note}${durPart} · ${dateStr}`
        : `${kindLabel}${durPart} · ${dateStr}`;

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'text-link danger-link';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        await deleteReflection(item.id).catch(() => {});
        await renderSavedList();
        onCountChanged?.();
      });

      meta.append(label, delBtn);
      row.appendChild(meta);

      if (item.kind === 'text' && item.text) {
        const body = document.createElement('p');
        body.className = 'reflection-text-body';
        body.textContent = item.text;
        row.appendChild(body);
      } else if (item.blob instanceof Blob) {
        const url = URL.createObjectURL(item.blob);
        objectUrls.push(url);
        if (item.kind === 'video') {
          const video = document.createElement('video');
          video.className = 'reflection-video';
          video.controls = true;
          video.playsInline = true;
          video.src = url;
          row.appendChild(video);
        } else {
          const audio = document.createElement('audio');
          audio.className = 'reflection-audio';
          audio.controls = true;
          audio.src = url;
          row.appendChild(audio);
        }
      }

      listEl.appendChild(row);
    }
  };

  const showChoiceStep = () => {
    cleanupStream();
    draftBlob = null;
    composerEl.replaceChildren();

    const promptsBox = document.createElement('div');
    promptsBox.className = 'reflection-prompts';

    const promptsHead = document.createElement('div');
    promptsHead.className = 'reflection-prompts-head';

    const promptsLabel = document.createElement('span');
    promptsLabel.className = 'reflection-prompts-label';
    promptsLabel.textContent = 'Suggested prompts';

    const aiBtn = document.createElement('button');
    aiBtn.type = 'button';
    aiBtn.className = 'text-link reflection-ai-link';
    aiBtn.textContent = 'Generate with local AI';
    aiBtn.disabled = aiRunning;

    promptsHead.append(promptsLabel, aiBtn);

    const promptsList = document.createElement('div');
    promptsList.className = 'reflection-prompts-list';

    const statusLine = document.createElement('div');
    statusLine.className = 'reflection-prompts-status';
    statusLine.setAttribute('role', 'status');
    statusLine.setAttribute('aria-live', 'polite');
    if (promptSourceNote) {
      statusLine.textContent = promptSourceNote;
    } else {
      statusLine.hidden = true;
    }

    const syncPromptSelection = () => {
      for (const btn of promptsList.querySelectorAll('.reflection-prompt-item')) {
        const active = btn.dataset.prompt === selectedPrompt;
        btn.classList.toggle('is-selected', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
    };

    const renderPromptButtons = () => {
      promptsList.replaceChildren();
      for (const question of currentQuestions) {
        const qBtn = document.createElement('button');
        qBtn.type = 'button';
        qBtn.className = 'reflection-prompt-item';
        qBtn.dataset.prompt = question;
        qBtn.title = 'Click to pre-fill reflection title';
        qBtn.textContent = question;
        qBtn.addEventListener('click', () => {
          selectedPrompt = selectedPrompt === question ? '' : question;
          syncPromptSelection();
        });
        promptsList.appendChild(qBtn);
      }
      syncPromptSelection();
    };

    renderComposerPrompts = renderPromptButtons;
    renderPromptButtons();

    aiBtn.addEventListener('click', async () => {
      if (aiRunning) return;
      aiRunning = true;
      aiBtn.disabled = true;
      statusLine.hidden = false;
      statusLine.textContent = 'Checking local AI…';

      const result = await generateLocalAiQuestions(activeTrip, {
        osmCache: activeOsmCache,
        onProgress: (info) => {
          if (destroyed) return;
          if (info?.message) {
            statusLine.hidden = false;
            statusLine.textContent = info.message;
          }
        },
      });

      aiRunning = false;
      if (destroyed) return;
      aiBtn.disabled = false;

      if (result.source === 'chrome-ai' || result.source === 'transformers-js') {
        currentQuestions = result.questions.slice(0, 4);
        promptSourceNote = `Generated locally · ${result.model}`;
        aiPromptCache.set(tripKey, { questions: currentQuestions, note: promptSourceNote });
        if (selectedPrompt && !currentQuestions.includes(selectedPrompt)) {
          selectedPrompt = '';
        }
        renderPromptButtons();
      } else {
        currentQuestions = result.questions.slice(0, 4);
        promptSourceNote = 'Local AI unavailable — showing geo-enriched prompts.';
        renderPromptButtons();
      }
      statusLine.hidden = false;
      statusLine.textContent = promptSourceNote;
    });

    promptsBox.append(promptsHead, promptsList, statusLine);

    const textInput = document.createElement('textarea');
    textInput.className = 'reflection-text-input';
    textInput.rows = 3;
    textInput.placeholder = 'Write a note for this trip… (⌘↵ to save)';
    textInput.setAttribute('aria-label', 'Write a text reflection');

    const row = document.createElement('div');
    row.className = 'reflection-choice-row';

    const saveTextBtn = document.createElement('button');
    saveTextBtn.type = 'button';
    saveTextBtn.className = 'btn btn-primary btn-small';
    saveTextBtn.textContent = 'Save text';
    saveTextBtn.disabled = true;

    const commitTextNote = async () => {
      const text = textInput.value.trim();
      if (!text) return;
      saveTextBtn.disabled = true;
      try {
        await saveReflection({
          tripKey,
          kind: 'text',
          mimeType: 'text/plain',
          durationSec: 0,
          note: selectedPrompt || '',
          text,
          createdAt: Date.now(),
        });
        selectedPrompt = '';
        composerEl.hidden = true;
        renderGeoStrip();
        await renderSavedList();
        onCountChanged?.();
      } catch {
        saveTextBtn.disabled = false;
      }
    };

    textInput.addEventListener('input', () => {
      saveTextBtn.disabled = textInput.value.trim().length === 0;
    });
    textInput.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        commitTextNote();
      }
    });
    saveTextBtn.addEventListener('click', commitTextNote);

    const voiceBtn = document.createElement('button');
    voiceBtn.type = 'button';
    voiceBtn.className = 'btn btn-small';
    voiceBtn.textContent = 'Record voice';
    voiceBtn.addEventListener('click', () => startRecording('audio'));

    const videoBtn = document.createElement('button');
    videoBtn.type = 'button';
    videoBtn.className = 'btn btn-small';
    videoBtn.textContent = 'Record video';
    videoBtn.addEventListener('click', () => startRecording('video'));

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'text-link';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => {
      composerEl.hidden = true;
      renderGeoStrip();
    });

    row.append(saveTextBtn, voiceBtn, videoBtn, cancelBtn);
    composerEl.append(promptsBox, textInput, row);
  };

  const showPreviewStep = () => {
    composerEl.replaceChildren();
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
    noteInput.placeholder = 'Optional title (e.g. Evening in Kyoto)';
    noteInput.maxLength = 120;
    if (selectedPrompt) {
      noteInput.value = selectedPrompt.slice(0, noteInput.maxLength);
    }

    const actions = document.createElement('div');
    actions.className = 'reflection-choice-row';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-primary btn-small';
    saveBtn.textContent = 'Save reflection';
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      await saveReflection({
        id: `${tripKey}:${Date.now()}`,
        tripKey,
        kind: draftKind,
        mimeType: draftMime,
        durationSec: draftDuration,
        note: noteInput.value.trim(),
        blob: draftBlob,
        createdAt: Date.now(),
      });
      composerEl.hidden = true;
      draftBlob = null;
      selectedPrompt = '';
      await renderSavedList();
      onCountChanged?.();
    });

    const discardBtn = document.createElement('button');
    discardBtn.type = 'button';
    discardBtn.className = 'text-link';
    discardBtn.textContent = 'Discard';
    discardBtn.addEventListener('click', () => {
      draftBlob = null;
      selectedPrompt = '';
      composerEl.hidden = true;
    });

    actions.append(saveBtn, discardBtn);
    composerEl.append(noteInput, actions);
  };

  const startRecording = async (kind) => {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      composerEl.textContent = 'Recording is not supported in this browser.';
      return;
    }

    composerEl.replaceChildren();
    const waitMsg = document.createElement('div');
    waitMsg.className = 'reflection-status';
    waitMsg.textContent = kind === 'video' ? 'Requesting camera and microphone…' : 'Requesting microphone…';
    composerEl.appendChild(waitMsg);

    try {
      const constraints =
        kind === 'video'
          ? { audio: true, video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } }
          : { audio: true };
      activeStream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      composerEl.replaceChildren();
      const errMsg = document.createElement('div');
      errMsg.className = 'reflection-status';
      errMsg.textContent = `Could not access ${kind === 'video' ? 'camera/microphone' : 'microphone'}: ${err?.message || 'permission denied'}.`;
      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'text-link';
      backBtn.textContent = 'Try again';
      backBtn.addEventListener('click', showChoiceStep);
      composerEl.append(errMsg, backBtn);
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
      draftBlob = new Blob(chunks, { type: draftMime || recorder?.mimeType || (kind === 'video' ? 'video/webm' : 'audio/webm') });
      cleanupStream();
      showPreviewStep();
    };

    composerEl.replaceChildren();
    if (selectedPrompt) {
      const activePrompt = document.createElement('p');
      activePrompt.className = 'reflection-active-prompt';
      activePrompt.textContent = selectedPrompt;
      composerEl.appendChild(activePrompt);
    }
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

    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'btn btn-primary btn-small';
    stopBtn.textContent = 'Stop';
    stopBtn.addEventListener('click', () => {
      if (recorder && recorder.state !== 'inactive') {
        recorder.stop();
      }
    });

    bar.append(dot, elapsed, stopBtn);
    composerEl.appendChild(bar);

    startedAt = Date.now();
    timerId = setInterval(() => {
      elapsed.textContent = formatDuration((Date.now() - startedAt) / 1000);
    }, 250);
    recorder.start();
  };

  const openComposer = () => {
    composerEl.hidden = false;
    renderGeoStrip();
    showChoiceStep();
  };

  const refreshGeoContext = (updatedTrip, updatedOsmCache) => {
    if (destroyed) return;
    if (updatedTrip) activeTrip = updatedTrip;
    if (updatedOsmCache) activeOsmCache = updatedOsmCache;
    if (!aiPromptCache.has(tripKey)) {
      currentQuestions = generateHeuristicQuestions(activeTrip, activeOsmCache).slice(0, 4);
      if (!composerEl.hidden && renderComposerPrompts && !activeStream && !draftBlob) {
        renderComposerPrompts();
      }
    }
    renderGeoStrip();
  };

  wrap.append(geoStripEl, composerEl, listEl);
  renderGeoStrip();
  renderSavedList();

  // Auto-upgrade questions with zero-download Chrome Built-in AI if already available on-device
  if (!aiPromptCache.has(tripKey)) {
    probeLocalAiRuntime()
      .then(async (probe) => {
        if (destroyed || probe?.kind !== 'chrome-ai' || !probe.ready) return;
        const result = await generateLocalAiQuestions(activeTrip, { osmCache: activeOsmCache });
        if (destroyed || result.source !== 'chrome-ai') return;
        currentQuestions = result.questions.slice(0, 4);
        promptSourceNote = `Generated locally · ${result.model}`;
        aiPromptCache.set(tripKey, { questions: currentQuestions, note: promptSourceNote });
        if (!composerEl.hidden && renderComposerPrompts && !activeStream && !draftBlob) {
          renderComposerPrompts();
        }
        renderGeoStrip();
      })
      .catch(() => {});
  }

  return {
    element: wrap,
    openComposer,
    refreshGeoContext,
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
