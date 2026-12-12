// Pure geometry generation for the arena (no three.js), shared by the browser and the offline
// light baker. Faces are subdivided into ~1 m cells so baked vertex lighting reads like a lightmap.

// material key -> [texture key, metres per repeat, uv mode]
export const MATS = {
  snow: ['snow', 4], snowtop: ['snow', 3], road: ['road', 10], stone: ['stone', 2.5], bricks1: ['bricks1', 2.4],
  bricks2: ['bricks2', 3.2], wood: ['wood', 1.2], crate: ['crate', 1, 'face'], rock: ['rock', 3], bark: ['bark', 1.2],
  concrete: ['concrete', 1.5], window: ['window', 1, 'face'], tire: ['tire', 1, 'face'], lamp: ['lamp', 1, 'face'],
  glass: ['glass', 1, 'face'], fence: ['wirefence', 4.2, 'world'], ice: ['ice', 2],
  metal_red: ['metal_red', 2.6], metal_blue: ['metal_blue', 2.6], metal_green: ['metal_green', 2.6], metal_yellow: ['metal_yellow', 2.6],
  metal_grey: ['metal_grey', 1.6], metal_white: ['metal_white', 2.6],
  door: ['door', 1, 'face'], pine: ['pinetreebit', 1, 'tree'], pinesnow: ['snow', 1, 'tree'],
};

const ARENA = 40;
function lines(a0, a1, fine = 1.0, coarse = 6) {
  const out = [a0];
  let x = a0;
  while (x < a1 - 1e-6) {
    const inside = x > -ARENA && x < ARENA;
    const step = inside ? fine : coarse;
    let nx = Math.min(a1, (Math.floor(x / step + 1e-6) + 1) * step);
    if (nx - x < 0.05 && nx < a1) nx = Math.min(a1, nx + step);
    out.push(nx); x = nx;
  }
  return out;
}

export function buildGeometry(map) {
  const buckets = new Map();
  const bucket = (k) => {
    if (!buckets.has(k)) buckets.set(k, { pos: [], nrm: [], uv: [], idx: [], tree: [] });
    return buckets.get(k);
  };

  // generic subdivided face. axes: fixed axis f at value fv, normal sign ns; in-plane axes a (u) and b (v)
  const face = (k, f, fv, ns, a, a0, a1, b, b0, b1, uvf, isTree = 0) => {
    const B = bucket(k);
    const la = lines(a0, a1), lb = lines(b0, b1, b === 1 ? 1.0 : 1.0);
    const base = B.pos.length / 3;
    const n = [0, 0, 0]; n[f] = ns;
    for (let j = 0; j < lb.length; j++) for (let i = 0; i < la.length; i++) {
      const p = [0, 0, 0]; p[f] = fv; p[a] = la[i]; p[b] = lb[j];
      B.pos.push(p[0], p[1], p[2]); B.nrm.push(n[0], n[1], n[2]);
      const uv = uvf(p); B.uv.push(uv[0], uv[1]); B.tree.push(isTree);
    }
    // winding: (u x v) must point along the normal
    const u = [0, 0, 0], v = [0, 0, 0]; u[a] = 1; v[b] = 1;
    const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const flip = c[f] * ns < 0;
    const W = la.length;
    for (let j = 0; j < lb.length - 1; j++) for (let i = 0; i < W - 1; i++) {
      const i0 = base + j * W + i, i1 = i0 + 1, i2 = i0 + W + 1, i3 = i0 + W;
      if (!flip) B.idx.push(i0, i1, i2, i0, i2, i3); else B.idx.push(i0, i2, i1, i0, i3, i2);
    }
  };

  const outside = (f, fv, ns) => (f !== 1) && Math.abs(fv) >= 38.5 && Math.sign(fv) === ns; // back faces past the clip walls

  const addBox = (box, k, opts = {}) => {
    const [x0, y0, z0, x1, y1, z1] = box;
    const [, s, mode] = MATS[k] || MATS.stone;
    const fm = mode === 'face';
    const H = y1 - y0 || 1;
    const sides = [
      // f, fv, ns, a (horizontal), a0, a1, uv
      [0, x1, 1, 2, z0, z1, (p) => fm ? [(z1 - p[2]) / (z1 - z0), (p[1] - y0) / H] : [-p[2] / s, p[1] / s]],
      [0, x0, -1, 2, z0, z1, (p) => fm ? [(p[2] - z0) / (z1 - z0), (p[1] - y0) / H] : [p[2] / s, p[1] / s]],
      [2, z1, 1, 0, x0, x1, (p) => fm ? [(p[0] - x0) / (x1 - x0), (p[1] - y0) / H] : [p[0] / s, p[1] / s]],
      [2, z0, -1, 0, x0, x1, (p) => fm ? [(x1 - p[0]) / (x1 - x0), (p[1] - y0) / H] : [-p[0] / s, p[1] / s]],
    ];
    for (const [f, fv, ns, a, a0, a1, uvf] of sides) {
      if (outside(f, fv, ns)) continue;
      face(k, f, fv, ns, a, a0, a1, 1, y0, y1, uvf);
    }
    const topK = opts.snowTop ? 'snowtop' : k;
    const [, ts, tmode] = MATS[topK] || MATS.stone;
    face(topK, 1, y1, 1, 0, x0, x1, 2, z0, z1, (p) => tmode === 'face' ? [(p[0] - x0) / (x1 - x0), (z1 - p[2]) / (z1 - z0)] : [p[0] / ts, -p[2] / ts]);
    if (y0 > 0.4) face(k, 1, y0, -1, 0, x0, x1, 2, z0, z1, (p) => fm ? [(p[0] - x0) / (x1 - x0), (p[2] - z0) / (z1 - z0)] : [p[0] / s, p[2] / s]);
  };

  for (const bx of map.boxes) {
    if (bx.m === 'clip' || bx.hidden) continue;
    const [x0, , z0, x1, y1, z1] = bx.b;
    const snowy = bx.snow && !['snow', 'road', 'fence', 'glass', 'window', 'ice', 'lamp'].includes(bx.m) && y1 > 0.1;
    addBox(bx.b, bx.m, { snowTop: snowy });
    if (snowy && y1 > 0.3 && (x1 - x0) > 0.2 && (z1 - z0) > 0.2) {
      const o = 0.035, th = Math.min(0.09, 0.03 + (x1 - x0) * 0.01);
      addBox([x0 - o, y1, z0 - o, x1 + o, y1 + th, z1 + o], 'snowtop', { snowTop: true });
    }
  }

  // door quads
  for (const d of map.decals) {
    const [x, y, z] = d.p, hw = d.w / 2, hh = d.h / 2;
    if (d.n === 'z+') face(d.m, 2, z, 1, 0, x - hw, x + hw, 1, y - hh, y + hh, (p) => [(p[0] - x + hw) / d.w, (p[1] - y + hh) / d.h]);
    if (d.n === 'z-') face(d.m, 2, z, -1, 0, x - hw, x + hw, 1, y - hh, y + hh, (p) => [(x + hw - p[0]) / d.w, (p[1] - y + hh) / d.h]);
    if (d.n === 'x+') face(d.m, 0, x, 1, 2, z - hw, z + hw, 1, y - hh, y + hh, (p) => [(z + hw - p[2]) / d.w, (p[1] - y + hh) / d.h]);
    if (d.n === 'x-') face(d.m, 0, x, -1, 2, z - hw, z + hw, 1, y - hh, y + hh, (p) => [(p[2] - z + hw) / d.w, (p[1] - y + hh) / d.h]);
  }

  // pine trees: stacked open cones (needles) + snow caps, GTA-style low poly
  const cone = (k, cx, cy, cz, r, h, seg, open, rot) => {
    const B = bucket(k); const base = B.pos.length / 3;
    const slope = Math.atan2(r, h);
    for (let i = 0; i <= seg; i++) {
      const a = rot + (i / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const nx = ca * Math.cos(slope), ny = Math.sin(slope), nz = sa * Math.cos(slope);
      // apex, then rim
      B.pos.push(cx, cy + h / 2, cz); B.nrm.push(nx, ny, nz); B.uv.push(i / seg * 3, 3); B.tree.push(1);
      B.pos.push(cx + ca * r, cy - h / 2, cz + sa * r); B.nrm.push(nx, ny, nz); B.uv.push(i / seg * 3, 0); B.tree.push(1);
    }
    for (let i = 0; i < seg; i++) { const a0 = base + i * 2; B.idx.push(a0, a0 + 3, a0 + 1); }
    if (!open) {
      const c0 = B.pos.length / 3;
      B.pos.push(cx, cy - h / 2, cz); B.nrm.push(0, -1, 0); B.uv.push(0.5, 0.5); B.tree.push(1);
      for (let i = 0; i <= seg; i++) { const a = rot + (i / seg) * Math.PI * 2; B.pos.push(cx + Math.cos(a) * r, cy - h / 2, cz + Math.sin(a) * r); B.nrm.push(0, -1, 0); B.uv.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5); B.tree.push(1); }
      for (let i = 0; i < seg; i++) B.idx.push(c0, c0 + 1 + i, c0 + 2 + i);
    }
  };
  const crowns = [];
  for (const t of map.trees) {
    const [x, y, z] = t.p, h = t.h;
    for (let i = 0; i < 4; i++) {
      const f = i / 4, r = (1 - f) * h * 0.32 + 0.4, th = h * 0.36, cy = y + h * 0.28 + f * h * 0.62;
      cone('pine', x, cy, z, r, th, 8, true, (x * 7 + i) % 3);
      cone('pinesnow', x, cy + th * 0.24, z, r * 0.72, th * 0.55, 8, false, (x * 7 + i) % 3);
    }
    crowns.push([x - h * 0.22, y + h * 0.2, z - h * 0.22, x + h * 0.22, y + h * 0.95, z + h * 0.22]);
  }
  return { buckets, crowns };
}

export function bucketOrder(buckets) { return [...buckets.keys()].sort(); }
