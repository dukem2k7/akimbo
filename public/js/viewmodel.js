// First-person view model, built like a counter-strike v_model: the weapon, a gloved hand closed
// around its grip, a second hand on the fore-end for two-handed guns, and sleeves running from the
// wrists off the bottom of the screen. Sleeve and glove textures are cut from the chosen player
// model's own skin so the arms match the character you picked.
import * as THREE from 'three';
import { weaponMesh, weaponBounds } from './assets.js';
import { WEAPONS } from '../shared/constants.js';

// weapon placement in view space (weapon origin = GTA hand attachment point = the right-hand grip)
// l: left-hand point in weapon space (metres), lAxis: which weapon axis the left hand closes around
// tilt: rake of the pistol grip (radians), bat: two hands stacked on the handle
const VIEW = {
  pistol:       { p: [0.14, -0.135, -0.34], s: 1.0,  tilt: 0.22 },
  uzi:          { p: [0.14, -0.145, -0.34], s: 1.0,  tilt: 0.1 },
  ak47:         { p: [0.13, -0.135, -0.32], s: 0.85, tilt: 0.3, l: [0.33, 0.012, 0] },
  m16:          { p: [0.13, -0.135, -0.32], s: 0.82, tilt: 0.3, l: [0.36, 0.08, 0] },
  shotgun:      { p: [0.13, -0.145, -0.30], s: 0.85, tilt: 0.35, l: [0.34, 0.025, 0] },
  sniper:       { p: [0.13, -0.135, -0.32], s: 0.82, tilt: 0.35, l: [0.40, 0.05, 0] },
  rpg:          { p: [0.18, -0.155, -0.36], s: 0.75, tilt: 0.1, l: [0.24, 0.035, 0] },
  flamethrower: { p: [0.15, -0.165, -0.28], s: 0.75, tilt: 0.2, l: [0.35, -0.03, 0] },
  bat:          { p: [0.21, -0.215, -0.40], s: 1.0, tilt: 0, bat: true, melee: true },
  grenade:      { p: [0.18, -0.165, -0.34], s: 1.15, tilt: 0, thrown: true },
  molotov:      { p: [0.18, -0.185, -0.34], s: 1.05, tilt: 0, thrown: true },
  mine:         { p: [0.13, -0.225, -0.42], s: 0.6, tilt: 0, thrown: true },
};

const PIVOT = [0.15, -0.17, -0.35];
// shoulders in the view model root's space (just behind and below the camera), arm segment
// lengths, and the direction each elbow bends toward
const SHOULDER_R = new THREE.Vector3(0.22, -0.2, 0.3);     // view (0.37,-0.37,-0.05)
const SHOULDER_L = new THREE.Vector3(-0.33, -0.17, 0.4);   // view (-0.18,-0.34,0.05)
const FOREARM = 0.26, UPPER = 0.28;
const POLE_R = new THREE.Vector3(1, -0.55, 0.15).normalize();
const POLE_L = new THREE.Vector3(-0.8, -1, 0.1).normalize();

export const SLEEVES = {
  arctic: 0xd8dce0, gign: 0x30343a, gsg9: 0x3c4a3a, guerilla: 0x5a5236, leet: 0x3a4a2a,
  sas: 0x2c2e34, terror: 0x4a3a2a, urban: 0x4a5a66, vip: 0xe8e8e8,
};
const GLOVES = { vip: 0xc89c80, leet: 0x2a2a2a };

// cut the part of the player skin that a given set of bones is mapped to
function skinPatch(def, re) {
  const g = def.geo, uv = g.attributes.uv.array, bone = g.attributes.skinIndex.array, idx = g.index.array;
  const names = def.json.bones.map(b => re.test(b.name));
  let tex = 0, us = [], vs = [];
  for (const gr of g.groups) for (let i = gr.start; i < gr.start + gr.count; i++) {
    const v = idx[i];
    if (names[bone[v * 4]]) { us.push(uv[v * 2]); vs.push(uv[v * 2 + 1]); tex = gr.materialIndex; }
  }
  const img = def.mats[tex]?.map?.image;
  if (!img || us.length < 3) return null;
  us.sort((a, b) => a - b); vs.sort((a, b) => a - b);
  const q = (a, f) => a[Math.floor((a.length - 1) * f)];
  const u0 = q(us, 0.2), u1 = q(us, 0.8), v0 = q(vs, 0.2), v1 = q(vs, 0.8);
  const W = img.width, H = img.height;
  const sx = Math.floor(u0 * W), sy = Math.floor(v0 * H), sw = Math.max(4, Math.ceil((u1 - u0) * W)), sh = Math.max(4, Math.ceil((v1 - v0) * H));
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const x = c.getContext('2d');
  x.drawImage(img, sx, sy, sw, sh, 0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// a gloved fist closed around the local Y axis (the grip): palm on +Z, fingers wrap round the front
// (+X) to the far side (-Z), thumb over the top. -X points back toward the wrist.
const _Y = new THREE.Vector3(0, 1, 0);
function makeFist(mat, cuffMat) {
  const g = new THREE.Group();
  const seg = (a, b, r, m = mat) => {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), L = d.length();
    const c = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.001, L), 3, 8), m);
    c.position.copy(A).add(B).multiplyScalar(0.5);
    c.quaternion.setFromUnitVectors(_Y, d.normalize());
    g.add(c); return c;
  };
  const R = 0.016; // radius of the grip the hand closes around
  // palm / back of the hand: a flattened ellipsoid on the +Z side
  const palm = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), mat);
  palm.scale.set(0.04, 0.047, 0.017); palm.position.set(-0.01, 0, R + 0.012); g.add(palm);
  // four fingers, three joints each, curled around the grip
  const ys = [0.028, 0.0095, -0.009, -0.026], rs = [0.0088, 0.009, 0.0086, 0.0078];
  ys.forEach((y, i) => {
    const r = rs[i];
    const k0 = [0.018, y, R + 0.013], k1 = [R + 0.012, y, R * 0.35], k2 = [R * 0.55, y, -R - 0.007], k3 = [-R * 0.55, y - 0.002, -R - 0.004];
    seg(k0, k1, r); seg(k1, k2, r * 0.95); seg(k2, k3, r * 0.9);
  });
  // thumb: base of palm, over the top of the grip, tip resting on the far side
  seg([-0.026, 0.026, R + 0.008], [-0.006, 0.044, R * 0.2], 0.0098);
  seg([-0.006, 0.044, R * 0.2], [0.012, 0.04, -R - 0.006], 0.0088);
  // wrist cuff (the sleeve continues from here)
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.033, 0.03, 12), cuffMat);
  cuff.rotation.z = Math.PI / 2; cuff.position.set(-0.05, -0.006, R * 0.7); g.add(cuff);
  return { group: g, wrist: new THREE.Vector3(-0.062, -0.006, R * 0.7) };
}

export class ViewModel {
  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.01, 10);
    this.hemi = new THREE.HemisphereLight(0xe8eef8, 0x667080, 2.0); this.scene.add(this.hemi);
    this.dl = new THREE.DirectionalLight(0xffffff, 1.2); this.dl.position.set(0.4, 1, 0.3); this.scene.add(this.dl);
    this.flashLight = new THREE.PointLight(0xffb060, 0, 2, 2); this.flashLight.position.set(0.15, -0.05, -0.8); this.scene.add(this.flashLight);
    this.root = new THREE.Group(); this.scene.add(this.root);
    this.holder = new THREE.Group(); this.root.add(this.holder);
    this.t = 0; this.bob = 0; this.kick = 0; this.swayX = 0; this.swayY = 0; this.reload = 0; this.reloadMax = 1;
    this.draw = 0; this.swing = 0; this.throwT = 0; this.land = 0;
    this.name = null;
    this.sleeveMat = new THREE.MeshLambertMaterial({ color: 0x30343a });
    this.gloveMat = new THREE.MeshLambertMaterial({ color: 0x1c1c1e });
    this.cuffMat = new THREE.MeshLambertMaterial({ color: 0x141414 });
    // per arm: forearm sleeve, upper-arm sleeve, elbow joint
    const tube = (r0, r1) => { const g = new THREE.CylinderGeometry(r0, r1, 1, 12, 1, true); g.translate(0, 0.5, 0); return g; };
    this.arms = [0, 1].map(() => {
      const fore = new THREE.Mesh(tube(0.031, 0.043), this.sleeveMat);
      const upper = new THREE.Mesh(tube(0.043, 0.052), this.sleeveMat);
      const joint = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), this.sleeveMat);
      this.root.add(fore, upper, joint);
      return { fore, upper, joint, set visible(v) { fore.visible = upper.visible = joint.visible = v; } };
    });
    // muzzle flash sprite
    const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d');
    const grd = g.createRadialGradient(16, 16, 0, 16, 16, 16); grd.addColorStop(0, 'rgba(255,250,210,1)'); grd.addColorStop(0.3, 'rgba(255,180,60,0.9)'); grd.addColorStop(1, 'rgba(255,120,0,0)');
    g.fillStyle = grd; g.beginPath();
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2, r = i % 2 ? 7 : 16; g.lineTo(16 + Math.cos(a) * r, 16 + Math.sin(a) * r); }
    g.fill();
    const tex = new THREE.CanvasTexture(c);
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    this.flash.scale.setScalar(0.18); this.flash.visible = false; this.flash.renderOrder = 10;
    this.flashT = 0;
  }

  setSleeve(skin) {
    this.sleeveMat.color.setHex(SLEEVES[skin] ?? 0x30343a);
    this.gloveMat.color.setHex(GLOVES[skin] ?? 0x1c1c1e);
  }

  // texture the sleeves/gloves from the player model's skin
  setArms(def) {
    const st = skinPatch(def, /Forearm/), gt = skinPatch(def, /Hand|Finger/);
    if (st) { this.sleeveMat.map = st; this.sleeveMat.color.setHex(0xffffff); this.sleeveMat.needsUpdate = true; }
    if (gt) { this.gloveMat.map = gt; this.gloveMat.color.setHex(0xffffff); this.gloveMat.needsUpdate = true; }
    const n = this.name; this.name = null; this.set(n);
  }

  set(name) {
    if (name === this.name) return;
    this.name = name;
    this.holder.clear();
    this.hands = [];
    for (const a of this.arms) a.visible = false;
    if (!name) return;
    const V = VIEW[name] || VIEW.pistol;
    this.V = V; this.draw = 1;
    const w = weaponMesh(name);
    w.material = w.material.clone();
    const g = new THREE.Group();
    w.rotation.y = Math.PI / 2;            // weapon +X (barrel) -> view forward
    if (V.bat) w.rotation.set(-0.35, Math.PI / 2, 0.15);
    g.add(w);
    g.scale.setScalar(V.s);
    g.position.set(V.p[0] - PIVOT[0], V.p[1] - PIVOT[1], V.p[2] - PIVOT[2]);
    this.holder.add(g);
    this.weapon = w; this.weaponGroup = g;

    // right hand on the grip (weapon origin), grip raked back by `tilt`
    const right = makeFist(this.gloveMat, this.cuffMat);
    right.group.rotation.z = V.tilt;
    right.group.scale.setScalar(1 / V.s);
    w.add(right.group);
    this.hands.push({ ...right, arm: this.arms[0], shoulder: SHOULDER_R, pole: POLE_R });
    // left hand: on the fore-end (closing around the barrel axis, palm underneath), or under the
    // right hand on the bat handle
    if (V.l || V.bat) {
      const left = makeFist(this.gloveMat, this.cuffMat);
      const ls = V.bat ? 1 : 1.25; // fore-ends are thicker than pistol grips
      left.group.scale.set(ls / V.s, ls / V.s, -ls / V.s); // mirrored -> left hand
      if (V.bat) left.group.position.set(0, -0.105, 0);
      else {
        left.group.position.set(V.l[0], V.l[1] + 0.018, V.l[2] - 0.008);
        // fist axis (Y) -> barrel (X); palm cupping the fore-end from below-left, thumb up the near side
        left.group.quaternion.setFromEuler(new THREE.Euler(-0.67, 0, -Math.PI / 2, 'XYZ'));
      }
      left.group.traverse(o => { if (o.material) o.material.side = THREE.DoubleSide; });
      w.add(left.group);
      this.hands.push({ ...left, arm: this.arms[1], shoulder: SHOULDER_L, pole: POLE_L });
    }
    const bb = weaponBounds(name);
    this.muzzle = new THREE.Vector3(bb.max.x, (bb.min.y + bb.max.y) / 2 + 0.03, (bb.min.z + bb.max.z) / 2);
    this.flash.position.copy(this.muzzle); this.flash.position.x += 0.06;
    if (!V.melee && !V.thrown) w.add(this.flash);
  }

  // tint by the baked light at the player's position (gamma-space rgb)
  setLight(c) {
    const k = 1 / 0.92;
    this.hemi.color.setRGB(Math.pow(c[0] * k, 2.2) * 0.95, Math.pow(c[1] * k, 2.2) * 0.98, Math.pow(c[2] * k, 2.2));
    this.hemi.groundColor.setRGB(Math.pow(c[0] * k, 2.2) * 0.45, Math.pow(c[1] * k, 2.2) * 0.47, Math.pow(c[2] * k, 2.2) * 0.52);
    this.dl.intensity = 1.3 * Math.min(1.3, (c[0] + c[1] + c[2]) / 3);
  }

  fire(w) {
    const W = WEAPONS[w];
    this.kick = Math.min(1.4, this.kick + (W.kind === 'projectile' ? 1.4 : W.pellets ? 1.2 : W.scope ? 1.3 : 0.55));
    if (W.kind === 'hitscan' || W.kind === 'projectile') { this.flashT = 0.05; this.flash.material.rotation = Math.random() * 6; this.flashLight.intensity = 3; }
  }
  melee() { this.swing = 1; }
  throwAnim() { this.throwT = 1; }
  startReload(t) { this.reload = t; this.reloadMax = t; }
  landed(v) { this.land = Math.min(1, v / 10); }

  // two-bone reach from shoulder to wrist (elbow bends toward the pole), sleeves along each bone
  updateSleeves() {
    this.root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const place = (m, from, to) => {
      const d = new THREE.Vector3().subVectors(to, from), L = d.length();
      m.position.copy(from); m.quaternion.setFromUnitVectors(_Y, d.normalize()); m.scale.set(1, L, 1);
    };
    for (const h of this.hands) {
      const W = h.group.localToWorld(h.wrist.clone()).applyMatrix4(inv), S = h.shoulder;
      const toS = new THREE.Vector3().subVectors(S, W); let d = toS.length(); const dir = toS.clone().divideScalar(d);
      let a = FOREARM, b = UPPER;
      if (d > (a + b) * 0.98) { const k = d / ((a + b) * 0.98); a *= k; b *= k; } // stretch rather than detach
      const x = (a * a - b * b + d * d) / (2 * d), hgt = Math.sqrt(Math.max(0, a * a - x * x));
      const perp = h.pole.clone().addScaledVector(dir, -h.pole.dot(dir)).normalize();
      const E = W.clone().addScaledVector(dir, x).addScaledVector(perp, hgt);
      h.arm.visible = true;
      place(h.arm.fore, E, W);        // pivot at the elbow, reaching to the wrist
      place(h.arm.upper, S, E);       // shoulder to elbow
      h.arm.joint.position.copy(E);
    }
  }

  update(dt, { speed, onGround, mouseDX, mouseDY, scoped }) {
    this.t += dt;
    const V = this.V || VIEW.pistol;
    const moving = onGround ? Math.min(1, speed / 7) : 0;
    this.bob += dt * (6 + speed * 0.9) * (moving > 0.05 ? 1 : 0.3);
    this.kick = Math.max(0, this.kick - dt * 7 * (0.4 + this.kick));
    this.swayX += (-mouseDX * 0.0006 - this.swayX) * Math.min(1, dt * 10);
    this.swayY += (mouseDY * 0.0006 - this.swayY) * Math.min(1, dt * 10);
    this.swayX = Math.max(-0.06, Math.min(0.06, this.swayX)); this.swayY = Math.max(-0.05, Math.min(0.05, this.swayY));
    this.draw = Math.max(0, this.draw - dt * 3.5);
    this.swing = Math.max(0, this.swing - dt * 3.2);
    this.throwT = Math.max(0, this.throwT - dt * 2.8);
    this.land = Math.max(0, this.land - dt * 4);
    if (this.reload > 0) this.reload -= dt;
    this.flashT -= dt; this.flash.visible = this.flashT > 0;
    this.flashLight.intensity = Math.max(0, this.flashLight.intensity - dt * 60);

    const bx = Math.sin(this.bob) * 0.012 * moving, by = -Math.abs(Math.cos(this.bob)) * 0.012 * moving;
    const breathe = Math.sin(this.t * 1.6) * 0.003;
    const r = this.reload > 0 ? Math.sin(Math.PI * (1 - this.reload / this.reloadMax)) : 0;
    const dr = this.draw * this.draw;
    this.root.position.set(PIVOT[0] + bx + this.swayX, PIVOT[1] + by + breathe + this.swayY - r * 0.1 - dr * 0.3 - this.land * 0.05, PIVOT[2] + this.kick * 0.06);
    this.root.rotation.set(this.kick * 0.1 - r * 0.35 + dr * 0.8, this.swayX * 1.5 + r * 0.15, r * 0.75);
    if (V.melee) {
      // bat: wind up over the right shoulder, then a flat swing across to the left
      const s = this.swing, k = s > 0 ? Math.sin((1 - s) * Math.PI) : 0;
      this.holder.rotation.set(-k * 0.9, k * 1.5, -k * 0.5);
      this.holder.position.set(-k * 0.12, k * 0.06, -k * 0.08);
    } else if (V.thrown) {
      const s = this.throwT, k = s > 0 ? Math.sin((1 - s) * Math.PI) : 0;
      this.holder.rotation.set(-k * 1.4, 0, 0); this.holder.position.set(0, k * 0.1, -k * 0.2);
    } else { this.holder.rotation.set(0, 0, 0); this.holder.position.set(0, 0, 0); }
    this.root.visible = !scoped;
    if (this.hands?.length) this.updateSleeves();
  }

  setAspect(a) { this.camera.aspect = a; this.camera.updateProjectionMatrix(); }
}
