// Authoritative 1v1 match logic. Runs on the Node server for online rooms and inside the
// browser for bot matches, so both modes behave identically.
import { RULES, WEAPONS, PICKUP_POOL, FALL, rng, weightedPick, zoneMult, SELF_SPLASH } from './constants.js';
import { resolvePickupSpots, resolveSpawn } from './map.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;

export class Match {
  // send(id, msg) delivers to one player; ids are small integers
  constructor({ physics, map, send, roundsToWin = RULES.roundsToWin, log = () => {} }) {
    this.phys = physics; this.map = map; this.send = send; this.log = log;
    this.roundsToWin = roundsToWin;
    this.players = new Map();
    this.phase = 'waiting';
    this.phaseEnd = 0;
    this.round = 0;
    this.pickups = [];
    this.mines = new Map();
    this.fires = new Map();
    this.nextId = 1;
    this.spots = resolvePickupSpots(physics, map);
    this.lastWinner = null;
  }

  broadcast(msg, except = null) { for (const id of this.players.keys()) if (id !== except) this.send(id, msg); }

  join(id, { name, skin }) {
    if (this.players.size >= 2) return false;
    this.players.set(id, {
      id, name: String(name || 'Player').slice(0, 16), skin, score: 0, hp: RULES.maxHp, alive: false,
      pos: [0, 0, 0], crouched: false, owned: new Set(['bat', 'pistol']), lastHit: {}, dmgDone: 0,
    });
    this.sendLobby();
    if (this.players.size === 2) this.startMatch();
    return true;
  }

  leave(id) {
    if (!this.players.delete(id)) return;
    this.broadcast({ t: 'left', id });
    this.phase = 'waiting';
    for (const p of this.players.values()) p.score = 0;
    this.sendLobby();
  }

  sendLobby() {
    this.broadcast({ t: 'lobby', players: [...this.players.values()].map(p => ({ id: p.id, name: p.name, skin: p.skin, score: p.score })), roundsToWin: this.roundsToWin, phase: this.phase });
  }

  startMatch() {
    this.round = 0;
    for (const p of this.players.values()) p.score = 0;
    this.startRound();
  }

  startRound() {
    this.round++;
    this.mines.clear(); this.fires.clear();
    const seed = (Math.random() * 2 ** 31) | 0;
    const r = rng(seed);
    const pair = this.map.spawns[(r() * this.map.spawns.length) | 0];
    const flip = r() < 0.5;
    const ids = [...this.players.keys()];
    const spawns = {};
    ids.forEach((id, i) => {
      const s = resolveSpawn(this.phys, pair[(i + (flip ? 1 : 0)) % 2]);
      const p = this.players.get(id);
      p.hp = RULES.maxHp; p.alive = true; p.pos = [s[0], s[1], s[2]];
      p.owned = new Set(['bat', 'pistol']); p.lastHit = {}; p.dmgDone = 0;
      spawns[id] = s;
    });
    // random weapon drops: shuffle spots, use ~10 of them
    const order = this.spots.map((s, i) => i).sort(() => r() - 0.5).slice(0, 10);
    this.pickups = order.map((si, k) => ({ id: k + 1, w: weightedPick(r, PICKUP_POOL), p: this.spots[si], taken: false }));
    this.phase = 'freeze';
    this.phaseEnd = now() + RULES.freezeTime;
    this.broadcast({
      t: 'round', n: this.round, seed, spawns, pickups: this.pickups.map(({ id, w, p }) => ({ id, w, p })),
      freeze: RULES.freezeTime, roundTime: RULES.roundTime,
      scores: this.scores(), roundsToWin: this.roundsToWin,
    });
  }

  scores() { const o = {}; for (const p of this.players.values()) o[p.id] = p.score; return o; }

  endRound(winnerId, reason) {
    if (this.phase !== 'live') return;
    const w = this.players.get(winnerId);
    if (w) w.score++;
    this.lastWinner = winnerId;
    const matchOver = w && w.score >= this.roundsToWin;
    this.phase = matchOver ? 'match' : 'end';
    this.phaseEnd = now() + (matchOver ? 9 : RULES.roundEndTime);
    const stats = {};
    for (const p of this.players.values()) stats[p.id] = { hp: p.hp, dmg: Math.round(p.dmgDone) };
    this.broadcast({ t: 'phase', phase: this.phase, winner: winnerId ?? null, reason, scores: this.scores(), stats });
  }

  tick() {
    const t = now();
    if (this.phase === 'freeze' && t >= this.phaseEnd) {
      this.phase = 'live'; this.phaseEnd = t + RULES.roundTime;
      this.broadcast({ t: 'phase', phase: 'live', time: RULES.roundTime });
    } else if (this.phase === 'live') {
      if (t >= this.phaseEnd) {
        // time out: most HP wins, tie = nobody scores
        const [a, b] = [...this.players.values()];
        const winner = !b ? a?.id : a.hp > b.hp ? a.id : b.hp > a.hp ? b.id : null;
        if (winner == null) { this.phase = 'live'; this.endDraw(); } else this.endRound(winner, 'time');
      }
      this.tickHazards(t);
    } else if ((this.phase === 'end' || this.phase === 'match') && t >= this.phaseEnd) {
      if (this.players.size < 2) { this.phase = 'waiting'; return; }
      if (this.phase === 'match') this.startMatch(); else this.startRound();
    }
  }

  endDraw() {
    this.phase = 'end'; this.phaseEnd = now() + RULES.roundEndTime;
    this.broadcast({ t: 'phase', phase: 'end', winner: null, reason: 'draw', scores: this.scores() });
  }

  tickHazards(t) {
    // armed mines trigger on enemies
    for (const [id, m] of this.mines) {
      if (t < m.armAt) continue;
      for (const p of this.players.values()) {
        if (!p.alive || p.id === m.owner) continue;
        const dx = p.pos[0] - m.p[0], dy = p.pos[1] - m.p[1], dz = p.pos[2] - m.p[2];
        if (dx * dx + dz * dz < WEAPONS.mine.trigger ** 2 && Math.abs(dy) < 1.5) {
          this.mines.delete(id);
          this.explode(m.owner, 'mine', m.p, id);
          break;
        }
      }
    }
    // burning molotov zones: damage 4x per second
    for (const [id, f] of this.fires) {
      if (t > f.until) { this.fires.delete(id); continue; }
      if (t < f.nextTick) continue;
      f.nextTick = t + 0.25;
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        const dx = p.pos[0] - f.p[0], dy = p.pos[1] - f.p[1], dz = p.pos[2] - f.p[2];
        if (dx * dx + dz * dz < f.r * f.r && dy > -1.2 && dy < 1.6) this.damage(f.owner, p.id, WEAPONS.molotov.dmg * (p.id === f.owner ? 0.6 : 1), 'molotov', 'body');
      }
    }
  }

  damage(fromId, toId, amount, w, zone) {
    const v = this.players.get(toId);
    if (!v || !v.alive || this.phase !== 'live') return;
    amount = Math.max(1, Math.round(amount));
    v.hp = Math.max(0, v.hp - amount);
    const a = this.players.get(fromId);
    if (a && fromId !== toId) a.dmgDone += amount;
    this.broadcast({ t: 'hp', id: toId, hp: v.hp, from: fromId, w, zone, dmg: amount });
    if (v.hp <= 0) {
      v.alive = false;
      this.broadcast({ t: 'kill', killer: fromId, victim: toId, w, zone });
      const other = [...this.players.keys()].find(id => id !== toId);
      this.endRound(other, 'kill');
    }
  }

  explode(owner, w, p, projId) {
    const W = WEAPONS[w];
    this.broadcast({ t: 'boom', owner, w, p, id: projId });
    if (w === 'molotov') {
      const id = this.nextId++;
      this.fires.set(id, { owner, p, r: W.radius, until: now() + W.burn, nextTick: 0 });
      return;
    }
    for (const pl of this.players.values()) {
      if (!pl.alive) continue;
      const c = [pl.pos[0], pl.pos[1] + 0.9, pl.pos[2]];
      const d = Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]);
      if (d > W.radius) continue;
      const lift = [p[0], p[1] + 0.15, p[2]];
      if (!this.phys.los(lift, c) && !this.phys.los(lift, [c[0], c[1] + 0.7, c[2]])) continue;
      let dmg = W.dmg * Math.pow(1 - d / W.radius, 0.7);
      if (pl.id === owner) dmg *= SELF_SPLASH;
      this.damage(owner, pl.id, dmg, w, 'body');
    }
  }

  onMessage(id, m) {
    const p = this.players.get(id);
    if (!p || !m || typeof m.t !== 'string') return;
    const live = this.phase === 'live';
    switch (m.t) {
      case 'state': {
        if (Array.isArray(m.p) && m.p.length === 3 && m.p.every(Number.isFinite)) { p.pos = m.p; p.crouched = !!m.cr; }
        m.id = id;
        this.broadcast(m, id);
        break;
      }
      case 'fire': case 'proj': case 'emote': {
        m.id = id; this.broadcast(m, id); break;
      }
      case 'hit': {
        if (!live || !p.alive) return;
        const W = WEAPONS[m.w];
        if (!W || !p.owned.has(m.w)) return;
        const tgt = this.players.get(m.target);
        if (!tgt || !tgt.alive || tgt === p) return;
        // rate limit (lenient for latency jitter)
        const t = now();
        const minGap = (1 / W.rate) * 0.55;
        if (p.lastHit[m.w] && t - p.lastHit[m.w] < minGap) return;
        p.lastHit[m.w] = t;
        const dist = Math.hypot(tgt.pos[0] - p.pos[0], tgt.pos[1] - p.pos[1], tgt.pos[2] - p.pos[2]);
        const range = (W.range || 10) + 6;
        if (dist > range) return;
        let dmg = W.dmg * zoneMult(m.zone);
        if (W.pellets) {
          const n = Math.max(1, Math.min(W.pellets, m.n | 0));
          dmg = W.dmg * n * (m.zone === 'head' ? 1.5 : 1) * Math.max(0.35, 1 - Math.max(0, dist - 6) / 30);
        } else if (m.w === 'uzi' || m.w === 'pistol') {
          dmg *= Math.max(0.6, 1 - Math.max(0, dist - 18) / 60);
        } else if (m.w === 'flamethrower') {
          dmg = W.dmg;
        }
        this.damage(id, tgt.id, dmg, m.w, m.zone);
        break;
      }
      case 'boom': {
        if (!live && this.phase !== 'end') return;
        const W = WEAPONS[m.w];
        if (!W || !['rpg', 'grenade', 'molotov'].includes(m.w) || !Array.isArray(m.p) || !p.owned.has(m.w)) return;
        if (!m.p.every(Number.isFinite)) return;
        this.explode(id, m.w, m.p, m.id);
        break;
      }
      case 'pickup': {
        if (!(live || this.phase === 'freeze') || !p.alive) return;
        const k = this.pickups.find(x => x.id === m.id && !x.taken);
        if (!k) return;
        const d = Math.hypot(k.p[0] - p.pos[0], k.p[2] - p.pos[2]);
        if (d > RULES.pickupRadius + 1.6 || Math.abs(k.p[1] - p.pos[1]) > 2.5) return;
        if (k.w === 'money' && p.hp >= RULES.maxHp) return;
        k.taken = true;
        if (k.w === 'money') {
          p.hp = Math.min(RULES.maxHp, p.hp + RULES.moneyHeal);
          this.broadcast({ t: 'hp', id, hp: p.hp, from: id, w: 'money', zone: 'heal', dmg: 0 });
        } else p.owned.add(k.w);
        this.broadcast({ t: 'picked', id: k.id, by: id, w: k.w });
        break;
      }
      case 'mine': {
        if (!live || !p.alive || !p.owned.has('mine') || !Array.isArray(m.p)) return;
        const mid = this.nextId++;
        this.mines.set(mid, { owner: id, p: m.p, armAt: now() + WEAPONS.mine.armTime });
        this.broadcast({ t: 'mine', id: mid, owner: id, p: m.p });
        break;
      }
      case 'fall': {
        const v = Math.min(40, +m.v || 0);
        if (live && p.alive && v > FALL.safe) this.damage(id, id, (v - FALL.safe) * FALL.dmgPerMs, 'fall', 'body');
        break;
      }
      case 'chat': {
        this.broadcast({ t: 'chat', id, msg: String(m.msg || '').slice(0, 120) });
        break;
      }
      case 'ping': this.send(id, { t: 'pong', ts: m.ts }); break;
    }
  }
}
