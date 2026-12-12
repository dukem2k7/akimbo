// Builds the renderable Snow City: subdivided geometry with baked (prelit) vertex lighting rendered
// unlit, the way GTA III (RenderWare prelighting) and GoldSrc (lightmaps) lit their worlds.
import * as THREE from 'three';
import { loadTextureAsync, canvasTexture } from './assets.js';
import { buildGeometry, MATS, bucketOrder } from '../shared/worldgeo.js';
import { bakeLighting, unpackBake, sampleProbe, LIGHT } from '../shared/bake.js';

const T = (n) => `assets/textures/${n}.png`;

function noise(ctx, w, h, amt) {
  const id = ctx.getImageData(0, 0, w, h); const d = id.data;
  for (let i = 0; i < d.length; i += 4) { const n = (Math.random() - 0.5) * amt; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  ctx.putImageData(id, 0, 0);
}
const smooth = (t) => { t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; t.generateMipmaps = true; return t; };

function makeGenerated(tx) {
  const gen = {};
  gen.road = canvasTexture(512, 512, (c, w, h) => {
    for (let y = 0; y < h; y += 256) for (let x = 0; x < w; x += 256) c.drawImage(tx.asphaltdark.image, x, y, 256, 256);
    // ploughed slush: lighter grey band edges, packed snow in the tyre gaps
    for (let i = 0; i < 90; i++) {
      const x = Math.random() * w, y = Math.random() * h, r = 6 + Math.random() * 34;
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(232,236,242,0.8)'); g.addColorStop(1, 'rgba(232,236,242,0)');
      c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    c.fillStyle = 'rgba(30,32,36,0.45)';
    for (const ty of [110, 160, 350, 400]) for (let x = 0; x < w; x += 2) c.fillRect(x, ty + Math.sin(x * 0.02) * 3, 2, 16 + Math.random() * 3);
    noise(c, w, h, 14);
  });
  gen.crate = canvasTexture(128, 128, (c, w, h) => {
    c.drawImage(tx.wood.image, 0, 0, w, h);
    c.fillStyle = 'rgba(60,35,10,0.35)'; c.fillRect(0, 0, w, h);
    c.drawImage(tx.wood.image, 12, 12, w - 24, h - 24);
    c.strokeStyle = '#3b2410'; c.lineWidth = 3; c.strokeRect(10.5, 10.5, w - 21, h - 21);
    c.save(); c.translate(w / 2, h / 2); c.rotate(Math.PI / 4); c.fillStyle = 'rgba(70,40,12,0.5)'; c.fillRect(-90, -7, 180, 14); c.restore();
    c.fillStyle = '#2a1a0a'; for (const [x, y] of [[6, 6], [w - 6, 6], [6, h - 6], [w - 6, h - 6]]) c.fillRect(x - 2, y - 2, 4, 4);
    c.font = 'bold 12px "Trebuchet MS", sans-serif'; c.fillStyle = 'rgba(30,20,8,0.55)'; c.fillText('fragile', 40, 24);
  });
  const metal = (base) => canvasTexture(64, 128, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 8) { c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(x, 0, 3, h); c.fillStyle = 'rgba(0,0,0,0.22)'; c.fillRect(x + 5, 0, 2, h); }
    c.fillStyle = 'rgba(80,40,20,0.35)';
    for (let i = 0; i < 12; i++) c.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 5, 2 + Math.random() * 12);
    noise(c, w, h, 16);
  });
  gen.metal_red = metal('#8a2a22'); gen.metal_blue = metal('#2c4a78'); gen.metal_green = metal('#3a5a32');
  gen.metal_yellow = metal('#b08a22'); gen.metal_grey = metal('#5c6066'); gen.metal_white = metal('#c8ccd0');
  gen.window = canvasTexture(64, 64, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#6c7f96'); g.addColorStop(0.45, '#1b2430'); g.addColorStop(1, '#3a4a5c');
    c.fillStyle = g; c.fillRect(0, 0, w, h); c.fillStyle = '#2a2a2a'; c.fillRect(30, 0, 4, h); c.fillRect(0, 30, w, 4);
    c.strokeStyle = '#3a3a3a'; c.lineWidth = 4; c.strokeRect(2, 2, w - 4, h - 4);
    c.fillStyle = 'rgba(255,255,255,0.22)'; c.fillRect(6, 6, 16, 3);
  });
  gen.concrete = canvasTexture(64, 64, (c, w, h) => { c.drawImage(tx.stone.image, 0, 0, w, h); c.fillStyle = 'rgba(200,200,190,0.45)'; c.fillRect(0, 0, w, h); noise(c, w, h, 12); });
  gen.tire = canvasTexture(16, 16, (c, w, h) => { c.fillStyle = '#18181a'; c.fillRect(0, 0, w, h); c.fillStyle = '#555'; c.fillRect(5, 5, 6, 6); });
  gen.lamp = canvasTexture(8, 8, (c) => { c.fillStyle = '#fff1d0'; c.fillRect(0, 0, 8, 8); });
  gen.glass = canvasTexture(16, 16, (c) => { c.fillStyle = 'rgba(160,190,210,0.35)'; c.fillRect(0, 0, 16, 16); });
  gen.ice = canvasTexture(128, 128, (c, w, h) => { c.drawImage(tx.snow.image, 0, 0, w, h); c.fillStyle = 'rgba(120,170,215,0.45)'; c.fillRect(0, 0, w, h); });
  for (const t of Object.values(gen)) smooth(t);
  return gen;
}

export async function buildWorld(scene, map, phys, onStatus) {
  const names = ['snow', 'stone', 'bricks1', 'bricks2', 'wood', 'rock', 'bark', 'wirefence', 'asphaltdark', 'door', 'pinetreebit', 'snowflakes'];
  const tx = {};
  await Promise.all(names.map(async n => { tx[n] = smooth(await loadTextureAsync(T(n))); }));
  const gen = makeGenerated(tx);
  const tex = (k) => gen[k] || tx[k];

  // geometry + baked light
  const geo = buildGeometry(map);
  let bake = null;
  try {
    const [hdr, bin] = await Promise.all([fetch('assets/lightmap.json').then(r => r.json()), fetch('assets/lightmap.bin').then(r => r.arrayBuffer())]);
    bake = unpackBake(hdr, new Uint8Array(bin), geo.buckets);
  } catch { bake = null; }
  if (!bake) {
    onStatus?.('baking lightmaps (first run)…');
    await new Promise(r => setTimeout(r, 30));
    bake = bakeLighting(phys, map, geo);
  }

  const group = new THREE.Group();
  for (const k of bucketOrder(geo.buckets)) {
    const B = geo.buckets.get(k);
    const [texKey] = MATS[k] || MATS.stone;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(B.uv, 2));
    const gc = bake.colors.get(k), lin = new Float32Array(gc.length);
    for (let i = 0; i < gc.length; i++) lin[i] = Math.pow(gc[i], 2.2);
    if (k === 'lamp') lin.fill(1.6);
    g.setAttribute('color', new THREE.BufferAttribute(lin, 3));
    g.setIndex(B.idx);
    g.computeBoundingSphere();
    const t = tex(texKey);
    const alpha = k === 'fence' || k === 'pine';
    const mat = new THREE.MeshBasicMaterial({
      map: t, vertexColors: true, fog: true, color: k === 'pine' ? 0x7f9e74 : 0xffffff,
      transparent: k === 'glass', opacity: k === 'glass' ? 0.45 : 1, depthWrite: k !== 'glass',
      alphaTest: alpha ? 0.45 : 0, side: alpha || k === 'glass' ? THREE.DoubleSide : THREE.FrontSide,
    });
    group.add(new THREE.Mesh(g, mat));
  }
  scene.add(group);

  // sky dome: overcast gradient that melts into the fog at the horizon
  const sky = new THREE.Mesh(new THREE.SphereGeometry(350, 24, 12), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(0x8d96a6) }, horizon: { value: scene.fog.color.clone() } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 top, horizon; varying vec3 vP; void main(){ float t = smoothstep(-0.05, 0.55, vP.y); gl_FragColor = vec4(mix(horizon, top, t), 1.0); }',
  }));
  sky.renderOrder = -10; sky.frustumCulled = false;
  scene.add(sky);

  return { group, sky, textures: tx, probes: bake.probes, sampleLight: (p, out) => sampleProbe(bake.probes, p, out) };
}

// ---------------------------------------------------------------- GTA III coronas
export class Coronas {
  constructor(scene, lights) {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,240,210,1)'); grd.addColorStop(0.12, 'rgba(255,200,130,0.85)'); grd.addColorStop(0.4, 'rgba(255,150,60,0.25)'); grd.addColorStop(1, 'rgba(255,120,30,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    g.globalCompositeOperation = 'lighter';
    for (const a of [0, Math.PI / 2]) { g.save(); g.translate(64, 64); g.rotate(a); const s = g.createLinearGradient(-64, 0, 64, 0); s.addColorStop(0, 'rgba(255,190,120,0)'); s.addColorStop(0.5, 'rgba(255,220,170,0.5)'); s.addColorStop(1, 'rgba(255,190,120,0)'); g.fillStyle = s; g.fillRect(-64, -1.5, 128, 3); g.restore(); }
    const tex = new THREE.CanvasTexture(c);
    this.items = lights.map(l => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, fog: false, transparent: true, opacity: 0 }));
      s.position.set(l.p[0], l.p[1] + 0.3, l.p[2]); s.renderOrder = 5;
      scene.add(s);
      return { s, vis: 0 };
    });
  }
  update(dt, cam, phys) {
    for (const it of this.items) {
      const p = it.s.position, d = cam.position.distanceTo(p);
      const toward = new THREE.Vector3().subVectors(p, cam.position).normalize();
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
      const inFront = toward.dot(fwd) > 0.2;
      const visible = inFront && d < 90 && phys.los([cam.position.x, cam.position.y, cam.position.z], [p.x - toward.x * 0.5, p.y - toward.y * 0.5, p.z - toward.z * 0.5]);
      it.vis += ((visible ? 1 : 0) - it.vis) * Math.min(1, dt * 10);
      it.s.material.opacity = it.vis * Math.min(1, 0.35 + 18 / (d + 8));
      it.s.scale.setScalar(1.4 + d * 0.045);
    }
  }
}

// ---------------------------------------------------------------- snow: GTA snow-mod style scrolling flake layers + 3D flakes
export function createSnowfall(scene, flakesTex) {
  const group = new THREE.Group();
  const t = flakesTex.clone(); t.needsUpdate = true; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  const layers = [];
  for (const [r, h, rep, speed, op] of [[2.4, 8, 2, 1.6, 0.9], [5.5, 14, 3.5, 1.25, 0.75], [11, 22, 6, 0.95, 0.6], [20, 34, 9, 0.8, 0.45]]) {
    const tt = t.clone(); tt.needsUpdate = true; tt.repeat.set(rep * 3, rep * h / (r * 2.2));
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 20, 1, true), new THREE.MeshBasicMaterial({ map: tt, transparent: true, opacity: op, depthWrite: false, side: THREE.DoubleSide, fog: true, blending: THREE.NormalBlending, color: 0xffffff }));
    m.frustumCulled = false; m.renderOrder = 4;
    group.add(m); layers.push({ m, tt, speed, rep });
  }
  scene.add(group);
  // a few large near flakes for parallax
  const n = 1400, g = new THREE.BufferGeometry();
  const pos = new Float32Array(n * 3), rnd = new Float32Array(n);
  for (let i = 0; i < n; i++) { pos[i * 3] = Math.random() * 40; pos[i * 3 + 1] = Math.random() * 20; pos[i * 3 + 2] = Math.random() * 40; rnd[i] = Math.random(); }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('rnd', new THREE.BufferAttribute(rnd, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uScale: { value: 300 } }]),
    vertexShader: `uniform float uTime; uniform vec3 uCam; uniform float uScale; attribute float rnd; varying float vA;
      #include <fog_pars_vertex>
      void main(){ vec3 p = position; p.y -= uTime * (1.0 + rnd); p.x += uTime * 0.9 + sin(uTime * (0.7 + rnd) + rnd * 40.0) * 0.5; p.z += uTime * 0.3 + cos(uTime * 0.6 + rnd * 20.0) * 0.5;
        vec3 box = vec3(40.0, 20.0, 40.0); p = mod(p - uCam + box * 0.5, box) + uCam - box * 0.5;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = (0.05 + rnd * 0.04) * uScale / -mvPosition.z; vA = 0.7 + rnd * 0.3;
        #include <fog_vertex>
      }`,
    fragmentShader: `varying float vA;
      #include <fog_pars_fragment>
      void main(){ vec2 c = gl_PointCoord - 0.5; float d = dot(c, c); if (d > 0.25) discard; gl_FragColor = vec4(vec3(1.0), vA * (1.0 - d * 3.0));
      #include <fog_fragment>
      }`,
  });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; scene.add(pts);
  return {
    update(time, cam, scale) {
      group.position.copy(cam.position);
      for (const L of layers) { L.tt.offset.y = time * L.speed * 0.18 * L.rep / 4; L.tt.offset.x = -time * 0.02 * L.rep / 4; }
      mat.uniforms.uTime.value = time; mat.uniforms.uCam.value.copy(cam.position); mat.uniforms.uScale.value = scale;
    },
  };
}

export { LIGHT };
