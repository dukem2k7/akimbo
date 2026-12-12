// The running match on the client: local player, remote opponent, pickups, projectiles, effects, HUD.
import * as THREE from 'three';
import { WEAPONS, RULES, FALL } from '../shared/constants.js';
import { loadPlayer, weaponMesh } from './assets.js';
import { Avatar } from './avatar.js';
import { LocalPlayer } from './player.js';
import { Shooter, ProjectileSim } from './weapons.js';
import { ViewModel } from './viewmodel.js';
import { Radar } from './hud.js';
import { lightModel, blobShadow } from './lighting.js';

const V3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const _lc = [0, 0, 0];
let settings = { fov: 90 };
function floorY(phys, p) { const t = phys.raycast([p[0], p[1] + 0.5, p[2]], [0, -1, 0], 30, 2); return t >= 0 ? p[1] + 0.5 - t : p[1]; }
let _glow = null;
function glowTexture() {
  if (_glow) return _glow;
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,255,255,0.9)'); r.addColorStop(0.35, 'rgba(255,255,255,0.3)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64); return (_glow = new THREE.CanvasTexture(c));
}
function lightPickup(group, world, p) {
  world.sampleLight([p[0], p[1] + 0.6, p[2]], _lc);
  group.traverse(o => { if (o.material?.color) o.material.color.setRGB(Math.pow(_lc[0] / 1.05, 2.2), Math.pow(_lc[1] / 1.05, 2.2), Math.pow(_lc[2] / 1.05, 2.2)); });
}
const DEATHS = ['death1', 'death2', 'back', 'forward'];

export class Game {
  constructor(app) {
    this.app = app;
    const { scene, phys, input, hud, audio, effects, world, map } = app;
    this.scene = scene; this.phys = phys; this.input = input; this.hud = hud; this.audio = audio; this.fx = effects; this.world = world;
    this.radar = new Radar(document.getElementById('radar'), map);
    this.money = 800; this.kills = {}; this.deaths = {}; this.myBody = null; this.enemySeenAt = -99;
    this.player = new LocalPlayer(phys, 0);
    this.vm = new ViewModel();
    this.remotes = new Map();
    this.pickups = new Map();
    this.mines = new Map();
    this.projMeshes = new Map();
    this.myBooms = new Set();
    this.myId = null; this.phase = 'waiting'; this.phaseEnd = 0; this.round = 0; this.roundsToWin = RULES.roundsToWin;
    this.scores = {}; this.names = {}; this.hp = 100; this.killer = null;
    this.sendT = 0; this.shake = 0; this.damageFlash = 0; this.time = 0;
    this.lastCountdown = -1;
    this.projectiles = new ProjectileSim(phys, {
      onBoom: (pid, w, p) => { this.myBooms.add(pid); this.boomFx(w, V3(p)); this.net.send({ t: 'boom', id: pid, w, p }); },
      onSpawn: (pr) => this.spawnProjMesh(pr),
      onRemove: (pr) => { const m = this.projMeshes.get(pr.pid); if (m) { this.scene.remove(m); this.projMeshes.delete(pr.pid); } },
      onBounce: (pr) => this.audio.bounce(V3(pr.p)),
      onMove: (pr) => {
        const m = this.projMeshes.get(pr.pid); if (!m) return;
        m.position.fromArray(pr.p);
        if (pr.w === 'rpg') { m.lookAt(pr.p[0] + pr.v[0], pr.p[1] + pr.v[1], pr.p[2] + pr.v[2]); this.fx.smokeTrail(m.position); }
        else { m.rotation.x += 0.3; m.rotation.z += 0.17; if (pr.w === 'molotov' && Math.random() < 0.6) this.fx.add.emit([pr.p[0], pr.p[1] + 0.15, pr.p[2]], [0, 0.5, 0], [1, 0.6, 0.2], 0.1, 0.15); }
      },
    });
    this.shooter = new Shooter({
      phys, selfId: 0, projectiles: this.projectiles,
      send: (m) => this.net?.send(m),
      opponents: () => [...this.remotes.values()].map(r => ({ id: r.id, pos: r.pos, crouched: r.cr, alive: r.alive })),
      hooks: {
        onShot: (w, ends) => this.localShotFx(w, ends),
        onMelee: (hit) => { this.vm.melee(); this.audio.swing(); if (hit && hit.target == null && hit.world) setTimeout(() => this.audio.thud(V3(hit.end)), 120); },
        onThrow: (w) => { this.vm.throwAnim(); this.audio.throwSnd(); },
        onEmpty: () => this.audio.click(),
        onReload: (w) => { this.vm.startReload(WEAPONS[w].reload); this.audio.reload(); },
        onSwitch: (w) => { this.vm.set(w); },
        onFlame: () => {
          const o = this.vmMuzzleWorld(); const d = V3(this.player.viewDir());
          this.fx.flame(o, d); if (Math.random() < 0.4) this.audio.flame();
        },
      },
    });
  }

  // ------------------------------------------------------------------ lifecycle
  attach(net, { local = false, hub = null, bot = null, name, skin }) {
    this.net = net; this.local = local; this.hub = hub; this.bot = bot; this.myName = name; this.mySkin = skin;
    this.vm.setSleeve(skin);
    loadPlayer(skin).then(def => this.vm.setArms(def));
    net.onMessage = (m) => this.onMessage(m);
    this.hud.show(local);
    this.hud.setNames(name, '');
    this.hud.setScore(0, 0, this.roundsToWin, 1);
    this.hud.setMoney(this.money, true);
    this.vm.set('pistol');
  }

  destroy() {
    this.bot?.destroy(); this.hub?.destroy(); this.net?.close?.();
    for (const r of this.remotes.values()) this.scene.remove(r.avatar?.root || new THREE.Object3D());
    this.clearRound();
    if (this.myBody) this.scene.remove(this.myBody.root);
    this.hud.show(false);
  }

  clearRound() {
    for (const p of this.pickups.values()) { this.scene.remove(p.mesh); this.scene.remove(p.blob); }
    this.pickups.clear();
    for (const m of this.mines.values()) this.scene.remove(m.mesh);
    this.mines.clear();
    this.projectiles.clear();
    this.fx.clearRound();
  }

  // ------------------------------------------------------------------ networking
  async ensureRemote(id, name, skin) {
    let r = this.remotes.get(id);
    if (!r) {
      r = { id, name, skin, buf: [], pos: [0, -50, 0], vel: [0, 0, 0], yaw: 0, pitch: 0, cr: 0, og: 1, w: 'pistol', alive: true, hp: 100, stepD: 0, avatar: null, deathAnim: 'death1' };
      this.remotes.set(id, r);
      const def = await loadPlayer(skin || 'leet');
      r.avatar = new Avatar(def);
      r.avatar.setWeapon(r.w);
      this.scene.add(r.avatar.root);
      r.blob = blobShadow(this.scene, 0.55);
    }
    r.name = name ?? r.name;
    return r;
  }

  onMessage(m) {
    switch (m.t) {
      case 'welcome': this.myId = m.id; this.shooter.ctx.selfId = m.id; this.roundsToWin = m.roundsToWin || this.roundsToWin; break;
      case 'lobby': {
        this.roundsToWin = m.roundsToWin;
        for (const p of m.players) { this.names[p.id] = p.name; this.scores[p.id] = p.score; if (p.id !== this.myId) this.ensureRemote(p.id, p.name, p.skin); }
        const other = m.players.find(p => p.id !== this.myId);
        this.hud.setNames(this.myName, other?.name);
        if (!other) { this.phase = 'waiting'; this.hud.centerPrint('waiting for an opponent to join…', 9999); } else this.hud.centerPrint('', 0.01);
        break;
      }
      case 'round': this.onRound(m); break;
      case 'phase': this.onPhase(m); break;
      case 'state': {
        const r = this.remotes.get(m.id); if (!r) return;
        r.buf.push({ t: performance.now(), p: m.p, v: m.v, yaw: m.yaw, pitch: m.pitch, cr: m.cr, og: m.og, w: m.w, rl: m.rl });
        if (r.buf.length > 30) r.buf.shift();
        break;
      }
      case 'fire': this.remoteFire(m); break;
      case 'proj': if (m.id !== this.myId) this.projectiles.spawn({ pid: m.pid, owner: m.id, w: m.w, o: m.o, v: m.v, local: false }); { const r = this.remotes.get(m.id); r?.avatar?.playAction(m.w === 'rpg' ? 'shoot' : 'throw'); this.audio.throwSnd(V3(m.o)); if (m.w === 'rpg') this.audio.shot('rpg', V3(m.o)); } break;
      case 'boom': {
        this.projectiles.remove(m.id);
        if (m.w === 'mine') { const mn = this.mines.get(m.id); if (mn) { this.scene.remove(mn.mesh); this.mines.delete(m.id); } }
        if (m.owner === this.myId && this.myBooms.has(m.id)) { this.myBooms.delete(m.id); break; }
        this.boomFx(m.w, V3(m.p));
        break;
      }
      case 'mine': this.addMine(m); this.remotes.get(m.owner)?.avatar?.playAction('throw'); break;
      case 'hp': this.onHp(m); break;
      case 'kill': this.onKill(m); break;
      case 'picked': {
        const k = this.pickups.get(m.id);
        if (k) { this.scene.remove(k.mesh); this.scene.remove(k.blob); this.pickups.delete(m.id); }
        if (m.by === this.myId) {
          this.audio.pickup();
          if (m.w === 'money') { const c = 100 * (2 + ((Math.random() * 8) | 0)); this.money += c; this.hud.setMoney(this.money); }
          else this.shooter.give(m.w);
        }
        break;
      }
      case 'left': {
        const r = this.remotes.get(m.id);
        if (r?.avatar) this.scene.remove(r.avatar.root);
        this.remotes.delete(m.id);
        this.hud.centerPrint(this.local ? 'opponent left' : 'opponent left — waiting for someone new. share the room code.', 9999);
        this.phase = 'waiting';
        break;
      }
      case 'chat': this.hud.help(`${this.names[m.id] || '?'}: ${m.msg}`, 4); break;
    }
  }

  onRound(m) {
    this.hud.show(true);
    this.clearRound();
    this.round = m.n; this.roundsToWin = m.roundsToWin; this.scores = m.scores;
    this.phase = 'freeze'; this.phaseEnd = performance.now() / 1000 + m.freeze; this.roundTime = m.roundTime;
    const s = m.spawns[this.myId];
    this.player.spawn(s, s[3]);
    this.player.frozen = true;
    this.hp = 100; this.killer = null; this.hud.setHP(100); this.hud.spectate('');
    this.shooter.reset(); this.vm.set(null); this.vm.set('pistol');
    for (const r of this.remotes.values()) {
      r.alive = true; r.hp = 100; r.buf = [];
      const rs = m.spawns[r.id];
      if (rs) { r.pos = [rs[0], rs[1], rs[2]]; r.yaw = rs[3]; r.buf.push({ t: performance.now(), p: r.pos, v: [0, 0, 0], yaw: rs[3], pitch: 0, cr: 0, og: 1, w: 'pistol' }); }
      if (r.avatar) { r.avatar.deathT = 0; r.avatar.gait = ''; }
    }
    for (const p of m.pickups) this.addPickup(p);
    const other = [...this.remotes.values()][0];
    this.hud.setNames(this.myName, other?.name);
    this.updateScoreHud();
    this.hud.title(`round ${m.n}`, m.freeze);
    if (m.n === 1) this.hud.help(`walk over weapons and cash to pick them up. first to ${this.roundsToWin} rounds wins the match.`, 7);
    if (this.myBody) { this.scene.remove(this.myBody.root); this.myBody.blob.visible = false; this.myBody = null; }
    this.lastCountdown = -1;
  }

  updateScoreHud() {
    const other = [...this.remotes.keys()][0];
    this.hud.setScore(this.scores[this.myId] || 0, this.scores[other] || 0, this.roundsToWin);
  }

  onPhase(m) {
    this.phase = m.phase;
    if (m.phase === 'live') {
      this.player.frozen = false;
      this.phaseEnd = performance.now() / 1000 + m.time;
      this.hud.centerPrint('go go go!', 1.4); this.audio.beep(true);
    } else if (m.phase === 'end' || m.phase === 'match') {
      if (m.scores) this.scores = m.scores;
      this.updateScoreHud();
      const won = m.winner === this.myId, draw = m.winner == null;
      const why = m.reason === 'time' ? 'time up — most health wins' : m.reason === 'draw' ? 'time up' : '';
      const cash = won ? 3250 : draw ? 0 : 1400;
      this.money += cash; this.hud.setMoney(this.money);
      const delay = this.player.alive ? 0 : 3200; // let "you died!" sink in first
      setTimeout(() => {
        if (m.phase === 'match') {
          const a = this.scores[this.myId] || 0, b = Object.entries(this.scores).find(([k]) => +k !== this.myId)?.[1] || 0;
          this.hud.center(won ? 'match passed!' : 'match failed!', `${a} - ${b}   ·   rematch in 9 seconds`, 7.5, won ? 'win' : 'lose');
        } else if (draw) this.hud.center('round draw', why, 3);
        else this.hud.center(won ? 'round passed!' : 'round failed!', won ? `$${cash}` : why, 3, won ? 'win' : 'lose');
      }, delay);
      this.phaseEnd = performance.now() / 1000 + (m.phase === 'match' ? 9 : RULES.roundEndTime);
    }
  }

  onHp(m) {
    if (m.id === this.myId) {
      const was = this.hp; this.hp = m.hp; this.hud.setHP(m.hp);
      if (m.zone === 'heal') return;
      if (m.hp < was) {
        this.audio.hurt(); this.damageFlash = Math.min(1, this.damageFlash + m.dmg / 40);
        if (m.w !== 'fall') this.tagT = 0.35; // CS "tagging": getting shot slows you down
        this.shake = Math.max(this.shake, Math.min(0.6, m.dmg / 60));
        const src = this.remotes.get(m.from);
        if (src && m.from !== this.myId) {
          const p = this.player.pos;
          const ang = Math.atan2(-(src.pos[0] - p[0]), -(src.pos[2] - p[2]));
          this.hud.damageFrom(this.player.yaw - ang);
        }
      }
    } else {
      const r = this.remotes.get(m.id);
      if (r) {
        r.hp = m.hp;
        if (m.from === this.myId && m.zone !== 'heal') { this.hud.hitmarker(m.zone === 'head'); this.audio.hitmarker(m.zone === 'head'); }
        if (m.zone !== 'heal' && ['pistol', 'uzi', 'ak47', 'm16', 'shotgun', 'sniper', 'bat'].includes(m.w)) {
          const c = V3(r.pos).add(new THREE.Vector3(0, m.zone === 'head' ? 1.6 : 1.1, 0));
          this.fx.impact(c, new THREE.Vector3(0, 0.5, 0), 'blood');
        }
      }
    }
  }

  onKill(m) {
    const head = m.zone === 'head';
    const kn = m.killer === this.myId ? this.myName : this.names[m.killer] || this.remotes.get(m.killer)?.name || '?';
    const vn = m.victim === this.myId ? this.myName : this.names[m.victim] || this.remotes.get(m.victim)?.name || '?';
    this.kills[m.killer] = (this.kills[m.killer] || 0) + (m.killer !== m.victim ? 1 : 0);
    this.deaths[m.victim] = (this.deaths[m.victim] || 0) + 1;
    if (m.victim === this.myId) {
      this.player.alive = false; this.killer = m.killer;
      this.hud.center('you died!', '', 4.5, 'lose');
      this.hud.spectate(m.killer === this.myId ? (m.w === 'fall' ? 'fell to your death' : 'you killed yourself') : `killed by ${kn} · ${WEAPONS[m.w]?.name || m.w}`);
      this.spawnMyBody(head ? 'head' : DEATHS[(Math.random() * DEATHS.length) | 0]);
    } else {
      const r = this.remotes.get(m.victim);
      if (r) { r.alive = false; r.deathAnim = head ? 'head' : DEATHS[(Math.random() * DEATHS.length) | 0]; r.deathAt = performance.now(); }
      if (m.killer === this.myId) { this.audio.hitmarker(true); this.money += 300; this.hud.setMoney(this.money); }
    }
  }

  async spawnMyBody(anim) {
    const def = await loadPlayer(this.mySkin);
    if (this.player.alive) return;
    const av = new Avatar(def);
    av.root.position.fromArray(this.player.pos); av.root.rotation.y = this.player.yaw;
    av.setWeapon(null);
    this.scene.add(av.root);
    this.myBody = { root: av.root, av, anim, blob: blobShadow(this.scene, 0.55) };
  }

  // ------------------------------------------------------------------ world objects
  addPickup(p) {
    const g = new THREE.Group();
    const m = weaponMesh(p.w);
    m.geometry.computeBoundingBox();
    const bb = m.geometry.boundingBox, c = bb.getCenter(new THREE.Vector3());
    m.position.copy(c).multiplyScalar(-1);
    const spin = new THREE.Group(); spin.add(m);
    const size = bb.getSize(new THREE.Vector3()); const k = 0.75 / Math.max(size.x, size.y, size.z);
    spin.scale.setScalar(Math.max(1.2, Math.min(3, k)));
    g.add(spin);
    // gta iii pickups: spinning model with a soft glow and a blob shadow
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: p.w === 'money' ? 0x9cff9c : 0xffd890, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55 }));
    glow.scale.setScalar(1.3); g.add(glow);
    const ring = glow;
    g.position.set(p.p[0], p.p[1] + 0.55, p.p[2]);
    const blob = blobShadow(this.scene, 0.4); blob.position.set(p.p[0], p.p[1] + 0.02, p.p[2]);
    this.scene.add(g);
    this.pickups.set(p.id, { ...p, mesh: g, spin, ring, blob, req: 0 });
    for (const m of spin.children) if (m.material) m.material = m.material.clone();
  }

  addMine(m) {
    const g = new THREE.Group();
    const mesh = weaponMesh('mine'); mesh.scale.setScalar(0.9); g.add(mesh);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 4), new THREE.MeshBasicMaterial({ color: 0xff2010 }));
    led.position.y = 0.07; g.add(led);
    g.position.fromArray(m.p);
    this.scene.add(g);
    this.mines.set(m.id, { ...m, mesh: g, led, born: performance.now() / 1000 });
    if (m.owner === this.myId) this.audio.beep();
  }

  spawnProjMesh(pr) {
    let m;
    if (pr.w === 'rpg') {
      m = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.5, 6), new THREE.MeshLambertMaterial({ color: 0x5a6048 }));
      body.rotation.x = Math.PI / 2; m.add(body);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.18, 6), new THREE.MeshLambertMaterial({ color: 0x3a3a30 }));
      tip.rotation.x = -Math.PI / 2; tip.position.z = -0.3; m.add(tip);
    } else { m = weaponMesh(pr.w); m.scale.setScalar(1.1); }
    m.position.fromArray(pr.p);
    this.scene.add(m);
    this.projMeshes.set(pr.pid, m);
  }

  boomFx(w, p) {
    if (w === 'molotov') {
      this.fx.fireZone(p, WEAPONS.molotov.radius, WEAPONS.molotov.burn);
      this.audio.glass(p); this.audio.explosion(p);
      for (let i = 0; i < 25; i++) this.fx.add.emit([p.x, p.y + 0.3, p.z], [(Math.random() - 0.5) * 6, Math.random() * 4, (Math.random() - 0.5) * 6], [1, 0.5, 0.1], 0.4, 0.5, { drag: 2, grow: 1 });
      return;
    }
    this.fx.explosion(p, WEAPONS[w]?.radius || 4.5);
    this.audio.explosion(p);
    const d = p.distanceTo(this.player.camera.position);
    this.shake = Math.max(this.shake, Math.max(0, 1 - d / 22) * 1.2);
  }

  // ------------------------------------------------------------------ shooting visuals
  vmMuzzleWorld() {
    const cam = this.player.camera;
    const off = new THREE.Vector3(0.14, -0.12, -0.55).applyQuaternion(cam.quaternion);
    return cam.position.clone().add(off);
  }

  localShotFx(w, ends) {
    const o = this.vmMuzzleWorld();
    this.vm.fire(w);
    this.audio.shot(w);
    const dir = V3(this.player.viewDir());
    this.fx.muzzle(o, dir, WEAPONS[w].pellets ? 1.5 : 1, false);
    ends.forEach((r) => {
      const e = V3(r.end);
      if (r.world && r.normal) this.fx.impact(e, V3(r.normal), this.surfaceKind(e, r.normal));
      if (r.target != null) this.bloodBehind(e, dir);
    });
  }

  // snow on top of things and on the ground, stone/metal on walls
  surfaceKind(p, n) { return (n[1] ?? n.y) > 0.7 ? 'snow' : 'world'; }

  bloodBehind(p, dir) {
    const d = [dir.x ?? dir[0], dir.y ?? dir[1], dir.z ?? dir[2]];
    const t = this.phys.raycast([p.x, p.y, p.z], d, 2.5, 2);
    if (t >= 0) this.fx.bloodDecal(V3([p.x + d[0] * t, p.y + d[1] * t, p.z + d[2] * t]), V3([this.phys.hit[1], this.phys.hit[2], this.phys.hit[3]]));
  }

  remoteFire(m) {
    const r = this.remotes.get(m.id);
    if (!r || !r.avatar) return;
    r.avatar.playAction(m.w === 'bat' ? 'melee' : 'shoot');
    r.heardAt = this.time;
    const o = new THREE.Vector3(); r.avatar.muzzleWorld(o);
    if (m.w === 'bat') { this.audio.swing(o); return; }
    if (m.w === 'flamethrower') {
      const e = V3(m.e[0]); const d = e.clone().sub(o).normalize();
      for (let i = 0; i < 4; i++) this.fx.flame(o, d);
      this.audio.flame(o); return;
    }
    this.audio.shot(m.w, o);
    const fwd = m.e[0] ? V3(m.e[0]).sub(o).normalize() : new THREE.Vector3();
    this.fx.muzzle(o, fwd, 1);
    m.e.forEach((e, i) => {
      const end = V3(e);
      if (i === 0 && Math.random() < 0.3) this.fx.tracer(o, end, [1, 0.8, 0.45]);
      if (m.h[i] === 0) {
        const n = this.phys.raycast([o.x, o.y, o.z], [fwd.x, fwd.y, fwd.z], o.distanceTo(end) + 0.5, 2) >= 0 ? V3([this.phys.hit[1], this.phys.hit[2], this.phys.hit[3]]) : fwd.clone().negate();
        this.fx.impact(end, n, this.surfaceKind(end, [n.x, n.y, n.z]));
      }
      if (m.h[i] === 1) this.bloodBehind(end, fwd);
      // near-miss whizz
      if (this.player.alive) {
        const cam = this.player.camera.position; const seg = end.clone().sub(o); const t = Math.max(0, Math.min(1, cam.clone().sub(o).dot(seg) / seg.lengthSq()));
        if (o.clone().addScaledVector(seg, t).distanceTo(cam) < 1.2 && i === 0) this.audio.noiseBurst?.(this.audio.master, { dur: 0.08, f: 3500, q: 4, gain: 0.2 });
      }
    });
  }

  // ------------------------------------------------------------------ frame update
  update(dt, cfg) {
    settings = cfg;
    this.time += dt;
    const now = performance.now() / 1000;
    const input = this.input;
    const playing = input.locked && this.player.alive;
    const canAct = playing && (this.phase === 'live' || this.phase === 'freeze');

    // ---- local player
    if (input.locked) this.player.look(input.mdx, input.mdy, settings.sens * (this.shooter.scoped ? 0.32 : 1), settings.invert);
    const W0 = WEAPONS[this.shooter.current] || WEAPONS.pistol;
    const spd = ((this.shooter.scoped && W0.scope ? 150 : W0.speed) || 250) / 250 * (this.tagT > 0 ? 0.65 : 1);
    this.tagT = Math.max(0, (this.tagT || 0) - dt);
    const ev = this.player.move(dt, input, canAct && this.player.alive, spd);
    if (ev.landed && ev.impact > 3) { this.audio.land(); this.vm.landed(ev.impact); }
    if (ev.landed && ev.impact > FALL.safe && this.player.alive && this.phase === 'live') this.net.send({ t: 'fall', v: +ev.impact.toFixed(2) });
    if (ev.step && this.phase !== 'waiting') this.audio.step(null, 0.12);

    if (canAct) {
      if (input.hit('Digit1')) this.shooter.switchSlot(0);
      if (input.hit('Digit2')) this.shooter.switchSlot(1);
      if (input.hit('Digit3')) this.shooter.switchSlot(2);
      if (input.hit('Digit4')) this.shooter.switchSlot(3);
      if (input.hit('KeyQ')) this.shooter.quickSwitch();
      if (input.wheel) this.shooter.cycle(input.wheel > 0 ? 1 : -1);
    }
    const fireOk = canAct && this.phase === 'live';
    this.shooter.update(dt, {
      firePressed: fireOk && !!(input.clicked & 1), fireHeld: fireOk && !!(input.buttons & 1),
      reload: canAct && input.hit('KeyR'), altPressed: canAct && !!(input.clicked & 4),
    }, { eye: this.player.eyePos(), dir: this.player.viewDir(this.shooter.recoil * 0.6), speed: this.player.speed, onGround: this.player.onGround, crouched: this.player.crouched, vel: this.player.vel });

    // ---- pickups
    const pp = this.player.pos;
    for (const k of this.pickups.values()) {
      k.spin.rotation.y += dt * 2.2;
      k.mesh.position.y = k.p[1] + 0.55 + Math.sin(this.time * 3 + k.id) * 0.06;
      k.ring.material.opacity = 0.35 + Math.sin(this.time * 4 + k.id) * 0.15;
      lightPickup(k.spin, this.world, k.p);
      if (this.player.alive && (this.phase === 'live' || this.phase === 'freeze') && now > k.req) {
        if (Math.hypot(k.p[0] - pp[0], k.p[2] - pp[2]) < RULES.pickupRadius && Math.abs(k.p[1] - pp[1]) < 1.6) {
          if (k.w === 'money' && this.hp >= 100) continue;
          k.req = now + 0.6; this.net.send({ t: 'pickup', id: k.id });
        }
      }
    }
    for (const mn of this.mines.values()) mn.led.visible = Math.sin((now - mn.born) * (now - mn.born > WEAPONS.mine.armTime ? 9 : 25)) > 0;

    // ---- remote players (interpolated ~100ms behind)
    const delay = this.local ? 60 : 110;
    const rt = performance.now() - delay;
    for (const r of this.remotes.values()) {
      const b = r.buf;
      if (b.length) {
        let i = b.length - 1;
        while (i > 0 && b[i - 1].t > rt) i--;
        const s1 = b[i], s0 = b[Math.max(0, i - 1)];
        let p, yaw, pitch;
        if (s1.t <= rt || s0 === s1) {
          const ex = Math.min(0.12, (rt - s1.t) / 1000);
          p = [s1.p[0] + (s1.v?.[0] || 0) * ex, s1.p[1] + (s1.og ? 0 : (s1.v?.[1] || 0) * ex), s1.p[2] + (s1.v?.[2] || 0) * ex]; yaw = s1.yaw; pitch = s1.pitch;
        } else {
          const k = Math.max(0, Math.min(1, (rt - s0.t) / Math.max(1, s1.t - s0.t)));
          p = [0, 1, 2].map(j => s0.p[j] + (s1.p[j] - s0.p[j]) * k);
          yaw = s0.yaw + Math.atan2(Math.sin(s1.yaw - s0.yaw), Math.cos(s1.yaw - s0.yaw)) * k;
          pitch = s0.pitch + (s1.pitch - s0.pitch) * k;
        }
        if (r.alive) {
          r.pos = p; r.yaw = yaw; r.pitch = pitch; r.cr = s1.cr; r.og = s1.og; r.vel = s1.v || [0, 0, 0]; r.w = s1.w;
          if (s1.rl && !r.rl && r.avatar) r.avatar.playAction('reload', WEAPONS[r.w]?.reload || 2);
          r.rl = s1.rl;
        }
      }
      if (!r.avatar) continue;
      const sp = Math.hypot(r.vel[0], r.vel[2]);
      const moveYaw = Math.atan2(-r.vel[0], -r.vel[2]);
      r.avatar.setWeapon(r.alive ? r.w : null);
      r.avatar.root.position.fromArray(r.pos);
      r.avatar.root.rotation.y = r.yaw;
      r.avatar.update(dt, { crouched: !!r.cr, onGround: !!r.og, speed: r.alive ? sp : 0, moveAngle: Math.atan2(Math.sin(moveYaw - r.yaw), Math.cos(moveYaw - r.yaw)), pitch: r.pitch, dead: !r.alive, deathAnim: r.deathAnim });
      lightModel(r.avatar, this.world);
      if (r.blob) { r.blob.position.set(r.pos[0], floorY(this.phys, r.pos) + 0.03, r.pos[2]); r.blob.material.opacity = r.og ? 0.5 : 0.3; }
      if (r.alive && r.og && sp > 2) { r.stepD += sp * dt; if (r.stepD > 2.3) { r.stepD = 0; this.audio.step(V3(r.pos), 0.35); } }
    }

    // ---- simulation of everything else
    const opps = [...this.remotes.values()].map(r => ({ id: r.id, pos: r.pos, crouched: r.cr, alive: r.alive }));
    opps.push({ id: this.myId, pos: this.player.pos, crouched: this.player.crouched, alive: this.player.alive });
    this.projectiles.update(dt, opps);
    this.bot?.update(dt);

    // ---- state to server
    this.sendT -= dt;
    if (this.sendT <= 0 && this.net && this.phase !== 'waiting') {
      this.sendT = 1 / RULES.stateRate;
      const s = this.player.ent.s;
      this.net.send({
        t: 'state', p: [s[0], s[1], s[2]].map(v => +v.toFixed(3)), v: [s[3], s[4], s[5]].map(v => +v.toFixed(2)),
        yaw: +this.player.yaw.toFixed(3), pitch: +this.player.pitch.toFixed(3), cr: this.player.crouched ? 1 : 0, og: this.player.onGround ? 1 : 0,
        w: this.shooter.current, rl: this.shooter.reloading > 0 ? 1 : 0,
      });
    }

    // ---- camera
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const scoped = this.shooter.scoped && this.player.alive;
    const vfov = scoped ? 18 : THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(settings.fov) / 2) * 0.75));
    if (this.player.alive) this.player.updateCamera(dt, this.shooter.recoil * 0.6, this.shake, vfov);
    else {
      // death cam ("you died!"): gta iii-style third-person camera pulls up and away from your body
      const b = this.myBody, p = this.player.pos;
      this.player.deathT += dt;
      const t = Math.min(1, this.player.deathT / 3.5), ease = 1 - Math.pow(1 - t, 3);
      const ang = this.player.yaw + Math.PI + this.player.deathT * 0.12;
      const dist = 2.2 + ease * 4.5, h = 1.4 + ease * 4.0;
      const cam = this.player.camera;
      let cx = p[0] + Math.sin(ang) * dist, cz = p[2] + Math.cos(ang) * dist, cy = p[1] + h;
      const o = [p[0], p[1] + 1, p[2]], d = [cx - o[0], cy - o[1], cz - o[2]], L = Math.hypot(...d);
      const hit = this.phys.raycast(o, d.map(v => v / L), L, 2);
      if (hit >= 0) { const k = Math.max(0.3, hit - 0.3) / L; cx = o[0] + d[0] * k; cy = o[1] + d[1] * k; cz = o[2] + d[2] * k; }
      cam.position.set(cx, cy, cz); cam.lookAt(p[0], p[1] + 0.4, p[2]);
      if (b) { b.av.update(dt, { dead: true, deathAnim: b.anim, crouched: false, onGround: true, speed: 0, moveAngle: 0, pitch: 0 }); lightModel(b.av, this.world); b.blob.position.set(p[0], floorY(this.phys, p) + 0.03, p[2]); }
      const fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(settings.fov) / 2) * 0.75));
      if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); }
    }
    this.audio.setListener(this.player.camera.position, this.player.yaw);

    // ---- viewmodel
    this.vm.set(this.player.alive ? this.shooter.current : null);
    this.vm.update(dt, { speed: this.player.speed, onGround: this.player.onGround, mouseDX: input.mdx, mouseDY: input.mdy, crouched: this.player.crouched, scoped, sliding: this.player.sliding });

    // GoldSrc lit the view model with the light at the player's feet
    this.world.sampleLight(this.player.eyePos(), _lc);
    this.vm.setLight(_lc);

    // ---- radar: enemy only shows while you can see them or just heard them shoot
    const blips = [];
    for (const k of this.pickups.values()) blips.push({ p: k.p, c: k.w === 'money' ? '#6dd86d' : '#f0d050', kind: 'pickup' });
    for (const r of this.remotes.values()) {
      if (!r.alive) continue;
      const e = this.player.eyePos();
      if (this.phys.los(e, [r.pos[0], r.pos[1] + 1.4, r.pos[2]])) r.seenAt = this.time;
      if (this.time - (r.seenAt ?? -99) < 2.5 || this.time - (r.heardAt ?? -99) < 2) blips.push({ p: r.pos, c: '#e04030', kind: 'enemy' });
    }
    this.radar.draw(this.player.pos, this.player.yaw, blips);

    // ---- HUD
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2);
    this.hud.setWeapon(this.shooter);
    const W = WEAPONS[this.shooter.current] || {};
    const gap = 4 + (W.spread || 0) * 160 + Math.min(1, this.player.speed / 7) * (W.moveSpread || 0) * 160 + this.shooter.spreadBloom * 6 + (this.player.onGround ? 0 : 10);
    this.hud.crosshair(gap, scoped || W.kind === 'melee' ? scoped : false);
    if (this.phase === 'freeze') {
      const left = this.phaseEnd - now;
      this.hud.setTimer(this.roundTime || RULES.roundTime);
      const c = Math.ceil(left);
      if (c !== this.lastCountdown && c > 0 && c <= 3) { this.lastCountdown = c; this.audio.beep(false); this.hud.centerPrint(String(c), 1.05); }
    } else if (this.phase === 'live') this.hud.setTimer(this.phaseEnd - now);
    this.hud.update(dt);
    if (input.down('Tab')) {
      const rows = [{ name: this.myName, skin: this.mySkin, score: this.scores[this.myId] || 0, kills: this.kills[this.myId], deaths: this.deaths[this.myId], ping: this.local ? 0 : this.net?.ping, me: true }];
      for (const r of this.remotes.values()) rows.push({ name: r.name, skin: r.skin, score: this.scores[r.id] || 0, kills: this.kills[r.id], deaths: this.deaths[r.id], ping: this.local ? 0 : '-' });
      this.hud.scoreboard(true, rows);
    } else this.hud.scoreboard(false);

    return { scoped, damage: this.damageFlash, lowHp: this.player.alive && this.hp <= 30 ? 0.6 + Math.sin(this.time * 6) * 0.2 : 0, dead: this.player.alive ? 0 : Math.min(1, this.player.deathT) };
  }
}
