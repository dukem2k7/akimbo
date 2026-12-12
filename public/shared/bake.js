// Offline/online light baker: GTA III–style prelit vertex colours / GoldSrc-like lightmaps.
// Uses the wasm raycaster: soft sun shadows, sky occlusion, one bounce off the snow, street lamps.
import { loadMapPhysics } from './map.js';
import { bucketOrder } from './worldgeo.js';

export const LIGHT = {
  // gamma-space colours (the client converts to linear)
  min: [0.11, 0.12, 0.15],      // nothing gets darker than this
  sky: [0.58, 0.62, 0.71],      // overcast sky dome
  bounce: [0.30, 0.31, 0.34],   // light reflected off snow
  sun: [0.74, 0.66, 0.52],      // weak, low winter sun
  sunDir: norm([0.42, 0.62, 0.36]),
  lamp: [1.0, 0.62, 0.28], lampRadius: 10.5, lampPower: 1.25,
  max: 1.6,                     // overbright headroom (GoldSrc-style)
};
const DECOR = 16, CROWN = 8, NOBULLET = 2;

function norm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }

// stratified cosine-weighted directions around +Y, rotated per vertex
const SKY_N = 14;
const SKY_DIRS = (() => {
  const out = [];
  for (let i = 0; i < SKY_N; i++) {
    const u = (i + 0.5) / SKY_N, phi = i * 2.399963;
    const r = Math.sqrt(u), y = Math.sqrt(1 - u);
    out.push([r * Math.cos(phi), y, r * Math.sin(phi)]);
  }
  return out;
})();

function basis(n) {
  const a = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const t = norm([a[1] * n[2] - a[2] * n[1], a[2] * n[0] - a[0] * n[2], a[0] * n[1] - a[1] * n[0]]);
  const b = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
  return [t, b];
}

function addOccluders(phys, map, crowns) {
  phys.clear();
  for (const bx of map.boxes) {
    if (['glass', 'lamp', 'clip'].includes(bx.m) || (bx.m === 'window' && !bx.hidden)) continue;
    phys.addBox(bx.b, bx.decor ? DECOR : bx.f);
  }
  for (const c of crowns) phys.addBox(c, CROWN);
}

function shade(phys, p, n, lights, ignore, rot) {
  const L = LIGHT;
  const o = [p[0] + n[0] * 0.04, p[1] + n[1] * 0.04, p[2] + n[2] * 0.04];
  let sky = 0, bounce = 0;
  const [t, b] = basis(n);
  const cr = Math.cos(rot), sr = Math.sin(rot);
  for (const d0 of SKY_DIRS) {
    const dx = d0[0] * cr - d0[2] * sr, dz = d0[0] * sr + d0[2] * cr, dy = d0[1];
    const d = [t[0] * dx + n[0] * dy + b[0] * dz, t[1] * dx + n[1] * dy + b[1] * dz, t[2] * dx + n[2] * dy + b[2] * dz];
    const hit = phys.raycast(o, d, 18, ignore);
    if (hit < 0) {
      if (d[1] > -0.05) sky++; else bounce += 0.8; // below the horizon with nothing hit = open snow field
    } else if (phys.hit[2] > 0.5) bounce += Math.min(1, hit / 4) ;
  }
  sky /= SKY_N; bounce /= SKY_N;
  // soft sun
  let sun = 0;
  const ndl = n[0] * L.sunDir[0] + n[1] * L.sunDir[1] + n[2] * L.sunDir[2];
  if (ndl > 0) {
    const J = [[0, 0], [0.035, 0.012], [-0.02, 0.03], [0.012, -0.035]];
    for (const [ja, jb] of J) {
      const d = norm([L.sunDir[0] + ja, L.sunDir[1] + jb * 0.5, L.sunDir[2] + jb]);
      if (phys.raycast(o, d, 90, ignore) < 0) sun++;
    }
    sun = (sun / J.length) * ndl;
  }
  const c = [0, 0, 0];
  for (let k = 0; k < 3; k++) c[k] = L.min[k] + L.sky[k] * sky + L.bounce[k] * bounce + L.sun[k] * sun;
  // street lamps
  for (const lp of lights) {
    const v = [lp.p[0] - o[0], lp.p[1] - o[1], lp.p[2] - o[2]];
    const dist = Math.hypot(v[0], v[1], v[2]);
    if (dist > L.lampRadius || dist < 1e-3) continue;
    const ld = [v[0] / dist, v[1] / dist, v[2] / dist];
    const nl = n[0] * ld[0] + n[1] * ld[1] + n[2] * ld[2];
    if (nl <= 0) continue;
    const vis = phys.raycast(o, ld, dist - 0.4, ignore) < 0 ? 1 : 0;
    if (!vis) continue;
    const f = Math.pow(1 - dist / L.lampRadius, 2) * nl * L.lampPower;
    for (let k = 0; k < 3; k++) c[k] += L.lamp[k] * f;
  }
  for (let k = 0; k < 3; k++) c[k] = Math.min(L.max, c[k]);
  return c;
}

function hash3(x, y, z) { const h = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return (h - Math.floor(h)) * Math.PI * 2; }

export const PROBE = { ox: -38, oy: 0.4, oz: -38, step: 2, nx: 39, ny: 9, nz: 39 };

export function geometryHash(buckets) {
  let h = 0;
  for (const k of bucketOrder(buckets)) {
    const p = buckets.get(k).pos;
    h = (h + p.length * 7.31) % 1e9;
    for (let i = 0; i < p.length; i += 37) h = (h * 1.0000013 + p[i] * (i % 11 + 1)) % 1e9;
  }
  return Math.round(h);
}

// Returns { colors: Map(key -> Float32Array rgb per vertex), probes: Float32Array }
export function bakeLighting(phys, map, geo, onProgress) {
  addOccluders(phys, map, geo.crowns);
  const lights = map.lights;
  const colors = new Map();
  let done = 0, total = 0;
  for (const B of geo.buckets.values()) total += B.pos.length / 3;
  for (const k of bucketOrder(geo.buckets)) {
    const B = geo.buckets.get(k);
    const n = B.pos.length / 3, out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const p = [B.pos[i * 3], B.pos[i * 3 + 1], B.pos[i * 3 + 2]], nn = [B.nrm[i * 3], B.nrm[i * 3 + 1], B.nrm[i * 3 + 2]];
      const ignore = NOBULLET | (B.tree[i] ? CROWN : 0);
      const c = shade(phys, p, nn, lights, ignore, hash3(p[0], p[1], p[2]));
      out[i * 3] = c[0]; out[i * 3 + 1] = c[1]; out[i * 3 + 2] = c[2];
      if (++done % 4000 === 0) onProgress?.(done / total);
    }
    colors.set(k, out);
  }
  // light probes for players / pickups (average of up + sideways normals)
  const P = PROBE, probes = new Float32Array(P.nx * P.ny * P.nz * 3);
  const dirs = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
  let q = 0;
  for (let y = 0; y < P.ny; y++) for (let z = 0; z < P.nz; z++) for (let x = 0; x < P.nx; x++) {
    const p = [P.ox + x * P.step, P.oy + y * P.step, P.oz + z * P.step];
    const acc = [0, 0, 0];
    for (const d of dirs) { const c = shade(phys, p, d, lights, NOBULLET, hash3(p[0], p[1], p[2])); acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2]; }
    probes[q++] = acc[0] / 5; probes[q++] = acc[1] / 5; probes[q++] = acc[2] / 5;
  }
  loadMapPhysics(phys, map);
  return { colors, probes };
}

// pack to Uint8 (gamma-space, /LIGHT.max)
export function packBake(buckets, bake) {
  const order = bucketOrder(buckets);
  const counts = order.map(k => bake.colors.get(k).length / 3);
  const total = counts.reduce((a, b) => a + b, 0) * 3 + bake.probes.length;
  const bytes = new Uint8Array(total);
  let o = 0;
  const put = (arr) => { for (let i = 0; i < arr.length; i++) bytes[o++] = Math.round(Math.min(1, arr[i] / LIGHT.max) * 255); };
  order.forEach(k => put(bake.colors.get(k)));
  put(bake.probes);
  return { header: { order, counts, probe: PROBE, hash: geometryHash(buckets), max: LIGHT.max }, bytes };
}

export function unpackBake(header, bytes, buckets) {
  if (header.hash !== geometryHash(buckets)) return null;
  const colors = new Map(); let o = 0;
  const take = (n) => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = (bytes[o++] / 255) * header.max; return a; };
  header.order.forEach((k, i) => colors.set(k, take(header.counts[i] * 3)));
  const P = header.probe;
  const probes = take(P.nx * P.ny * P.nz * 3);
  return { colors, probes };
}

// trilinear probe lookup -> gamma-space rgb
export function sampleProbe(probes, p, out = [0, 0, 0]) {
  const P = PROBE;
  const fx = Math.max(0, Math.min(P.nx - 1.001, (p[0] - P.ox) / P.step));
  const fy = Math.max(0, Math.min(P.ny - 1.001, (p[1] - P.oy) / P.step));
  const fz = Math.max(0, Math.min(P.nz - 1.001, (p[2] - P.oz) / P.step));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), z0 = Math.floor(fz);
  const tx = fx - x0, ty = fy - y0, tz = fz - z0;
  out[0] = out[1] = out[2] = 0;
  for (let dy = 0; dy < 2; dy++) for (let dz = 0; dz < 2; dz++) for (let dx = 0; dx < 2; dx++) {
    const w = (dx ? tx : 1 - tx) * (dy ? ty : 1 - ty) * (dz ? tz : 1 - tz);
    const i = (((y0 + dy) * P.nz + (z0 + dz)) * P.nx + (x0 + dx)) * 3;
    out[0] += probes[i] * w; out[1] += probes[i + 1] * w; out[2] += probes[i + 2] * w;
  }
  return out;
}
