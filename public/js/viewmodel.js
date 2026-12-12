// First-person weapon + chunky low-poly arms, rendered in their own scene on top of the world.
import * as THREE from 'three';
import { weaponMesh, weaponBounds } from './assets.js';
import { WEAPONS } from '../shared/constants.js';
import { Avatar } from './avatar.js';

// arms come from the player's own CS model: upper arms down to the fingertips
const ARM_BONES = /(Forearm|Hand|Finger|knuckle|wrist)/; // forearms + hands, like a cs v_model
// where the (invisible) body stands relative to the camera, per CS animation set
const ARMS_POSE = {
  default:   { p: [0.02, -1.5, 0.12], pitch: 0.12 },
  onehanded: { p: [0.0, -1.48, 0.16], pitch: 0.18 },
  knife:     { p: [-0.02, -1.5, 0.1], pitch: 0.1 },
  grenade:   { p: [0.0, -1.5, 0.12], pitch: 0.1 },
  rifle:     { p: [0.02, -1.5, 0.14], pitch: 0.12 },
};

// per-weapon placement in view space: position, scale, and where the left hand grips (weapon space)
const VIEW = {
  pistol:       { p: [0.15, -0.19, -0.36], s: 1.0, lh: null },
  uzi:          { p: [0.15, -0.18, -0.36], s: 1.0, lh: null },
  ak47:         { p: [0.15, -0.18, -0.37], s: 0.85, lh: [0.30, -0.02, -0.02] },
  m16:          { p: [0.15, -0.18, -0.37], s: 0.82, lh: [0.30, -0.02, -0.02] },
  shotgun:      { p: [0.16, -0.19, -0.38], s: 0.85, lh: [0.40, -0.02, 0.0] },
  sniper:       { p: [0.14, -0.18, -0.37], s: 0.82, lh: [0.33, -0.03, -0.02] },
  rpg:          { p: [0.22, -0.2, -0.5], s: 0.7, lh: [0.05, 0.02, 0.0], ry: 0 },
  flamethrower: { p: [0.17, -0.22, -0.26], s: 0.75, lh: [0.36, -0.02, 0.0] },
  bat:          { p: [0.22, -0.26, -0.42], s: 1.0, lh: null, melee: true },
  grenade:      { p: [0.20, -0.20, -0.36], s: 1.2, lh: null, thrown: true },
  molotov:      { p: [0.20, -0.22, -0.36], s: 1.1, lh: null, thrown: true },
  mine:         { p: [0.10, -0.28, -0.45], s: 0.6, lh: null, thrown: true },
};

const PIVOT = [0.15, -0.17, -0.35];

export const SLEEVES = {
  arctic: 0xd8dce0, gign: 0x30343a, gsg9: 0x3c4a3a, guerilla: 0x5a5236, leet: 0x3a4a2a,
  sas: 0x2c2e34, terror: 0x4a3a2a, urban: 0x4a5a66, vip: 0xe8e8e8,
};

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
    this.name = null; this.sleeve = 0x30343a;
    // muzzle flash sprite
    const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d');
    const grd = g.createRadialGradient(16, 16, 0, 16, 16, 16); grd.addColorStop(0, 'rgba(255,250,210,1)'); grd.addColorStop(0.3, 'rgba(255,180,60,0.9)'); grd.addColorStop(1, 'rgba(255,120,0,0)');
    g.fillStyle = grd; g.beginPath();
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2, r = i % 2 ? 7 : 16; g.lineTo(16 + Math.cos(a) * r, 16 + Math.sin(a) * r); }
    g.fill();
    const tex = new THREE.CanvasTexture(c); tex.magFilter = THREE.NearestFilter;
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    this.flash.scale.setScalar(0.18); this.flash.visible = false; this.flash.renderOrder = 10;
    this.flashT = 0;
  }

  setSleeve(skin) { this.sleeve = SLEEVES[skin] ?? 0x30343a; if (this.name) { const n = this.name; this.name = null; this.set(n); } }

  // called once the player's model is loaded
  setArms(def) {
    if (this.arms) this.holder.remove(this.arms.root);
    this.arms = new Avatar(def, { subset: { key: 'arms', keep: (n) => ARM_BONES.test(n) } });
    this.arms.materials.forEach(m => { m.side = THREE.FrontSide; });
    this.holder.add(this.arms.root);
    const n = this.name; this.name = null; this.set(n);
  }

  set(name) {
    if (name === this.name) return;
    this.name = name;
    if (this.weaponGroup) { this.holder.remove(this.weaponGroup); this.weaponGroup = null; }
    if (this.flash.parent) this.flash.parent.remove(this.flash);
    if (!name) { this.arms?.setWeapon(null); if (this.arms) this.arms.root.visible = false; return; }
    const V = VIEW[name] || VIEW.pistol;
    this.V = V; this.draw = 1;
    if (this.arms) {
      this.arms.root.visible = true;
      this.arms.setWeapon(name);
      this.fitFor = null;
      this.weapon = this.arms.weaponMeshObj;
      this.muzzle = this.arms.muzzleLocal.clone();
    } else {
      // fallback until the model has loaded: just the floating weapon
      const w = weaponMesh(name);
      const g = new THREE.Group();
      w.rotation.y = Math.PI / 2;
      if (name === 'bat') { w.rotation.set(0.25, 0, -0.35); w.position.set(0.0, -0.18, 0); }
      if (V.thrown) w.rotation.set(0, Math.PI / 2, 0);
      g.add(w); g.scale.setScalar(V.s); g.position.set(V.p[0] - PIVOT[0], V.p[1] - PIVOT[1], V.p[2] - PIVOT[2]);
      this.holder.add(g);
      this.weapon = w; this.weaponGroup = g;
      const bb = weaponBounds(name);
      this.muzzle = new THREE.Vector3(bb.max.x, (bb.min.y + bb.max.y) / 2 + 0.03, (bb.min.z + bb.max.z) / 2);
    }
    this.flash.position.copy(this.muzzle); this.flash.position.x += 0.06;
    if (!V.melee && !V.thrown && this.weapon) this.weapon.add(this.flash);
  }

  // Rotate/translate the arms so the held weapon sits where VIEW[] says, barrel toward the crosshair.
  fit(A) {
    const name = this.name, V = VIEW[name] || VIEW.pistol, arms = this.arms, w = this.arms.weaponMeshObj;
    this.fitFor = name;
    if (!w) return;
    const saveR = [this.root.position.clone(), this.root.quaternion.clone()], saveH = [this.holder.position.clone(), this.holder.quaternion.clone()];
    this.root.position.fromArray(PIVOT); this.root.quaternion.identity();
    this.holder.position.set(0, 0, 0); this.holder.quaternion.identity();
    arms.root.position.set(A.p[0] - PIVOT[0], A.p[1] - PIVOT[1], A.p[2] - PIVOT[2]);
    arms.root.quaternion.identity(); arms.root.scale.setScalar(V.s);
    arms.fade = 1; arms.prevQ.fill(0);
    for (let i = 0; i < 3; i++) arms.update(1, { crouched: false, onGround: true, speed: 0, moveAngle: 0, pitch: A.pitch, dead: false });
    this.scene.updateMatrixWorld(true);
    const L = (v) => this.holder.worldToLocal(w.localToWorld(v.clone()));
    const axis = name === 'bat' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    if (!V.thrown) {
      const o = L(new THREE.Vector3()), tip = L(axis);
      const cur = tip.sub(o).normalize();
      const target = name === 'bat' ? new THREE.Vector3(-0.35, 0.85, -0.4).normalize()
        : new THREE.Vector3(-0.025, 0.012, -1).normalize(); // CS v_models point (almost) straight down the view axis
      arms.root.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(cur, target));
      this.scene.updateMatrixWorld(true);
    }
    const grip = L(new THREE.Vector3());
    const want = new THREE.Vector3(V.p[0] - PIVOT[0], V.p[1] - PIVOT[1], V.p[2] - PIVOT[2]);
    arms.root.position.add(want.sub(grip));
    this.root.position.copy(saveR[0]); this.root.quaternion.copy(saveR[1]);
    this.holder.position.copy(saveH[0]); this.holder.quaternion.copy(saveH[1]);
  }

  // tint the view model with the baked light at the player's position (gamma-space rgb)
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
  melee() { if (this.arms) this.arms.playAction('melee'); else this.swing = 1; }
  throwAnim() { if (this.arms) this.arms.playAction('throw'); else this.throwT = 1; }
  startReload(t) { this.reload = t; this.reloadMax = t; }
  landed(v) { this.land = Math.min(1, v / 10); }

  update(dt, { speed, onGround, mouseDX, mouseDY, crouched, scoped, sliding }) {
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
    const P0 = PIVOT;
    this.root.position.set(P0[0] + bx + this.swayX, P0[1] + by + breathe + this.swayY - r * 0.12 - dr * 0.3 - this.land * 0.05 + (sliding ? -0.03 : 0), P0[2] + this.kick * 0.06);
    if (this.arms && this.name) {
      const A = ARMS_POSE[WEAPONS[this.name]?.anim] || ARMS_POSE.default;
      if (this.fitFor !== this.name) this.fit(A);
      this.arms.update(dt, { crouched: false, onGround: true, speed: 0, moveAngle: 0, pitch: A.pitch, dead: false });
    }
    this.root.rotation.set(this.kick * 0.1 - r * 0.35 + dr * 0.8, this.swayX * 1.5 + r * 0.15, r * 0.75);
    // melee swing: big arc right->left
    if (V.melee) {
      const s = this.swing; const k = s > 0 ? Math.sin((1 - s) * Math.PI) : 0;
      this.holder.rotation.set(-k * 1.2, k * 1.4, -k * 0.6);
      this.holder.position.set(-k * 0.15, k * 0.08, -k * 0.1);
    } else if (V.thrown) {
      const s = this.throwT; const k = s > 0 ? Math.sin((1 - s) * Math.PI) : 0;
      this.holder.rotation.set(-k * 1.4, 0, 0); this.holder.position.set(0, k * 0.1, -k * 0.2);
    } else { this.holder.rotation.set(0, 0, 0); this.holder.position.set(0, 0, 0); }
    this.root.visible = !scoped;
  }

  setAspect(a) { this.camera.aspect = a; this.camera.updateProjectionMatrix(); }
}
