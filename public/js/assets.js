// Asset loading: textures, weapon meshes (converted GTA-style OBJ), CS player models (converted GoldSrc MDL).
import * as THREE from 'three';

const texLoader = new THREE.TextureLoader();
const texCache = new Map();

export function loadTexture(url, { repeat = true, nearest = true } = {}) {
  const key = url + repeat + nearest;
  if (texCache.has(key)) return texCache.get(key);
  const t = texLoader.load(url);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = nearest ? THREE.NearestFilter : THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapNearestFilter;
  t.anisotropy = 2;
  texCache.set(key, t);
  return t;
}

export function loadTextureAsync(url, opts = {}) {
  return new Promise((res) => {
    const t = loadTexture(url, opts);
    if (t.image && t.image.complete !== false && t.image.width) return res(t);
    const img = new Image();
    img.onload = () => { t.image = img; t.needsUpdate = true; res(t); };
    img.onerror = () => res(t);
    img.src = url;
  });
}

export function loadImage(url) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
}

// ------------------------------------------------------------------ weapons
export const WEAPON_FILES = ['ak47', 'bat', 'pistol', 'flamethrower', 'grenade', 'mine', 'm16', 'molotov', 'money', 'rpg', 'shotgun', 'sniper', 'uzi'];
const weaponGeo = {};
const weaponMat = {};

export async function loadWeapons(onProgress) {
  await Promise.all(WEAPON_FILES.map(async (n) => {
    const j = await (await fetch(`assets/weapons/${n}.json`)).json();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(j.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(j.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(j.uv, 2));
    g.setIndex(j.index);
    g.computeBoundingBox();
    weaponGeo[n] = g;
    const tex = loadTexture(`assets/weapons/${n}.png`, { repeat: true });
    tex.flipY = true;
    weaponMat[n] = new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.4, side: THREE.DoubleSide });
    onProgress?.();
  }));
}

export function weaponMesh(name) {
  const m = new THREE.Mesh(weaponGeo[name], weaponMat[name]);
  m.frustumCulled = false;
  return m;
}
export function weaponBounds(name) { return weaponGeo[name].boundingBox; }

// ------------------------------------------------------------------ player models
const playerDefs = new Map();

export async function loadPlayer(name) {
  if (playerDefs.has(name)) return playerDefs.get(name);
  const p = (async () => {
    const [json, bin] = await Promise.all([
      fetch(`assets/players/${name}.json`).then(r => r.json()),
      fetch(`assets/players/${name}.bin`).then(r => r.arrayBuffer()),
    ]);
    const g = json.geo;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bin, g.pos, g.nverts * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(bin, g.nrm, g.nverts * 3), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(bin, g.uv, g.nverts * 2), 2));
    const bone = new Uint16Array(bin, g.bone, g.nverts);
    const si = new Uint16Array(g.nverts * 4), sw = new Float32Array(g.nverts * 4);
    for (let i = 0; i < g.nverts; i++) { si[i * 4] = bone[i]; sw[i * 4] = 1; }
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array(bin, g.index, g.nindex), 1));
    json.groups.forEach((gr, i) => geo.addGroup(gr.start, gr.count, i));
    const mats = json.groups.map(gr => {
      const t = json.textures[gr.tex];
      const tex = loadTexture(`assets/players/${t.file}`, { repeat: true, nearest: true });
      tex.flipY = false;
      return { map: tex, masked: t.masked };
    });
    const anims = {};
    for (const [k, a] of Object.entries(json.anims)) {
      anims[k] = { ...a, data: new Int16Array(bin, a.off, a.frames * json.bones.length * 7) };
    }
    // upper body = "Bip01 Spine" and all its descendants
    const spine = json.bones.findIndex(b => b.name === 'Bip01 Spine');
    const upper = json.bones.map((b, i) => { let k = i; while (k >= 0) { if (k === spine) return true; k = json.bones[k].parent; } return false; });
    return { name, json, geo, mats, anims, upper, nb: json.bones.length };
  })();
  playerDefs.set(name, p);
  return p;
}

// Build a skinned mesh instance for a loaded player def.
// Geometry containing only triangles skinned to bones accepted by `keep(boneName)` (e.g. just the arms)
const subsetCache = new WeakMap();
function subsetGeometry(def, key, keep) {
  let byKey = subsetCache.get(def); if (!byKey) subsetCache.set(def, (byKey = new Map()));
  if (byKey.has(key)) return byKey.get(key);
  const src = def.geo, bone = src.attributes.skinIndex.array, idx = src.index.array;
  const ok = def.json.bones.map(b => keep(b.name));
  const g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) g.setAttribute(k, src.attributes[k]);
  const out = [];
  for (const gr of src.groups) {
    const start = out.length;
    for (let i = gr.start; i < gr.start + gr.count; i += 3) {
      if (ok[bone[idx[i] * 4]] && ok[bone[idx[i + 1] * 4]] && ok[bone[idx[i + 2] * 4]]) out.push(idx[i], idx[i + 1], idx[i + 2]);
    }
    g.addGroup(start, out.length - start, gr.materialIndex);
  }
  g.setIndex(out);
  byKey.set(key, g);
  return g;
}

export function createPlayerMesh(def, tint = null, { subset = null } = {}) {
  const bones = def.json.bones.map(b => {
    const bone = new THREE.Bone();
    bone.name = b.name;
    bone.position.fromArray(b.pos);
    bone.quaternion.fromArray(b.quat);
    return bone;
  });
  def.json.bones.forEach((b, i) => { if (b.parent >= 0) bones[b.parent].add(bones[i]); });
  const materials = def.mats.map(m => new THREE.MeshLambertMaterial({
    map: m.map, alphaTest: m.masked ? 0.5 : 0, side: THREE.DoubleSide, color: tint ?? 0xffffff,
  }));
  const geo = subset ? subsetGeometry(def, subset.key, subset.keep) : def.geo;
  const mesh = new THREE.SkinnedMesh(geo, materials);
  mesh.add(bones[0]);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.frustumCulled = false;
  return { mesh, bones, materials };
}

// ------------------------------------------------------------------ pose sampling
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion();
const Q = 1 / 32767, P = 1 / 128;

// writes pose of anim at time t into pos (Float32Array nb*3) & quat (nb*4)
export function samplePose(def, anim, t, loop, pos, quat, blend = -1) {
  const a = def.anims[anim]; const nb = def.nb; const d = a.data;
  let f0, f1, k;
  if (blend >= 0) { // pitch blend between the 9 aim poses
    const b = Math.max(0, Math.min(a.frames - 1.0001, blend));
    f0 = Math.floor(b); f1 = Math.min(a.frames - 1, f0 + 1); k = b - f0;
  } else {
    let fr = t * a.fps;
    if (loop) fr = fr % a.frames; else fr = Math.min(fr, a.frames - 1);
    f0 = Math.floor(fr); f1 = loop ? (f0 + 1) % a.frames : Math.min(f0 + 1, a.frames - 1); k = fr - f0;
  }
  const o0 = f0 * nb * 7, o1 = f1 * nb * 7;
  for (let i = 0; i < nb; i++) {
    const i0 = o0 + i * 7, i1 = o1 + i * 7;
    pos[i * 3] = (d[i0] + (d[i1] - d[i0]) * k) * P;
    pos[i * 3 + 1] = (d[i0 + 1] + (d[i1 + 1] - d[i0 + 1]) * k) * P;
    pos[i * 3 + 2] = (d[i0 + 2] + (d[i1 + 2] - d[i0 + 2]) * k) * P;
    _qa.set(d[i0 + 3] * Q, d[i0 + 4] * Q, d[i0 + 5] * Q, d[i0 + 6] * Q);
    _qb.set(d[i1 + 3] * Q, d[i1 + 4] * Q, d[i1 + 5] * Q, d[i1 + 6] * Q);
    _qa.slerp(_qb, k);
    quat[i * 4] = _qa.x; quat[i * 4 + 1] = _qa.y; quat[i * 4 + 2] = _qa.z; quat[i * 4 + 3] = _qa.w;
  }
}

// ------------------------------------------------------------------ generated textures
export function canvasTexture(w, h, draw, { repeat = true } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearMipmapNearestFilter;
  return t;
}
