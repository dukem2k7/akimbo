// Weapon handling shared by the human player and the bot: inventory, ammo, reloads, firing,
// hit detection (wasm raycasts vs. world + opponent hitboxes) and projectile simulation.
import { WEAPONS, hitboxes } from '../shared/constants.js';

const NOBULLET = 2;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

function spreadDir(d, s, r = Math.random) {
  if (s <= 0) return d;
  // random point in a cone
  const up = Math.abs(d[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
  let rx = [d[1] * up[2] - d[2] * up[1], d[2] * up[0] - d[0] * up[2], d[0] * up[1] - d[1] * up[0]]; rx = norm(rx);
  const ry = [d[1] * rx[2] - d[2] * rx[1], d[2] * rx[0] - d[0] * rx[2], d[0] * rx[1] - d[1] * rx[0]];
  const a = r() * Math.PI * 2, m = Math.sqrt(r()) * s;
  const ca = Math.cos(a) * m, sa = Math.sin(a) * m;
  return norm([d[0] + rx[0] * ca + ry[0] * sa, d[1] + rx[1] * ca + ry[1] * sa, d[2] + rx[2] * ca + ry[2] * sa]);
}

// trace one bullet: returns { end, dist, target, zone, normal }
export function traceBullet(phys, o, d, range, opponents) {
  let dw = phys.raycast(o, d, range, NOBULLET);
  const n = dw >= 0 ? [phys.hit[1], phys.hit[2], phys.hit[3]] : null;
  if (dw < 0) dw = range;
  let best = dw, target = null, zone = null;
  for (const op of opponents) {
    if (!op.alive) continue;
    for (const hb of hitboxes(op.pos, op.crouched)) {
      const t = phys.rayAABB(o, d, hb.mn, hb.mx, best);
      if (t >= 0 && t < best) { best = t; target = op.id; zone = hb.zone; }
    }
  }
  return { end: [o[0] + d[0] * best, o[1] + d[1] * best, o[2] + d[2] * best], dist: best, target, zone, normal: target ? null : n, world: !target && dw < range };
}

export class Shooter {
  // ctx: { phys, selfId, send(msg), opponents() -> [{id,pos,crouched,alive}], hooks: { onShot, onMelee, onThrow, onEmpty, onReload, onSwitch, onFlame } }
  constructor(ctx) { this.ctx = ctx; this.projCounter = 0; this.reset(); }

  reset() {
    this.slots = ['bat', 'pistol', null, null];
    this.ammo = { bat: { mag: 0, reserve: 0 }, pistol: { mag: WEAPONS.pistol.mag, reserve: WEAPONS.pistol.reserve } };
    this.current = 'pistol'; this.last = 'bat';
    this.cooldown = 0; this.reloading = 0; this.drawing = 0.25; this.recoil = 0; this.spreadBloom = 0;
    this.scoped = false; this.flameTick = 0; this.firing = false;
  }

  give(w) {
    const W = WEAPONS[w]; if (!W) return;
    const had = this.slots[W.slot] === w;
    this.slots[W.slot] = w;
    if (had) { // stack ammo
      const a = this.ammo[w];
      if (W.slot === 3) a.mag = Math.min(W.mag * 2, a.mag + W.mag); else a.reserve += W.mag;
    } else this.ammo[w] = { mag: W.mag, reserve: W.reserve || 0 };
    if (!had && (W.slot === 2 || (W.slot === 3 && this.current !== this.slots[2]))) this.switchTo(w);
  }

  has(w) { return this.slots.includes(w); }

  switchTo(w) {
    if (!w || w === this.current || !this.has(w)) return;
    this.last = this.current; this.current = w;
    this.reloading = 0; this.drawing = 0.35; this.scoped = false; this.cooldown = Math.max(this.cooldown, 0);
    this.ctx.hooks?.onSwitch?.(w);
  }
  switchSlot(i) { if (this.slots[i]) this.switchTo(this.slots[i]); }
  cycle(dir) {
    const owned = this.slots.filter(Boolean); let i = owned.indexOf(this.current);
    i = (i + dir + owned.length) % owned.length; this.switchTo(owned[i]);
  }
  quickSwitch() { if (this.has(this.last)) this.switchTo(this.last); }

  startReload() {
    const W = WEAPONS[this.current], a = this.ammo[this.current];
    if (!W.mag || W.slot === 3 || W.kind === 'flame' || this.reloading > 0 || a.mag >= W.mag || a.reserve <= 0) return false;
    this.reloading = W.reload; this.scoped = false;
    this.ctx.hooks?.onReload?.(this.current);
    return true;
  }

  // view: { eye:[x,y,z], dir:[x,y,z], speed, onGround, crouched, vel }
  update(dt, input, view) {
    this.cooldown -= dt; this.drawing -= dt;
    this.recoil = Math.max(0, this.recoil - dt * 1.6 * (this.recoil + 0.05));
    this.spreadBloom = Math.max(0, this.spreadBloom - dt * 2.5);
    const w = this.current, W = WEAPONS[w], a = this.ammo[w];
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0) { const take = Math.min(W.mag - a.mag, a.reserve); a.mag += take; a.reserve -= take; this.reloading = 0; }
    }
    if (input.reload) this.startReload();
    if (input.altPressed && W.scope) this.scoped = !this.scoped;
    this.firing = false;
    const want = W.auto ? input.fireHeld : input.firePressed;
    if (!want || this.drawing > 0 || this.reloading > 0 || this.cooldown > 0) return;
    if (W.mag && a.mag <= 0) {
      if (input.firePressed) this.ctx.hooks?.onEmpty?.(w);
      if (!this.startReload() && W.slot === 3) this.dropThrowable();
      return;
    }
    this.cooldown = 1 / W.rate;
    this.firing = true;
    this.fire(view);
  }

  dropThrowable() {
    this.slots[3] = null;
    if (this.current !== null && !this.has(this.current)) { this.current = null; this.switchTo(this.slots[2] || 'pistol'); }
  }

  fire(view) {
    const w = this.current, W = WEAPONS[w], a = this.ammo[w], ctx = this.ctx;
    const eye = view.eye, dir = view.dir;
    const opps = ctx.opponents();
    if (W.kind === 'hitscan') {
      a.mag--;
      const moving = Math.min(1, view.speed / 6) * (view.crouched ? 0.5 : 1);
      let s = (this.scoped && W.scopedSpread !== undefined ? W.scopedSpread : W.spread) + W.moveSpread * moving + (view.onGround ? 0 : 0.06) + this.spreadBloom * 0.04;
      if (view.crouched) s *= 0.75;
      if (W.pellets) s = W.spread + (view.onGround ? 0 : 0.02);
      const n = W.pellets || 1;
      const ends = [], perTarget = new Map();
      for (let i = 0; i < n; i++) {
        const d = spreadDir(dir, s);
        const r = traceBullet(ctx.phys, eye, d, W.range, opps);
        ends.push(r);
        if (r.target != null) {
          const t = perTarget.get(r.target) || { n: 0, zone: 'legs' };
          t.n++;
          if (r.zone === 'head' || (r.zone === 'body' && t.zone === 'legs')) t.zone = r.zone;
          perTarget.set(r.target, t);
        }
      }
      for (const [target, t] of perTarget) ctx.send({ t: 'hit', target, w, zone: t.zone, n: t.n });
      ctx.send({ t: 'fire', w, o: eye.map(v => +v.toFixed(2)), e: ends.map(r => r.end.map(v => +v.toFixed(2))), h: ends.map(r => (r.target != null ? 1 : r.world ? 0 : -1)) });
      this.recoil += W.recoil; this.spreadBloom = Math.min(1.5, this.spreadBloom + 0.35);
      if (W.scope) this.scoped = false;
      ctx.hooks?.onShot?.(w, ends);
      if (a.mag <= 0 && a.reserve > 0) setTimeout(() => this.current === w && this.startReload(), 250);
    } else if (W.kind === 'melee') {
      let hit = null;
      for (const off of [[0, 0], [0.12, 0], [-0.12, 0], [0, -0.15]]) {
        const d = norm([dir[0] + off[0] * dir[2], dir[1] + off[1], dir[2] - off[0] * dir[0]]);
        const r = traceBullet(ctx.phys, eye, d, W.range, opps);
        if (r.target != null) { hit = r; break; }
        if (!hit && r.world) hit = r;
      }
      if (hit && hit.target != null) ctx.send({ t: 'hit', target: hit.target, w, zone: hit.zone === 'head' ? 'head' : 'body', n: 1 });
      ctx.send({ t: 'fire', w, o: eye, e: [], h: [] });
      ctx.hooks?.onMelee?.(hit);
    } else if (W.kind === 'projectile' || W.kind === 'throw') {
      a.mag--;
      const pid = `${ctx.selfId}:${++this.projCounter}`;
      let o, v;
      if (W.kind === 'projectile') {
        o = [eye[0] + dir[0] * 0.6, eye[1] + dir[1] * 0.6 - 0.1, eye[2] + dir[2] * 0.6];
        v = dir.map(c => c * W.speed);
        this.recoil += W.recoil;
      } else {
        o = [eye[0] + dir[0] * 0.4, eye[1] - 0.05, eye[2] + dir[2] * 0.4];
        const sp = W.throwSpeed;
        v = [dir[0] * sp + (view.vel?.[0] || 0) * 0.4, dir[1] * sp + 2.6, dir[2] * sp + (view.vel?.[2] || 0) * 0.4];
      }
      ctx.projectiles.spawn({ pid, owner: ctx.selfId, w, o, v, local: true });
      ctx.send({ t: 'proj', pid, w, o, v });
      ctx.hooks?.onThrow?.(w);
      if (W.slot === 3 && a.mag <= 0) setTimeout(() => this.dropThrowable(), 300);
      else if (W.mag === 1 && a.reserve > 0) setTimeout(() => this.current === w && this.startReload(), 350);
    } else if (W.kind === 'place') {
      // drop the mine on the floor ~1.3m ahead
      const fwd = norm([dir[0], 0, dir[2]]);
      let pos = [eye[0] + fwd[0] * 1.3, eye[1], eye[2] + fwd[2] * 1.3];
      if (!ctx.phys.los(eye, pos)) pos = [eye[0], eye[1], eye[2]];
      const t = ctx.phys.raycast(pos, [0, -1, 0], 4, NOBULLET);
      if (t < 0) { this.cooldown = 0.2; return; }
      a.mag--;
      ctx.send({ t: 'mine', p: [pos[0], pos[1] - t + 0.02, pos[2]] });
      ctx.hooks?.onThrow?.(w);
      if (a.mag <= 0) setTimeout(() => this.dropThrowable(), 300);
    } else if (W.kind === 'flame') {
      a.mag--;
      for (const op of opps) {
        if (!op.alive) continue;
        const c = [op.pos[0], op.pos[1] + 1.0, op.pos[2]];
        const to = sub(c, eye); const dist = len(to);
        if (dist > W.range) continue;
        const nd = norm(to);
        const dot = nd[0] * dir[0] + nd[1] * dir[1] + nd[2] * dir[2];
        if (dot < Math.cos(W.cone + 0.35 / Math.max(1, dist))) continue;
        if (!ctx.phys.los(eye, c)) continue;
        ctx.send({ t: 'hit', target: op.id, w, zone: 'body', n: 1 });
      }
      if (Math.random() < 0.5) ctx.send({ t: 'fire', w, o: eye.map(v => +v.toFixed(2)), e: [eye.map((v, i) => +(v + dir[i] * 6).toFixed(2))], h: [] });
      ctx.hooks?.onFlame?.();
      if (a.mag <= 0) { this.slots[2] = null; this.switchTo('pistol'); }
    }
  }
}

// ------------------------------------------------------------------ projectiles
export class ProjectileSim {
  // hooks: { onBoom(pid, w, p), onBounce(p), visual(proj) }
  constructor(phys, hooks = {}) { this.phys = phys; this.hooks = hooks; this.list = new Map(); this.done = new Set(); }

  spawn({ pid, owner, w, o, v, local }) {
    if (this.done.has(pid)) return;
    this.list.set(pid, { pid, owner, w, p: [...o], v: [...v], t: 0, local, fuse: WEAPONS[w].fuse || 0 });
    this.hooks.onSpawn?.(this.list.get(pid));
  }
  remove(pid) { const p = this.list.get(pid); if (p) { this.hooks.onRemove?.(p); this.list.delete(pid); } this.done.add(pid); }
  clear() { for (const pid of [...this.list.keys()]) this.remove(pid); this.done.clear(); }

  update(dt, opponents) {
    for (const pr of [...this.list.values()]) {
      pr.t += dt;
      const W = WEAPONS[pr.w];
      const g = pr.w === 'rpg' ? 0.8 : 15;
      pr.v[1] -= g * dt;
      const step = [pr.v[0] * dt, pr.v[1] * dt, pr.v[2] * dt];
      const L = len(step);
      if (L < 1e-6) continue;
      const d = [step[0] / L, step[1] / L, step[2] / L];
      let t = this.phys.raycast(pr.p, d, L + 0.05, NOBULLET);
      const n = t >= 0 ? [this.phys.hit[1], this.phys.hit[2], this.phys.hit[3]] : null;
      let hitPlayer = false;
      if (pr.local && pr.w !== 'grenade') {
        for (const op of opponents) {
          if (!op.alive || (op.id === pr.owner && pr.t < 0.3)) continue;
          for (const hb of hitboxes(op.pos, op.crouched)) {
            const th = this.phys.rayAABB(pr.p, d, hb.mn, hb.mx, t >= 0 ? t : L);
            if (th >= 0) { t = th; hitPlayer = true; break; }
          }
          if (hitPlayer) break;
        }
      }
      const life = pr.w === 'rpg' ? 5 : 8;
      if (t >= 0) {
        const hp = [pr.p[0] + d[0] * Math.max(0, t - 0.08), pr.p[1] + d[1] * Math.max(0, t - 0.08), pr.p[2] + d[2] * Math.max(0, t - 0.08)];
        if (pr.w === 'grenade' && !hitPlayer) {
          // bounce
          pr.p = hp;
          const vn = pr.v[0] * n[0] + pr.v[1] * n[1] + pr.v[2] * n[2];
          pr.v = [pr.v[0] - 2 * vn * n[0], pr.v[1] - 2 * vn * n[1], pr.v[2] - 2 * vn * n[2]].map(c => c * 0.45);
          if (n[1] > 0.7) { pr.v[0] *= 0.7; pr.v[2] *= 0.7; if (Math.abs(pr.v[1]) < 1.2) pr.v[1] = 0; }
          if (Math.abs(vn) > 2) this.hooks.onBounce?.(pr);
        } else {
          pr.p = hp;
          if (pr.w === 'molotov' && n && n[1] < 0.5) {
            // splash down onto the floor below the impact point
            const down = this.phys.raycast(hp, [0, -1, 0], 30, NOBULLET);
            if (down >= 0) pr.p = [hp[0], hp[1] - down + 0.05, hp[2]];
          }
          this.detonate(pr);
          continue;
        }
      } else {
        pr.p = [pr.p[0] + step[0], pr.p[1] + step[1], pr.p[2] + step[2]];
      }
      if (pr.fuse && pr.t >= pr.fuse) { this.detonate(pr); continue; }
      if (pr.t > life || pr.p[1] < -20) { if (pr.local) this.detonate(pr); else this.remove(pr.pid); continue; }
      this.hooks.onMove?.(pr, dt);
    }
  }

  detonate(pr) {
    if (pr.local) this.hooks.onBoom?.(pr.pid, pr.w, pr.p.map(v => +v.toFixed(2)));
    // remote projectiles wait for the server's 'boom' (we just freeze them)
    if (pr.local) this.remove(pr.pid); else { pr.v = [0, 0, 0]; if (pr.t > 10) this.remove(pr.pid); }
  }
}
