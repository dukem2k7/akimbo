// Bot opponent. It is a "virtual client": it talks to the same Match through the same messages a
// human client sends, simulates its own movement in wasm (slot 1) and shoots with the shared Shooter.
import { WEAPONS, RULES, SKINS } from '../shared/constants.js';
import { Shooter, ProjectileSim } from './weapons.js';

const DIFF = {
  easy:   { react: 0.65, turn: 3.2, err: 0.10, head: 0.05, strafe: 0.35, burst: 0.35, nade: 0.002 },
  normal: { react: 0.40, turn: 6.0, err: 0.055, head: 0.15, strafe: 0.6, burst: 0.55, nade: 0.004 },
  hard:   { react: 0.25, turn: 10, err: 0.03, head: 0.3, strafe: 0.8, burst: 0.75, nade: 0.006 },
  insane: { react: 0.14, turn: 16, err: 0.016, head: 0.5, strafe: 1.0, burst: 0.9, nade: 0.008 },
};
const NAMES = ['Frosty', 'Slush', 'Blizzard Bob', 'Icepick', 'Sleet', 'Permafrost', 'Snowblind', 'Hailstorm', 'Cold Turkey'];
const PRIORITY = { rpg: 9, ak47: 8, m16: 8, shotgun: 7, sniper: 6, uzi: 6, flamethrower: 5, grenade: 3, molotov: 3, mine: 1, money: 0 };

const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

export class BotClient {
  constructor({ phys, hub, difficulty = 'normal', id = 2 }) {
    this.phys = phys; this.id = id; this.diff = DIFF[difficulty] || DIFF.normal;
    this.name = 'BOT ' + NAMES[(Math.random() * NAMES.length) | 0];
    this.skin = SKINS[(Math.random() * SKINS.length) | 0];
    this.ent = phys.ent(1); this.slot = 1;
    this.yaw = 0; this.pitch = 0;
    this.alive = false; this.phase = 'waiting'; this.hp = 100;
    this.enemy = null; // { id, pos, crouched, alive, seenAt, lastPos }
    this.pickups = [];
    this.path = []; this.pathAt = 0; this.goal = null;
    this.stuck = 0; this.strafeDir = 1; this.strafeT = 0; this.jumpT = 0;
    this.reactT = 0; this.seen = false; this.err = [0, 0];
    this.sendT = 0; this.crouch = false; this.t = 0;
    this.projectiles = new ProjectileSim(phys, {
      onBoom: (pid, w, p) => this.net.send({ t: 'boom', id: pid, w, p }),
    });
    this.shooter = new Shooter({
      phys, selfId: id, projectiles: this.projectiles,
      send: (m) => this.net.send(m),
      opponents: () => (this.enemy ? [{ id: this.enemy.id, pos: this.enemy.pos, crouched: this.enemy.crouched, alive: this.enemy.alive }] : []),
    });
    this.net = hub.connect(id, { name: this.name, skin: this.skin });
    this.net.onMessage = (m) => this.onMessage(m);
  }

  onMessage(m) {
    switch (m.t) {
      case 'round': {
        const s = m.spawns[this.id];
        this.ent.s.fill(0); this.ent.in.fill(0);
        this.ent.s[0] = s[0]; this.ent.s[1] = s[1] + 0.02; this.ent.s[2] = s[2]; this.ent.s[6] = 1;
        this.yaw = s[3]; this.pitch = 0; this.alive = true; this.hp = 100;
        this.pickups = m.pickups.map(p => ({ ...p, taken: false }));
        this.shooter.reset(); this.projectiles.clear();
        this.phase = 'freeze'; this.path = []; this.goal = null; this.seen = false;
        const other = Object.keys(m.spawns).map(Number).find(i => i !== this.id);
        if (other != null) {
          const o = m.spawns[other];
          this.enemy = { id: other, pos: [o[0], o[1], o[2]], crouched: false, alive: true, seenAt: -99, lastPos: [o[0], o[1], o[2]], vel: [0, 0, 0] };
        }
        break;
      }
      case 'phase': this.phase = m.phase; break;
      case 'state': if (this.enemy && m.id === this.enemy.id) { this.enemy.pos = m.p; this.enemy.crouched = !!m.cr; this.enemy.vel = m.v || [0, 0, 0]; } break;
      case 'fire': if (this.enemy && m.id === this.enemy.id && m.w !== 'bat') { this.enemy.lastPos = [...this.enemy.pos]; this.enemy.heardAt = this.t; } break;
      case 'picked': {
        const k = this.pickups.find(p => p.id === m.id); if (k) k.taken = true;
        if (m.by === this.id && m.w !== 'money') this.shooter.give(m.w);
        break;
      }
      case 'hp': if (m.id === this.id) { this.hp = m.hp; if (m.from !== this.id && this.enemy) { this.enemy.lastPos = [...this.enemy.pos]; this.enemy.heardAt = this.t; } } break;
      case 'kill': if (m.victim === this.id) this.alive = false; if (this.enemy && m.victim === this.enemy.id) this.enemy.alive = false; break;
      case 'boom': this.projectiles.remove(m.id); break;
    }
  }

  eye() { return [this.ent.s[0], this.ent.s[1] + (this.ent.s[7] > 0.5 ? 0.75 : 1.6), this.ent.s[2]]; }

  canSee() {
    if (!this.enemy || !this.enemy.alive) return false;
    const e = this.eye(), p = this.enemy.pos, h = this.enemy.crouched ? 1.0 : 1.55;
    return this.phys.los(e, [p[0], p[1] + h, p[2]]) || this.phys.los(e, [p[0], p[1] + 0.9, p[2]]);
  }

  bestPickup() {
    const me = [this.ent.s[0], this.ent.s[2]];
    let best = null, bs = -1e9;
    const cur = this.shooter.slots[2];
    for (const k of this.pickups) {
      if (k.taken) continue;
      if (k.w === 'money' && this.hp > 70) continue;
      if (WEAPONS[k.w]?.slot === 2 && cur && PRIORITY[cur] >= PRIORITY[k.w]) continue;
      if (WEAPONS[k.w]?.slot === 3 && this.shooter.slots[3]) continue;
      if (this.phys.navBlocked(k.p[0], k.p[2]) || k.p[1] > 1.2) continue;
      const d = Math.hypot(k.p[0] - me[0], k.p[2] - me[1]);
      const score = (k.w === 'money' ? (100 - this.hp) / 8 : PRIORITY[k.w]) * 6 - d;
      if (score > bs) { bs = score; best = k; }
    }
    return best;
  }

  pickWeapon(dist) {
    const sh = this.shooter, s = sh.slots;
    const has = (w) => s.includes(w) && (WEAPONS[w].kind === 'melee' || sh.ammo[w].mag + sh.ammo[w].reserve > 0);
    let want = 'pistol';
    const prim = s[2];
    if (prim && has(prim)) {
      if (prim === 'shotgun' || prim === 'flamethrower') want = dist < 16 ? prim : 'pistol';
      else if (prim === 'rpg') want = dist > 4 ? prim : 'pistol';
      else want = prim;
    }
    if (dist < 2.4 && (want === 'pistol' || !has(want))) want = 'bat';
    if (!has(want)) want = has('pistol') ? 'pistol' : 'bat';
    if (sh.current !== want) sh.switchTo(want);
  }

  update(dt) {
    this.t += dt;
    const sim = this.phase === 'live' || this.phase === 'freeze' || this.phase === 'end';
    if (!sim) return;
    this.projectiles.update(dt, this.enemy ? [{ ...this.enemy }, { id: this.id, pos: [this.ent.s[0], this.ent.s[1], this.ent.s[2]], crouched: this.ent.s[7] > 0.5, alive: this.alive }] : []);
    const D = this.diff;
    const me = [this.ent.s[0], this.ent.s[1], this.ent.s[2]];
    let wish = [0, 0], jump = false, crouch = false, fire = false;
    const live = this.phase === 'live' && this.alive;

    if (live && this.enemy) {
      const sees = this.canSee();
      const E = this.enemy;
      const dx = E.pos[0] - me[0], dz = E.pos[2] - me[2];
      const dist = Math.hypot(dx, dz, E.pos[1] - me[1]);
      if (sees) {
        if (!this.seen) { this.reactT = D.react * (0.7 + Math.random() * 0.6); this.err = [(Math.random() - 0.5) * D.err * 6, (Math.random() - 0.5) * D.err * 4]; }
        this.seen = true; E.seenAt = this.t; E.lastPos = [...E.pos];
      } else this.seen = false;

      this.pickWeapon(dist);
      const W = WEAPONS[this.shooter.current];

      // ---- aiming
      const aimHead = Math.random() < D.head * dt * 3 ? true : this.aimHead;
      this.aimHead = aimHead;
      let tgt = sees || this.t - E.seenAt < 1.5 ? E.pos : null;
      if (tgt) {
        const lead = W.kind === 'projectile' ? dist / W.speed : W.kind === 'throw' ? 0.5 : 0.05;
        const v = E.vel || [0, 0, 0];
        const ay = tgt[1] + (E.crouched ? (aimHead ? 0.98 : 0.7) : (aimHead ? 1.62 : 1.15)) + (W.kind === 'projectile' ? -0.9 : 0);
        const ax = tgt[0] + v[0] * lead, az = tgt[2] + v[2] * lead;
        const e = this.eye();
        const tx = ax - e[0], tz = az - e[2], ty = ay - e[1];
        let tyaw = Math.atan2(-tx, -tz), tpitch = Math.atan2(ty, Math.hypot(tx, tz));
        if (W.kind === 'throw') tpitch += 0.12 + dist * 0.012;
        // aim error shrinks while tracking
        this.err[0] *= Math.max(0, 1 - dt * 1.6); this.err[1] *= Math.max(0, 1 - dt * 1.6);
        this.err[0] += (Math.random() - 0.5) * D.err * dt * 6; this.err[1] += (Math.random() - 0.5) * D.err * dt * 4;
        tyaw += this.err[0]; tpitch += this.err[1];
        const turn = D.turn * dt;
        const dy = angDiff(tyaw, this.yaw);
        this.yaw += Math.max(-turn, Math.min(turn, dy * Math.min(1, dt * 14)));
        this.pitch += Math.max(-turn, Math.min(turn, (tpitch - this.pitch) * Math.min(1, dt * 14)));
        this.reactT -= dt;
        const off = Math.abs(angDiff(tyaw, this.yaw)) + Math.abs(tpitch - this.pitch);
        const tol = W.kind === 'melee' ? 0.5 : W.scope ? 0.02 : W.pellets ? 0.12 : 0.06 + 0.4 / Math.max(2, dist);
        if (sees && this.reactT <= 0 && off < tol * 1.6) {
          const inRange = W.kind === 'melee' ? dist < W.range + 0.3 : W.kind === 'flame' ? dist < W.range : W.kind === 'throw' ? dist > 6 && dist < 28 : true;
          if (inRange && (W.auto ? Math.random() < D.burst + 0.3 : true)) fire = true;
          if (W.scope) this.shooter.scoped = dist > 12;
        }
        // grenade into last known spot when hidden
        if (!sees && this.shooter.slots[3] && this.t - E.seenAt < 3 && Math.random() < D.nade) { this.shooter.switchTo(this.shooter.slots[3]); }
      }

      // ---- movement
      let goalPos = null;
      const pk = this.bestPickup();
      const pref = W.kind === 'melee' || W.pellets || W.kind === 'flame' ? 3 : W.scope ? 22 : W.kind === 'projectile' ? 14 : 10;
      if (pk && (!sees || Math.hypot(pk.p[0] - me[0], pk.p[2] - me[2]) < 9)) goalPos = pk.p;
      else if (!sees) goalPos = E.lastPos;
      else if (dist > pref + 4) goalPos = E.pos;

      if (goalPos) {
        if (!this.goal || Math.hypot(goalPos[0] - this.goal[0], goalPos[2] - this.goal[2]) > 2 || this.t - this.pathAt > 1.5) {
          this.goal = goalPos; this.pathAt = this.t;
          this.path = this.phys.path(me[0], me[2], goalPos[0], goalPos[2]);
        }
        // skip waypoints we can see past
        while (this.path.length > 1 && this.phys.los([me[0], me[1] + 0.5, me[2]], [this.path[1][0], me[1] + 0.5, this.path[1][1]]) && Math.hypot(this.path[0][0] - me[0], this.path[0][1] - me[2]) < 4) this.path.shift();
        if (this.path.length && Math.hypot(this.path[0][0] - me[0], this.path[0][1] - me[2]) < 0.7) this.path.shift();
        if (this.path.length) { const wp = this.path[0]; wish = [wp[0] - me[0], wp[1] - me[2]]; }
        else wish = [goalPos[0] - me[0], goalPos[2] - me[2]];
        if (!sees) { // look where we're going
          const ty = Math.atan2(-wish[0], -wish[1]);
          this.yaw += angDiff(ty, this.yaw) * Math.min(1, dt * 6); this.pitch *= 1 - Math.min(1, dt * 4);
        }
      }
      // combat strafing
      if (sees) {
        this.strafeT -= dt;
        if (this.strafeT <= 0) { this.strafeDir = Math.random() < 0.5 ? -1 : 1; this.strafeT = 0.25 + Math.random() * 0.7; if (Math.random() < 0.15 * D.strafe) this.jumpT = 0.1; }
        const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
        const k = D.strafe;
        wish = [wish[0] * 0.5 + rx * this.strafeDir * k * 2, wish[1] * 0.5 + rz * this.strafeDir * k * 2];
        if (dist < pref - 3 && W.kind !== 'melee') { wish[0] -= dx / dist; wish[1] -= dz / dist; }
        if (W.scope && Math.random() < 0.01) this.crouch = !this.crouch;
        crouch = this.crouch && W.scope;
      } else this.crouch = false;
      // unstick
      const sp = Math.hypot(this.ent.s[3], this.ent.s[5]);
      if (Math.hypot(wish[0], wish[1]) > 0.1 && sp < 1.0) this.stuck += dt; else this.stuck = Math.max(0, this.stuck - dt);
      if (this.stuck > 0.4) { jump = true; if (this.stuck > 1.2) { this.path = []; this.pathAt = -9; this.stuck = 0; wish = [-wish[1], wish[0]]; } }
      if (this.jumpT > 0) { this.jumpT -= dt; jump = true; }
      // grab nearby pickups
      for (const k of this.pickups) {
        if (k.taken || k.req > this.t) continue;
        if (Math.hypot(k.p[0] - me[0], k.p[2] - me[2]) < RULES.pickupRadius && Math.abs(k.p[1] - me[1]) < 1.5) { k.req = this.t + 0.5; this.net.send({ t: 'pickup', id: k.id }); }
      }
    }

    const L = Math.hypot(wish[0], wish[1]);
    this.ent.in[0] = L > 0.01 ? wish[0] / L : 0; this.ent.in[1] = L > 0.01 ? wish[1] / L : 0;
    // re-press jump each time (GoldSrc needs a fresh +jump)
    this.jumpToggle = jump ? !this.jumpToggle : false;
    const Wc = WEAPONS[this.shooter.current] || WEAPONS.pistol;
    this.ent.in[2] = this.jumpToggle ? 1 : 0; this.ent.in[3] = crouch ? 1 : 0;
    this.ent.in[4] = this.phase === 'freeze' || !this.alive ? 0 : ((this.shooter.scoped ? 150 : Wc.speed) || 250) / 250;
    if (this.phase === 'freeze' || !this.alive) { this.ent.in[0] = this.ent.in[1] = this.ent.in[2] = 0; }
    this.phys.move(this.slot, dt);
    if (this.ent.s[11] > 0.5 && this.ent.s[13] > 14.5 && live) this.net.send({ t: 'fall', v: this.ent.s[13] });

    if (live) {
      const cp = Math.cos(this.pitch);
      const dir = [-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp];
      this.shooter.update(dt, { fireHeld: fire, firePressed: fire, reload: false }, {
        eye: this.eye(), dir, speed: Math.hypot(this.ent.s[3], this.ent.s[5]), onGround: this.ent.s[6] > 0.5, crouched: this.ent.s[7] > 0.5, vel: [this.ent.s[3], this.ent.s[4], this.ent.s[5]],
      });
      const a = this.shooter.ammo[this.shooter.current];
      if (a && WEAPONS[this.shooter.current].mag && a.mag === 0 && !this.seen) this.shooter.startReload();
    }

    this.sendT -= dt;
    if (this.sendT <= 0) {
      this.sendT = 1 / RULES.stateRate;
      this.net.send({
        t: 'state', p: [this.ent.s[0], this.ent.s[1], this.ent.s[2]].map(v => +v.toFixed(3)), v: [this.ent.s[3], this.ent.s[4], this.ent.s[5]].map(v => +v.toFixed(2)),
        yaw: +this.yaw.toFixed(3), pitch: +this.pitch.toFixed(3), cr: this.ent.s[7] > 0.5 ? 1 : 0, og: this.ent.s[6] > 0.5 ? 1 : 0, w: this.shooter.current,
        rl: this.shooter.reloading > 0 ? 1 : 0,
      });
    }
  }

  destroy() { this.net.close(); }
}
