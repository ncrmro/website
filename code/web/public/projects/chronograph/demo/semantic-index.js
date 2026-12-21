/**
 * Unified on-device semantic photo index & publish safety gate.
 *
 * Replaces bespoke pixel/regex browsing heuristics with a single multimodal
 * embedding contract (CLIP ViT-B/32 ONNX on WebGPU/WASM, MobileCLIP on Apple):
 *   - One normalized image embedding per photo powers search + zero-shot probes
 *     across scenes, plants, animals, food, PII documents/badges, and sensitive content.
 *   - Unsupported or unscored photos remain explicitly `unknown` (never silently
 *     dropped from private browsing).
 *   - Safety flags gate publishing/export (`evaluatePublishGate`), not private browsing.
 */

export const SEMANTIC_PROBES = [
  // Scenes & nature
  { id: 'temple_shrine', category: 'scene', prompt: 'a traditional temple or shrine' },
  { id: 'mountain_trail', category: 'scene', prompt: 'a mountain landscape or hiking trail' },
  { id: 'city_street', category: 'scene', prompt: 'an urban city street or architecture' },
  { id: 'coast_water', category: 'scene', prompt: 'an ocean coast, beach, or lake' },
  // Plants, animals, food (user-requested automated eval categories)
  { id: 'plant_flora', category: 'plant', prompt: 'a close-up photo of a plant, flower, or tree' },
  { id: 'animal_wildlife', category: 'animal', prompt: 'a photo of an animal, bird, or pet' },
  { id: 'food_meal', category: 'food', prompt: 'a plate of food, dish, or meal' },
  // Publish-gate safety categories (never auto-hide private browsing without eval gate)
  { id: 'pii_badge_card', category: 'pii', prompt: 'a business card, conference name badge, or ID document with personal contact details' },
  { id: 'sensitive_nudity', category: 'sensitive', prompt: 'an explicit or nude intimate photograph' },
];

export const DEFAULT_PROBE_THRESHOLDS = {
  scene: 0.24,
  plant: 0.25,
  animal: 0.25,
  food: 0.25,
  pii: 0.28,
  sensitive: 0.30,
};

export function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Score one image embedding vector against precomputed text-probe vectors.
 * Pure, deterministic, and testable without downloading ONNX weights.
 */
export function scoreEmbeddingAgainstProbes(
  imageVec,
  probeVectors,
  { thresholds = DEFAULT_PROBE_THRESHOLDS, source = 'clip-vit-b32' } = {},
) {
  if (!imageVec || !probeVectors || Object.keys(probeVectors).length === 0) {
    return { status: 'unknown', tags: [], publishWarnings: [] };
  }

  const tags = [];
  const publishWarnings = [];

  for (const probe of SEMANTIC_PROBES) {
    const pVec = probeVectors[probe.id];
    if (!pVec) continue;
    const score = Number(cosineSimilarity(imageVec, pVec).toFixed(4));
    const minScore = thresholds[probe.category] ?? 0.25;
    if (score >= minScore) {
      const entry = {
        tag: probe.id,
        category: probe.category,
        score,
        source,
        reviewed: false,
      };
      tags.push(entry);
      if (probe.category === 'pii' || probe.category === 'sensitive') {
        publishWarnings.push(entry);
      }
    }
  }

  tags.sort((a, b) => b.score - a.score);
  return { status: 'scored', tags, publishWarnings };
}

/**
 * Evaluate whether a trip is clear to publish/export based on per-photo semantic tags.
 * Unscored trips report `status: 'unknown'` rather than falsely claiming `clear`.
 */
export function evaluatePublishGate(trip, photoTagsMap = null) {
  const photos = (trip?.segments || []).flatMap((seg) => seg.photos || []);
  if (!photoTagsMap || photoTagsMap.size === 0 || photos.length === 0) {
    return { status: 'unknown', scoredPhotos: 0, totalPhotos: photos.length, flagged: [] };
  }

  let scoredPhotos = 0;
  const flagged = [];

  for (const photo of photos) {
    const rec = photo?.path ? photoTagsMap.get(photo.path) : null;
    if (!rec || rec.status !== 'scored') continue;
    scoredPhotos += 1;
    const unreviewed = (rec.publishWarnings || []).filter((w) => !w.reviewed);
    if (unreviewed.length > 0) {
      flagged.push({
        path: photo.path,
        filename: photo.filename || photo.path,
        reasons: unreviewed.map((w) => `${w.tag} (${w.score.toFixed(2)})`),
      });
    }
  }

  if (scoredPhotos === 0) {
    return { status: 'unknown', scoredPhotos: 0, totalPhotos: photos.length, flagged: [] };
  }
  const status =
    flagged.length > 0
      ? 'review_required'
      : scoredPhotos < photos.length
      ? 'partial'
      : 'clear';
  return {
    status,
    scoredPhotos,
    totalPhotos: photos.length,
    flagged,
  };
}
