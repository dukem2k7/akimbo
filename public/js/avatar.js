// Third-person player: CS model with layered animation (legs = gait, torso = pitch-blended aim pose),
// leg twist toward the movement direction, death animations, and a held GTA-style weapon.
import * as THREE from 'three';
import { createPlayerMesh, samplePose, weaponMesh, weaponBounds } from './assets.js';
import { WEAPONS } from '../shared/constants.js';

const HL2THREE = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0)));
const SCALE = 0.025;

// natural ground speed (m/s) for each gait so the feet don't skate
const GAIT_SPEED = { run: 6.1, walk: 1.45, crouchrun: 1.9 };

// how each weapon sits in the right hand (tuned against the CS skeleton)
const GRIP = {
  default: { p: [3.2, 1.4, 0.6], r: [0, 0, 0] },
  ak47: { p: [2.6, 1.6, 0.8], r: [0, 0, 0] },
  m16: { p: [2.6, 1.6, 0.8], r: [0, 0, 0] },
  sniper: { p: [2.6, 1.6, 0.8], r: [0, 0, 0] },
  shotgun: { p: [2.8, 0.2, 0.4], r: [0, 0, 0] },
  bat: { p: [3.0, 0.8, 0.0], r: [0, 0, 0] },
};

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _v = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);

export class Avatar {
  constructor(def, opts = {}) {
    this.def = def;
    const { mesh, bones, materials } = createPlayerMesh(def, null, opts);
    this.mesh = mesh; this.bones = bones; this.materials = materials;
    this.root = new THREE.Group();
    this.model = new THREE.Group();
    this.model.quaternion.copy(HL2THREE);
    this.model.scale.setScalar(SCALE);
    this.model.add(mesh);
    this.root.add(this.model);
    const nb = def.nb;
    this.lowP = new Float32Array(nb * 3); this.lowQ = new Float32Array(nb * 4);
    this.upP = new Float32Array(nb * 3); this.upQ = new Float32Array(nb * 4);
    this.prevP = new Float32Array(nb * 3); this.prevQ = new Float32Array(nb * 4);
    this.outP = new Float32Array(nb * 3); this.outQ = new Float32Array(nb * 4);
    this.gait = 'idle1'; this.gaitT = 0; this.fade = 1;
    this.deathT = 0; this.legYaw = 0;
    this.kick = 0;
    this.hand = bones.findIndex(b => b.name === 'Bip01 R Hand');
    this.spine = bones.findIndex(b => b.name === 'Bip01 Spine');
    this.weaponName = null; this.weapon = null;
    this.muzzleLocal = new THREE.Vector3();
    this.flash = null;
    this.actP = new Float32Array(nb * 3); this.actQ = new Float32Array(nb * 4);
    this.refP = new Float32Array(nb * 3); this.refQ = new Float32Array(nb * 4);
    this.action = null; // { anim, t, rate, dur }
  }

  // Upper-body CS sequence layered over the aim pose: 'shoot' | 'reload' | 'melee' | 'throw'
  playAction(kind, duration = 0) {
    const set = WEAPONS[this.weaponName]?.anim || 'onehanded';
    const anim = kind === 'reload' ? 'ref_reload_' + set : kind === 'melee' ? 'ref_shoot_knife' : kind === 'throw' ? 'ref_shoot_grenade' : 'ref_shoot_' + set;
    const a = this.def.anims[anim];
    if (!a) return;
    const natural = a.frames / a.fps;
    const rate = duration > 0 ? natural / duration : 1;
    this.action = { anim, t: 0, rate, dur: natural, w: 0 };
  }

  setWeapon(name) {
    if (name === this.weaponName) return;
    if (this.weapon) this.weapon.parent.remove(this.weapon);
    this.weaponName = name; this.weapon = null;
    if (!name) return;
    const m = weaponMesh(name);
    const g = GRIP[name] || GRIP.default;
    const holder = new THREE.Group();
    holder.position.fromArray(g.p);
    holder.rotation.set(g.r[0], g.r[1], g.r[2]);
    holder.scale.setScalar(1 / SCALE);
    // weapon models: +X = barrel, +Y = up. Hand bone: +X = along fingers.
    m.rotation.set(Math.PI / 2, 0, 0);
    if (name === 'bat') m.rotation.set(Math.PI / 2, 0, 0.5);
    holder.add(m);
    this.bones[this.hand].add(holder);
    this.weapon = holder; this.weaponMeshObj = m;
    const bb = weaponBounds(name);
    this.muzzleLocal.set(bb.max.x, (bb.min.y + bb.max.y) * 0.5 + 0.03, (bb.min.z + bb.max.z) * 0.5);
  }

  muzzleWorld(out) {
    if (!this.weaponMeshObj) return out.copy(this.root.position).add(_v.set(0, 1.4, 0));
    this.root.updateMatrixWorld(true);
    return this.weaponMeshObj.localToWorld(out.copy(this.muzzleLocal));
  }

  fireKick() { this.kick = 1; }

  // st: { crouched, onGround, speed, moveAngle (velocity dir relative to facing, rad), pitch (rad, +up), dead, deathAnim }
  update(dt, st) {
    const def = this.def;
    let gait;
    if (st.dead) gait = st.deathAnim || 'death1';
    else if (!st.onGround) gait = 'jump';
    else if (st.crouched) gait = st.speed > 0.6 ? 'crouchrun' : 'crouch_idle';
    else gait = st.speed > 4.0 ? 'run' : st.speed > 0.6 ? 'walk' : 'idle1';

    if (gait !== this.gait) {
      this.prevP.set(this.outP); this.prevQ.set(this.outQ);
      this.fade = 0; this.gait = gait; this.gaitT = gait === 'jump' ? 0.25 : 0;
    }
    // leg direction: face movement, play backwards when retreating
    let back = false, target = 0;
    if (!st.dead && st.speed > 0.6) {
      let a = st.moveAngle;
      if (Math.abs(a) > Math.PI / 2 + 0.2) { back = true; a = a - Math.sign(a) * Math.PI; }
      target = Math.max(-1.2, Math.min(1.2, a));
    }
    this.legYaw += (target - this.legYaw) * Math.min(1, dt * 10);

    const ns = GAIT_SPEED[gait];
    const rate = ns ? Math.max(0.4, Math.min(2.2, st.speed / ns)) : 1;
    this.gaitT += dt * rate * (back ? -1 : 1);
    if (this.gaitT < 0) this.gaitT += 100;
    const loop = !(st.dead || gait === 'jump');
    samplePose(def, gait, this.gaitT, loop, this.lowP, this.lowQ);

    const nb = def.nb;
    if (!st.dead) {
      const anim = (st.crouched ? 'crouch_aim_' : 'ref_aim_') + (WEAPONS[this.weaponName]?.anim || 'onehanded');
      const deg = THREE.MathUtils.radToDeg(st.pitch);
      const blend = (90 - deg) / 22.5; // 0 = looking straight up
      samplePose(def, anim, 0, false, this.upP, this.upQ, blend);
      const act = this.action;
      if (act) {
        act.t += dt * act.rate;
        const left = act.dur - act.t;
        act.w = Math.min(1, act.t / 0.06, Math.max(0, left / 0.1));
        if (act.t >= act.dur) this.action = null;
        else {
          samplePose(def, anim, 0, false, this.refP, this.refQ, 4);      // level aim pose
          samplePose(def, act.anim, act.t, false, this.actP, this.actQ);
          const w = act.w;
          for (let i = 0; i < nb; i++) if (def.upper[i]) {
            // additive: (action * inverse(levelAim)) applied on top of the pitched aim pose
            _q.fromArray(this.actQ, i * 4); _q2.fromArray(this.refQ, i * 4).invert(); _q.multiply(_q2);
            _q2.fromArray(this.upQ, i * 4); _q3.copy(_q).multiply(_q2);
            _q2.slerp(_q3, w); _q2.toArray(this.upQ, i * 4);
            for (let c = 0; c < 3; c++) this.upP[i * 3 + c] += (this.actP[i * 3 + c] - this.refP[i * 3 + c]) * w;
          }
        }
      }
      for (let i = 0; i < nb; i++) if (def.upper[i]) {
        this.lowP[i * 3] = this.upP[i * 3]; this.lowP[i * 3 + 1] = this.upP[i * 3 + 1]; this.lowP[i * 3 + 2] = this.upP[i * 3 + 2];
        this.lowQ[i * 4] = this.upQ[i * 4]; this.lowQ[i * 4 + 1] = this.upQ[i * 4 + 1]; this.lowQ[i * 4 + 2] = this.upQ[i * 4 + 2]; this.lowQ[i * 4 + 3] = this.upQ[i * 4 + 3];
      }
    }

    // crossfade from previous pose
    this.fade = Math.min(1, this.fade + dt / 0.14);
    const k = this.fade;
    for (let i = 0; i < nb; i++) {
      for (let c = 0; c < 3; c++) this.outP[i * 3 + c] = this.prevP[i * 3 + c] + (this.lowP[i * 3 + c] - this.prevP[i * 3 + c]) * k;
      _q.fromArray(this.prevQ, i * 4); _q2.fromArray(this.lowQ, i * 4);
      if (k >= 1 || (this.prevQ[i * 4 + 3] === 0 && this.prevQ[i * 4] === 0)) _q.copy(_q2); else _q.slerp(_q2, k);
      _q.toArray(this.outQ, i * 4);
    }

    // apply to bones
    for (let i = 0; i < nb; i++) {
      this.bones[i].position.fromArray(this.outP, i * 3);
      this.bones[i].quaternion.fromArray(this.outQ, i * 4);
    }
    // leg twist: rotate root about model Z, counter-rotate spine so the torso keeps aiming
    if (!st.dead && Math.abs(this.legYaw) > 0.001) {
      const root = this.bones[0], pelvis = this.bones[1], spine = this.bones[this.spine];
      _q3.setFromAxisAngle(Z, this.legYaw);
      const q01 = _q.copy(root.quaternion).multiply(pelvis.quaternion);
      root.quaternion.premultiply(_q3);
      root.position.applyQuaternion(_q3);
      // spine' = inv(q01) * Rz(-yaw) * q01 * spine
      _q2.copy(q01).invert().multiply(_q3.invert()).multiply(q01);
      spine.quaternion.premultiply(_q2);
    }
    // firing kick on the spine
    if (this.kick > 0 && !st.dead) {
      this.kick = Math.max(0, this.kick - dt * 8);
      _q3.setFromAxisAngle(_v.set(0, 1, 0), -0.12 * this.kick);
      this.bones[this.spine].quaternion.multiply(_q3);
    }
    // model origin is the hull centre: stand 36u, crouch 18u above the feet
    const off = st.dead ? 0.9 : st.crouched ? 0.45 : 0.9;
    this.model.position.y += (off - this.model.position.y) * Math.min(1, dt * 14);
    if (this.weapon) this.weapon.visible = !st.dead;
  }

  setVisible(v) { this.root.visible = v; }
}
