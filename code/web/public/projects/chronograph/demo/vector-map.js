/**
 * Zero-dependency Natural Earth 1:50m TopoJSON decoder + HiDPI vector Canvas renderer.
 * Renders crisp coastlines and country borders at any zoom level (1x to 28x)
 * completely offline from `./data/countries-50m.json`.
 */

export function decodeTopoArcs(topo) {
  const { arcs = [], transform } = topo || {};
  const [sx, sy] = transform?.scale || [1, 1];
  const [tx, ty] = transform?.translate || [0, 0];

  return arcs.map((arc) => {
    let x = 0;
    let y = 0;
    const pts = new Array(arc.length);
    for (let i = 0; i < arc.length; i++) {
      x += arc[i][0];
      y += arc[i][1];
      pts[i] = [x * sx + tx, y * sy + ty];
    }
    return pts;
  });
}

function stitchRing(arcIndices, decodedArcs) {
  const ring = [];
  for (const rawIdx of arcIndices) {
    const rev = rawIdx < 0;
    const arc = decodedArcs[rev ? ~rawIdx : rawIdx];
    if (!arc) continue;
    const start = ring.length > 0 ? 1 : 0;
    if (!rev) {
      for (let i = start; i < arc.length; i++) ring.push(arc[i]);
    } else {
      for (let i = arc.length - 1 - start; i >= 0; i--) ring.push(arc[i]);
    }
  }
  return ring;
}

export function extractTopoPolygons(topo, objectName = 'countries') {
  const decodedArcs = decodeTopoArcs(topo);
  const obj = topo?.objects?.[objectName] || topo?.objects?.land;
  const geoms = obj?.type === 'GeometryCollection' ? obj.geometries : obj ? [obj] : [];
  const rings = [];

  for (const g of geoms) {
    if (g.type === 'Polygon') {
      for (const ringArcs of g.arcs || []) {
        const pts = stitchRing(ringArcs, decodedArcs);
        if (pts.length >= 3) rings.push(pts);
      }
    } else if (g.type === 'MultiPolygon') {
      for (const poly of g.arcs || []) {
        for (const ringArcs of poly || []) {
          const pts = stitchRing(ringArcs, decodedArcs);
          if (pts.length >= 3) rings.push(pts);
        }
      }
    }
  }
  return rings;
}

/**
 * Draw crisp equirectangular vector land + country borders onto a HiDPI canvas
 * matching the exact CSS transform framing of `#scan-map-viewport`.
 */
export function renderVectorMapCanvas(
  canvas,
  rings,
  { width, height, scale, midLat = 0, midLon = 0, tx: forcedTx = null, ty: forcedTy = null, dark = true } = {},
) {
  if (!canvas || !rings?.length || !width || !height) return false;
  const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const targetW = Math.round(width * dpr);
  const targetH = Math.round(height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  ctx.save();
  ctx.scale(dpr, dpr);

  // Ocean background
  ctx.fillStyle = dark ? '#182433' : '#1b2838';
  ctx.fillRect(0, 0, width, height);

  // Match the exact clamped CSS transform used by scan-map pins
  const VH = width / 2;
  const pxX = ((midLon + 180) / 360) * width;
  const pxY = ((90 - midLat) / 180) * VH;
  const s = scale || 1;
  const tx = typeof forcedTx === 'number' ? forcedTx : width / 2 - pxX * s;
  const ty = typeof forcedTy === 'number' ? forcedTy : height / 2 - pxY * s;

  // Subtle lat/lon graticule at higher zoom
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
  ctx.lineWidth = 1;
  const step = s >= 12 ? 2 : s >= 5 ? 5 : 15;
  ctx.beginPath();
  for (let lon = -180; lon <= 180; lon += step) {
    const x = ((lon + 180) / 360) * width * s + tx;
    if (x < -2 || x > width + 2) continue;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let lat = -60; lat <= 80; lat += step) {
    const y = ((90 - lat) / 180) * VH * s + ty;
    if (y < -2 || y > height + 2) continue;
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  // Land polygons + delicate country borders
  ctx.fillStyle = dark ? '#293b4f' : '#2e4258';
  ctx.strokeStyle = 'rgba(180, 205, 230, 0.22)';
  ctx.lineWidth = Math.max(0.6, Math.min(1.1, 1 / Math.sqrt(s)));
  ctx.lineJoin = 'round';

  for (let r = 0; r < rings.length; r++) {
    const pts = rings[r];
    // Fast viewport culling via bounding check
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const x = ((pts[i][0] + 180) / 360) * width * s + tx;
      const y = ((90 - pts[i][1]) / 180) * VH * s + ty;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (maxX < -4 || minX > width + 4 || maxY < -4 || minY > height + 4) continue;

    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = ((pts[i][0] + 180) / 360) * width * s + tx;
      const y = ((90 - pts[i][1]) / 180) * VH * s + ty;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
  return true;
}
