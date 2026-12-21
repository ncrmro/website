export const ATIF_SCHEMA_VERSION = 'ATIF-v1.8';

/**
 * Lightweight browser ATIF-v1.8 trajectory recorder for Chronograph runs.
 * Tracks per-stage durations, throughput, and which local LLM runtime/model ran.
 */
export function createAtifRecorder({
  appVersion = 'v56',
  sourceLabel = '',
  runKind = 'warm-restore',
  env = globalThis.navigator,
} = {}) {
  const startedAtMs = Date.now();
  const startedPerf = typeof performance !== 'undefined' ? performance.now() : startedAtMs;
  const sessionId = `chronograph-${runKind}-${new Date(startedAtMs).toISOString().replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 7)}`;

  const stageStarts = new Map();
  const stageDurationsMs = {};
  const modelsUsed = new Set();
  const steps = [];
  let stepId = 0;

  function nowElapsedMs() {
    return Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedPerf));
  }

  function recordStep({
    stage,
    state,
    message,
    modelName = null,
    metrics = null,
    extra = null,
  }) {
    stepId += 1;
    const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let durationMs = null;

    if (state === 'active' && !stageStarts.has(stage)) {
      stageStarts.set(stage, nowPerf);
    } else if (['done', 'failed', 'error', 'skipped'].includes(state) && stageStarts.has(stage)) {
      durationMs = Math.max(0, Math.round(nowPerf - stageStarts.get(stage)));
      stageDurationsMs[stage] = (stageDurationsMs[stage] || 0) + durationMs;
      stageStarts.delete(stage);
    }

    if (modelName) modelsUsed.add(modelName);

    const isAgentStep = stage === 'llm';
    const step = {
      step_id: stepId,
      timestamp: new Date().toISOString(),
      source: isAgentStep ? 'agent' : 'system',
      message: message || `${stage}: ${state}`,
      extra: {
        stage,
        state,
        elapsed_ms: nowElapsedMs(),
        ...(durationMs !== null ? { duration_ms: durationMs } : {}),
        ...(extra || {}),
      },
    };
    if (isAgentStep && modelName) {
      step.model_name = modelName;
    }
    if (isAgentStep && metrics) {
      step.metrics = { extra: metrics };
    }
    steps.push(step);
    return step;
  }

  function buildTrajectory(summaryExtra = {}) {
    const models = [...modelsUsed];
    const totalDurationMs = nowElapsedMs();
    return {
      schema_version: ATIF_SCHEMA_VERSION,
      session_id: sessionId,
      agent: {
        name: 'chronograph-web',
        version: appVersion,
        model_name: models[models.length - 1] || 'none',
        extra: {
          run_kind: runKind,
          source_label: sourceLabel || null,
          models_used: models,
          hardware_concurrency: Number(env?.hardwareConcurrency) || null,
          device_memory_gb: Number(env?.deviceMemory) || null,
          user_agent: typeof env?.userAgent === 'string' ? env.userAgent : null,
        },
      },
      steps,
      final_metrics: {
        total_steps: steps.length,
        extra: {
          run_kind: runKind,
          total_duration_ms: totalDurationMs,
          stage_durations_ms: { ...stageDurationsMs },
          models_used: models,
          ...summaryExtra,
        },
      },
    };
  }

  return {
    sessionId,
    runKind,
    startedAtMs,
    nowElapsedMs,
    recordStep,
    buildTrajectory,
    getStageDurations: () => ({ ...stageDurationsMs }),
    getModelsUsed: () => [...modelsUsed],
  };
}

export function formatDurationCompact(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0)}s`;
  const m = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${m}m ${rem}s`;
}
