// Keyboard/mouse input and the locally controlled player (movement runs in wasm, slot 0).
import * as THREE from 'three';

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set(); this.pressed = new Set();
    this.mdx = 0; this.mdy = 0; this.buttons = 0; this.clicked = 0; this.wheel = 0;
    this.locked = false; this.enabled = false;
    addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (e.code === 'Tab') e.preventDefault();
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
      if (['Space', 'ControlLeft', 'KeyW', 'KeyS', 'KeyA', 'KeyD'].includes(e.code) && this.locked) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.buttons = 0; });
    addEventListener('mousemove', (e) => { if (this.locked) { this.mdx += e.movementX; this.mdy += e.movementY; } });
    canvas.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      if (!this.locked) { this.lock(); return; }
      this.buttons |= 1 << e.button; this.clicked |= 1 << e.button;
    });
    addEventListener('mouseup', (e) => { this.buttons &= ~(1 << e.button); });
    addEventListener('wheel', (e) => { if (this.locked) this.wheel += Math.sign(e.deltaY); }, { passive: true });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (!this.locked) { this.buttons = 0; this.keys.clear(); }
      this.onLockChange?.(this.locked);
    });
  }
  lock() { try { const p = this.canvas.requestPointerLock({ unadjustedMovement: true }); p?.catch?.(() => this.canvas.requestPointerLock()); } catch { this.canvas.requestPointerLock(); } }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }
  down(code) { return this.keys.has(code); }
  hit(code) { return this.pressed.has(code); }
  endFrame() { this.pressed.clear(); this.mdx = this.mdy = 0; this.clicked = 0; this.wheel = 0; }
}

const STAND_EYE = 1.6, CROUCH_EYE = 0.75; // GoldSrc view offsets: 28u above a 36u hull centre; ducked 12u above 18u

export class LocalPlayer {
  constructor(phys, slot = 0) {
    this.phys = phys; this.slot = slot;
    this.ent = phys.ent(slot);
    this.yaw = 0; this.pitch = 0; this.eye = STAND_EYE;
    this.alive = true; this.frozen = true;
    this.stepDist = 0; this.shake = 0; this.landKick = 0;
    this.camera = new THREE.PerspectiveCamera(90, 1, 0.05, 400);
    this.camera.rotation.order = 'YXZ';
    this.deathT = 0;
  }

  spawn(p, yaw) {
    this.ent.s.fill(0); this.ent.in.fill(0);
    this.ent.s[0] = p[0]; this.ent.s[1] = p[1] + 0.02; this.ent.s[2] = p[2];
    this.ent.s[6] = 1; this.ent.s[9] = 1.8;
    this.yaw = yaw; this.pitch = 0; this.alive = true; this.deathT = 0; this.eye = STAND_EYE;
  }

  get pos() { return [this.ent.s[0], this.ent.s[1], this.ent.s[2]]; }
  get vel() { return [this.ent.s[3], this.ent.s[4], this.ent.s[5]]; }
  get onGround() { return this.ent.s[6] > 0.5; }
  get crouched() { return this.ent.s[7] > 0.5; }
  get sliding() { return false; }
  get speed() { return Math.hypot(this.ent.s[3], this.ent.s[5]); }
  eyePos() { return [this.ent.s[0], this.ent.s[1] + this.eye, this.ent.s[2]]; }
  viewDir(recoil = 0) {
    const p = this.pitch + recoil;
    return [-Math.sin(this.yaw) * Math.cos(p), Math.sin(p), -Math.cos(this.yaw) * Math.cos(p)];
  }

  look(dx, dy, sens, invert) {
    const k = 0.0022 * sens;
    this.yaw -= dx * k;
    this.pitch -= dy * k * (invert ? -1 : 1);
    this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch));
  }

  // returns events: { landed, impact, step }
  move(dt, input, enabled, speedScale = 1) {
    const ev = {};
    let fx = 0, fz = 0;
    if (enabled) {
      if (input.down('KeyW')) fz -= 1; if (input.down('KeyS')) fz += 1;
      if (input.down('KeyA')) fx -= 1; if (input.down('KeyD')) fx += 1;
    }
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    // forward = (-sin, -cos); right = (cos, -sin)
    const wx = fx * c + fz * s, wz = -fx * s + fz * c;
    const crouch = enabled && (input.down('ControlLeft') || input.down('KeyC') || input.down('ControlRight'));
    const jump = enabled && input.down('Space');
    const walk = enabled && input.down('ShiftLeft');
    this.ent.in[0] = wx; this.ent.in[1] = wz; this.ent.in[2] = jump ? 1 : 0; this.ent.in[3] = crouch ? 1 : 0;
    this.ent.in[4] = this.frozen ? 0 : speedScale * (walk ? 0.52 : 1);
    if (this.frozen) { this.ent.in[0] = this.ent.in[1] = this.ent.in[2] = 0; }
    this.phys.move(this.slot, dt);
    if (this.ent.s[11] > 0.5) { ev.landed = true; ev.impact = this.ent.s[13]; this.landKick = this.ent.s[13] > 8.75 ? Math.min(1, this.ent.s[13] / 16) : 0; }
    const target = this.crouched ? CROUCH_EYE : STAND_EYE;
    this.eye += (target - this.eye) * Math.min(1, dt * 16);
    if (this.onGround && !walk) {
      this.stepDist += this.speed * dt;
      if (this.stepDist > 2.3) { this.stepDist = 0; ev.step = true; }
    }
    return ev;
  }

  updateCamera(dt, recoil, shake, fov) {
    const e = this.eyePos();
    this.landKick = Math.max(0, this.landKick - dt * 4);
    const sh = shake > 0 ? shake : 0;
    // GoldSrc cl_bob: a small vertical view bob while running on the ground
    this.bobT = (this.bobT || 0) + dt * (this.onGround ? this.speed : 0) * 1.45;
    const bob = this.onGround ? Math.sin(this.bobT) * 0.018 * Math.min(1, this.speed / 6) : 0;
    this.camera.position.set(e[0] + (Math.random() - 0.5) * sh * 0.15, e[1] + bob - this.landKick * 0.12 + (Math.random() - 0.5) * sh * 0.15, e[2]);
    this.camera.rotation.set(this.pitch + recoil, this.yaw, this.sliding ? -0.05 : 0);
    if (this.camera.fov !== fov) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
  }

  deathCam(dt, killerPos) {
    this.deathT += dt;
    const e = this.pos;
    const h = Math.max(0.35, 1.6 - this.deathT * 2.5);
    this.camera.position.set(e[0], e[1] + h, e[2]);
    if (killerPos) {
      const dx = killerPos[0] - e[0], dz = killerPos[2] - e[2], dy = killerPos[1] + 1.2 - (e[1] + h);
      const ty = Math.atan2(-dx, -dz), tp = Math.atan2(dy, Math.hypot(dx, dz));
      let d = ty - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * Math.min(1, dt * 3); this.pitch += (tp - this.pitch) * Math.min(1, dt * 3);
    }
    this.camera.rotation.set(this.pitch, this.yaw, Math.min(0.5, this.deathT * 0.8));
  }
}
