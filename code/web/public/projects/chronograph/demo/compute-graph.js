/**
 * Route-weighted compute DAG & lineage scheduler for Chronograph.
 *
 * Replaces ad-hoc AbortControllers with one keyed priority queue:
 *   - Weights pending nodes by distance from active route (?trip=&stop=&day=):
 *       50: active day
 *       40: remaining active stop
 *       30: remaining active trip
 *       20: adjacent trips
 *       10: background archive
 *   - Caches completed artifacts by canonical lineage key:
 *       { key, type, scopeId, inputsHash, modelId, version, deps, createdAt }
 *   - Guarantees every attempt settles with a terminal outcome
 *     ('done' | 'cached' | 'cancelled' | 'error') for 1:1 ATIF logging.
 */

export const ROUTE_WEIGHTS = {
  ACTIVE_DAY: 50,
  ACTIVE_STOP: 40,
  ACTIVE_TRIP: 30,
  ADJACENT_TRIP: 20,
  ARCHIVE: 10,
};

export function computeRoutePriority(scope = {}, activeRoute = {}) {
  const { tripKey = null, stop = null, day = null, tripIndex = null } = scope;
  const {
    tripKey: activeTripKey = null,
    stop: activeStop = null,
    day: activeDay = null,
    tripIndex: activeTripIndex = null,
  } = activeRoute || {};

  if (activeTripKey && tripKey === activeTripKey) {
    if (activeDay && day === activeDay && (activeStop === null || stop === activeStop)) {
      return ROUTE_WEIGHTS.ACTIVE_DAY;
    }
    if (activeStop !== null && stop === activeStop) {
      return ROUTE_WEIGHTS.ACTIVE_STOP;
    }
    return ROUTE_WEIGHTS.ACTIVE_TRIP;
  }
  if (
    typeof tripIndex === 'number' &&
    typeof activeTripIndex === 'number' &&
    Math.abs(tripIndex - activeTripIndex) === 1
  ) {
    return ROUTE_WEIGHTS.ADJACENT_TRIP;
  }
  return ROUTE_WEIGHTS.ARCHIVE;
}

export function buildLineageKey({ type, scopeId, inputsHash, modelId = 'local', version = '1' }) {
  return `${type}:${scopeId}:${modelId}@${version}:${inputsHash}`;
}

export function createComputeGraph({ concurrency = 2, onAttempt = null } = {}) {
  const artifacts = new Map();
  const queue = [];
  const running = new Map();
  let activeRoute = {};
  let nextAttemptId = 1;
  let seq = 0;

  function emitAttempt(record) {
    if (typeof onAttempt === 'function') {
      try {
        onAttempt(record);
      } catch {}
    }
  }

  function sortQueue() {
    for (const item of queue) {
      item.priority = computeRoutePriority(item.scope, activeRoute);
    }
    queue.sort((a, b) => (b.priority - a.priority) || (a.seq - b.seq));
  }

  function pump() {
    sortQueue();
    while (running.size < concurrency && queue.length > 0) {
      const job = queue.shift();
      if (!job) break;
      if (artifacts.has(job.key)) {
        const hit = artifacts.get(job.key);
        emitAttempt({
          attemptId: job.attemptId,
          nodeKey: job.key,
          type: job.type,
          scopeId: job.scopeId,
          deps: job.deps,
          outcome: 'cached',
          durationMs: 0,
          priority: job.priority,
        });
        job.resolve(hit);
        continue;
      }

      const controller = new AbortController();
      const startedAt = performance.now();
      const entry = { job, controller, startedAt };
      running.set(job.key, entry);

      Promise.resolve()
        .then(() => job.run({ signal: controller.signal, key: job.key }))
        .then((value) => {
          if (running.get(job.key) === entry) running.delete(job.key);
          const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
          if (controller.signal.aborted) {
            emitAttempt({
              attemptId: job.attemptId,
              nodeKey: job.key,
              type: job.type,
              scopeId: job.scopeId,
              deps: job.deps,
              outcome: 'cancelled',
              durationMs,
              priority: job.priority,
            });
            job.resolve(null);
            return;
          }
          const artifact = {
            key: job.key,
            type: job.type,
            scopeId: job.scopeId,
            inputsHash: job.inputsHash,
            modelId: job.modelId,
            version: job.version,
            deps: job.deps,
            createdAt: Date.now(),
            value,
          };
          if (job.cacheable !== false) {
            artifacts.set(job.key, artifact);
          }
          emitAttempt({
            attemptId: job.attemptId,
            nodeKey: job.key,
            type: job.type,
            scopeId: job.scopeId,
            deps: job.deps,
            outcome: 'done',
            durationMs,
            priority: job.priority,
          });
          job.resolve(artifact);
        })
        .catch((err) => {
          if (running.get(job.key) === entry) running.delete(job.key);
          const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
          const outcome = (controller.signal.aborted || err?.name === 'AbortError') ? 'cancelled' : 'error';
          emitAttempt({
            attemptId: job.attemptId,
            nodeKey: job.key,
            type: job.type,
            scopeId: job.scopeId,
            deps: job.deps,
            outcome,
            error: outcome === 'error' ? String(err?.message || err) : undefined,
            durationMs,
            priority: job.priority,
          });
          if (outcome === 'cancelled') job.resolve(null);
          else job.reject(err);
        })
        .finally(() => {
          pump();
        });
    }
  }

  return {
    setRoute(nextRoute, { cancelStaleTypes = [] } = {}) {
      activeRoute = { ...(nextRoute || {}) };
      if (cancelStaleTypes.length > 0) {
        const staleSet = new Set(cancelStaleTypes);
        for (const [key, entry] of running.entries()) {
          if (!staleSet.has(entry.job.type)) continue;
          const newPriority = computeRoutePriority(entry.job.scope, activeRoute);
          if (newPriority < ROUTE_WEIGHTS.ACTIVE_TRIP) {
            entry.controller.abort();
          }
        }
      }
      sortQueue();
    },

    getArtifact(key) {
      return artifacts.get(key) || null;
    },

    schedule({
      type,
      scopeId,
      scope = {},
      inputsHash = '0',
      modelId = 'local',
      version = '1',
      deps = [],
      cacheable = true,
      run,
    }) {
      const key = buildLineageKey({ type, scopeId, inputsHash, modelId, version });
      if (cacheable && artifacts.has(key)) {
        const hit = artifacts.get(key);
        emitAttempt({
          attemptId: nextAttemptId++,
          nodeKey: key,
          type,
          scopeId,
          deps,
          outcome: 'cached',
          durationMs: 0,
          priority: computeRoutePriority(scope, activeRoute),
        });
        return Promise.resolve(hit);
      }

      if (running.has(key)) {
        const existing = running.get(key);
        return existing.promise;
      }

      const promise = new Promise((resolve, reject) => {
        queue.push({
          attemptId: nextAttemptId++,
          key,
          type,
          scopeId,
          scope,
          inputsHash,
          modelId,
          version,
          deps,
          cacheable,
          run,
          priority: computeRoutePriority(scope, activeRoute),
          seq: seq++,
          resolve,
          reject,
        });
        pump();
      });
      if (running.has(key)) running.get(key).promise = promise;
      return promise;
    },

    cancelByType(type) {
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].type === type) {
          const [removed] = queue.splice(i, 1);
          emitAttempt({
            attemptId: removed.attemptId,
            nodeKey: removed.key,
            type: removed.type,
            scopeId: removed.scopeId,
            deps: removed.deps,
            outcome: 'cancelled',
            durationMs: 0,
            priority: removed.priority,
          });
          removed.resolve(null);
        }
      }
      for (const entry of running.values()) {
        if (entry.job.type === type) {
          entry.controller.abort();
        }
      }
    },

    clearCache() {
      artifacts.clear();
    },

    snapshot() {
      return {
        route: { ...activeRoute },
        queued: queue.length,
        running: running.size,
        cached: artifacts.size,
      };
    },
  };
}
