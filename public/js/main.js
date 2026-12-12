// Boot: renderer, world, menus, and the main loop.
import * as THREE from 'three';
import { Physics } from '../shared/physics.js';
import { buildMap, loadMapPhysics } from '../shared/map.js';
import { SKINS, RULES } from '../shared/constants.js';
import { loadWeapons, loadPlayer } from './assets.js';
import { buildWorld, createSnowfall, Coronas, LIGHT } from './world.js';
import { Post } from './post.js';
import { Effects } from './effects.js';
import { Audio } from './audio.js';
import { HUD } from './hud.js';
import { Input } from './player.js';
import { Game } from './game.js';
import { LocalHub, WSClient, defaultServerUrl } from './net.js';
import { BotClient } from './bot.js';
import { Avatar } from './avatar.js';
import { lightModel } from './lighting.js';
import { buildCars } from './cars.js';

const $ = (id) => document.getElementById(id);
const show = (id, v = true) => $(id).classList.toggle('hidden', !v);

// ------------------------------------------------------------------ settings
const DEFAULTS = { sens: 1.2, fov: 90, res: 600, vol: 0.7, trails: true, bits16: true, invert: false, server: '', name: '', skin: 'arctic', diff: 'normal', rounds: 5 };
const settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('akimbo.settings') || '{}') };
const save = () => localStorage.setItem('akimbo.settings', JSON.stringify(settings));

// ------------------------------------------------------------------ renderer + scene
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = false; // no dynamic shadows in 1999 — light is baked, players get blob shadows
const scene = new THREE.Scene();
const FOG = 0xb9c0cb;
scene.background = new THREE.Color(FOG);
scene.fog = new THREE.Fog(FOG, 6, 88); // linear fog to the draw distance, like RenderWare
// these lights only touch models (players, pickups, cars); the world is prelit and unlit
const hemi = new THREE.HemisphereLight(0xe8eef6, 0x8d949f, 2.4);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1dc, 1.1);
sun.position.set(LIGHT.sunDir[0] * 50, LIGHT.sunDir[1] * 50, LIGHT.sunDir[2] * 50);
scene.add(sun);

const post = new Post(renderer);
const input = new Input(canvas);
const hud = new HUD();
const audio = new Audio();
let effects, phys, map, snow, world, coronas, game = null;
const menuCam = new THREE.PerspectiveCamera(60, 1, 0.1, 400);
let menuAvatar = null;

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  post.lines = settings.res; post.trails = settings.trails ? 0.32 : 0; post.bits16 = settings.bits16;
  post.setSize(w, h);
  for (const c of [menuCam, game?.player.camera].filter(Boolean)) { c.aspect = w / h; c.updateProjectionMatrix(); }
  game?.vm.setAspect(w / h);
}
addEventListener('resize', resize);

// ------------------------------------------------------------------ boot
async function boot() {
  const bar = $('load-bar'), txt = $('load-text');
  let done = 0; const total = 17;
  const step = (t) => { done++; bar.style.width = `${Math.min(100, (done / total) * 100)}%`; if (t) txt.textContent = t; };
  txt.textContent = 'compiling physics (wasm)…';
  phys = await Physics.load('wasm/physics.wasm'); step('building snow city…');
  map = buildMap();
  loadMapPhysics(phys, map); step();
  world = await buildWorld(scene, map, phys, (t) => (txt.textContent = t)); step('loading weapons…');
  snow = createSnowfall(scene, world.textures.snowflakes);
  coronas = new Coronas(scene, map.lights);
  buildCars(scene, map, world);
  effects = new Effects(scene);
  await loadWeapons(() => step()); step('loading models…');
  await loadPlayer(settings.skin); step();
  resize();
  buildMenu();
  show('loading', false); show('menu', true);
  // invite links: ?room=CODE
  const room = new URLSearchParams(location.search).get('room');
  if (room) { $('in-code').value = room; openPanel('p-join'); }
  requestAnimationFrame(loop);
  setMenuAvatar(settings.skin);
}

async function setMenuAvatar(skin) {
  const def = await loadPlayer(skin);
  if (menuAvatar) scene.remove(menuAvatar.root);
  menuAvatar = new Avatar(def);
  menuAvatar.setWeapon(skin === 'vip' ? 'pistol' : ['terror', 'leet', 'guerilla', 'arctic'].includes(skin) ? 'ak47' : 'm16');
  menuAvatar.root.position.set(-1.6, 0.03, -0.2);
  scene.add(menuAvatar.root);
}

// counter-strike class-select names, with our own short write-ups
const SKIN_INFO = {
  terror: ['phoenix connexion', 'street-hardened crew from the east. cheap kit, no hesitation.'],
  leet: ['elite crew', 'well-funded and well-drilled. sunglasses stay on in a blizzard.'],
  arctic: ['arctic avengers', 'cold-weather specialists. their camo was made for this map.'],
  guerilla: ['guerilla warfare', 'jungle fighters a long way from home, and not happy about the snow.'],
  urban: ['seal team 6', 'navy assault team in urban grey. fast entries, short fights.'],
  gsg9: ['gsg-9', 'german border unit. methodical, patient, hard to rattle.'],
  sas: ['sas', 'british special forces in black gas masks. quiet until they are not.'],
  gign: ['gign', 'french intervention group. heavy armour, steady hands.'],
  vip: ['vip', 'a suit with a pistol and something to prove.'],
};

function openPanel(id) {
  document.querySelectorAll('#menu .panel').forEach(p => p.classList.toggle('hidden', p.id !== id));
  document.querySelectorAll('#hl-menu button').forEach(b => b.classList.toggle('on', b.dataset.panel === id));
  if (id === 'p-join') setTimeout(() => $('in-code').focus(), 0);
  if (menuAvatar) menuAvatar.root.visible = id === 'p-model' || !id;
}

function buildMenu() {
  const desc = $('hl-desc');
  document.querySelectorAll('.hl-menu button').forEach(b => {
    b.addEventListener('mouseenter', () => { const d = b.closest('.screen').querySelector('.hl-desc'); if (d && b.dataset.desc) d.textContent = b.dataset.desc; });
  });
  document.querySelectorAll('#hl-menu button').forEach(b => {
    b.onclick = () => {
      const id = b.dataset.panel;
      if (id === 'settings' || id === 'help') { show(id); return; }
      openPanel(b.classList.contains('on') ? null : id);
    };
  });
  document.querySelectorAll('[data-close]').forEach(b => (b.onclick = () => openPanel(null)));

  // model select
  $('in-name').value = settings.name;
  const sk = $('skins');
  const pick = (s) => {
    settings.skin = s; save();
    sk.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === s));
    $('skin-name').textContent = SKIN_INFO[s][0]; $('skin-desc').textContent = SKIN_INFO[s][1];
    setMenuAvatar(s);
  };
  SKINS.forEach((s, i) => {
    const b = document.createElement('button'); b.className = 'vg-btn'; b.dataset.key = String(i + 1); b.dataset.v = s;
    b.innerHTML = `<b>${i + 1}</b> ${SKIN_INFO[s][0]}`;
    b.onclick = () => pick(s);
    sk.appendChild(b);
  });
  pick(settings.skin);

  // bot difficulty buttons start the match directly (cs vgui style)
  document.querySelectorAll('#p-bot [data-diff]').forEach(b => {
    b.classList.toggle('on', b.dataset.diff === settings.diff);
    b.onclick = () => { settings.diff = b.dataset.diff; save(); startBot(); };
  });
  const seg = (id, key) => {
    const el = $(id);
    el.querySelectorAll('button').forEach(b => {
      b.classList.toggle('on', String(settings[key]) === b.dataset.v);
      b.onclick = () => { settings[key] = +b.dataset.v; save(); document.querySelectorAll('.vg-seg button').forEach(x => x.classList.toggle('on', x.dataset.v === b.dataset.v)); };
    });
  };
  seg('seg-rounds', 'rounds'); seg('seg-rounds-bot', 'rounds');
  $('in-name').oninput = () => { settings.name = $('in-name').value.trim(); save(); };
  $('btn-create').onclick = () => startOnline('create');
  $('btn-join').onclick = () => startOnline('join');
  $('in-code').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') startOnline('join'); };
  $('in-name').onkeydown = (e) => e.stopPropagation();
  $('btn-settings2').onclick = () => show('settings');
  $('btn-help-done').onclick = () => show('help', false);
  $('btn-resume').onclick = () => input.lock();
  $('btn-quit').onclick = () => leaveMatch();
  $('btn-leave-lobby').onclick = () => leaveMatch();
  $('btn-copy').onclick = () => {
    const sv = new URLSearchParams(location.search).get('server');
    const url = `${location.origin}${location.pathname}?room=${game?.roomCode || ''}${sv ? '&server=' + encodeURIComponent(sv) : ''}`;
    navigator.clipboard?.writeText(url); $('btn-copy').innerHTML = '<b>1</b> copied!'; setTimeout(() => ($('btn-copy').innerHTML = '<b>1</b> copy invite link'), 1500);
  };
  input.onLockChange = (locked) => {
    if (!game) return;
    show('pause', !locked);
    if (game.local && game.hub) setPaused(!locked);
  };
  const bind = (id, key, fmt = (v) => v) => {
    const el = $(id), out = el.parentElement.querySelector('output');
    if (el.type === 'checkbox') { el.checked = !!settings[key]; el.onchange = () => { settings[key] = el.checked; save(); applySettings(); }; return; }
    el.value = settings[key]; if (out) out.textContent = fmt(settings[key]);
    el.oninput = () => { settings[key] = el.type === 'range' ? +el.value : el.value.trim(); if (out) out.textContent = fmt(settings[key]); save(); applySettings(); };
    el.onkeydown = (e) => e.stopPropagation();
  };
  bind('set-sens', 'sens', v => (+v).toFixed(2)); bind('set-fov', 'fov'); bind('set-vol', 'vol', v => Math.round(v * 100));
  bind('set-trails', 'trails'); bind('set-bits', 'bits16'); bind('set-invert', 'invert'); bind('set-server', 'server');
  const res = $('set-res'); res.value = String(settings.res); res.onchange = () => { settings.res = +res.value; save(); applySettings(); };
  $('btn-settings-done').onclick = () => show('settings', false);

  // number keys drive whichever vgui panel is open; esc closes it
  addEventListener('keydown', (e) => {
    if (input.locked) return;
    const overlay = ['settings', 'help'].find(id => !$(id).classList.contains('hidden'));
    if (e.key === 'Escape') { if (overlay) show(overlay, false); else openPanel(null); return; }
    if (!/^[0-9]$/.test(e.key)) return;
    const scope = overlay ? $(overlay) : !$('lobby').classList.contains('hidden') ? $('lobby') : document.querySelector('#menu .panel:not(.hidden)');
    if (!scope) {
      if ($('menu').classList.contains('hidden')) return;
      const items = document.querySelectorAll('#hl-menu button'); items[+e.key - 1]?.click(); return;
    }
    const btn = scope.querySelector(`.vg-btn[data-key="${e.key}"]`) || (e.key === '0' && scope.querySelector('.vg-row .vg-btn:last-child'));
    btn?.click();
  });
}

function openSettings() { show('settings'); }

function applySettings() {
  audio.setVolume(settings.vol);
  if (settings.server) localStorage.setItem('akimbo.server', settings.server); else localStorage.removeItem('akimbo.server');
  resize();
}

let pausedAt = 0;
function setPaused(p) {
  const hub = game?.hub; if (!hub) return;
  if (p && !hub.paused) { hub.paused = true; pausedAt = performance.now(); clearInterval(hub.timer); }
  else if (!p && hub.paused) {
    hub.paused = false;
    const dt = (performance.now() - pausedAt) / 1000;
    hub.match.phaseEnd += dt;
    for (const m of hub.match.mines.values()) m.armAt += dt;
    for (const f of hub.match.fires.values()) { f.until += dt; }
    hub.timer = setInterval(() => hub.match.tick(), 50);
  }
}

function playerInfo() { return { name: settings.name || 'player', skin: settings.skin }; }

function newGame() {
  audio.init(); audio.setVolume(settings.vol);
  if (menuAvatar) { scene.remove(menuAvatar.root); menuAvatar = null; }
  game = new Game({ scene, phys, input, hud, audio, effects, world, map });
  input.enabled = true;
  resize();
  return game;
}

async function startBot() {
  $('menu-err').textContent = '';
  openPanel(null); show('menu', false);
  const g = newGame();
  const hub = new LocalHub({ physics: phys, map, roundsToWin: settings.rounds });
  const me = playerInfo();
  const net = hub.connect(1, me);
  g.attach(net, { local: true, hub, name: me.name, skin: me.skin });
  const bot = new BotClient({ phys, hub, difficulty: settings.diff, id: 2 });
  g.bot = bot;
  loadPlayer(bot.skin);
  input.lock();
}

async function startOnline(mode) {
  $('menu-err').textContent = '';
  const code = $('in-code').value.trim().toUpperCase();
  if (mode === 'join' && code.length < 4) { $('menu-err').textContent = 'Enter the room code your friend sent you.'; return; }
  const me = playerInfo();
  const url = settings.server || defaultServerUrl();
  let net;
  try {
    net = new WSClient(url, { mode, code, name: me.name, skin: me.skin, rounds: settings.rounds });
    await net.ready;
  } catch (e) { $('menu-err').textContent = e.message; return; }
  const g = newGame();
  g.attach(net, { local: false, name: me.name, skin: me.skin });
  const handler = net.onMessage;
  net.onMessage = (m) => {
    if (m.t === 'welcome') {
      g.roomCode = m.code; $('room-code').textContent = m.code; $('pause-code').textContent = `room ${m.code}`;
      openPanel(null); show('menu', false);
      if (mode === 'create') show('lobby', true);
    }
    if (m.t === 'error') { leaveMatch(); $('menu-err').textContent = m.msg; return; }
    if (m.t === 'lobby') {
      const other = m.players.find(p => p.id !== net.id);
      $('lobby-status').textContent = other ? `${other.name} joined!` : 'waiting for opponent…';
    }
    if (m.t === 'round') { show('lobby', false); if (!input.locked) game.hud.centerPrint('click to play', 4); }
    handler(m);
  };
  net.onClose = () => { if (game === g) { leaveMatch(); $('menu-err').textContent = 'Disconnected from server.'; } };
}

function leaveMatch() {
  if (!game) return;
  setPaused(false);
  game.destroy(); game = null;
  input.enabled = false; input.unlock();
  ['pause', 'lobby', 'settings'].forEach(s => show(s, false));
  show('menu', true);
  setMenuAvatar(settings.skin);
  openPanel(null);
}

// ------------------------------------------------------------------ loop
let last = performance.now();
function loop(t) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (t - last) / 1000); last = t;
  let cam = menuCam, fx = { scoped: false, damage: 0, lowHp: 0, dead: 0 };
  if (game) {
    if (!(game.local && game.hub?.paused)) fx = game.update(dt, settings);
    cam = game.player.camera;
  } else {
    // slow orbit for the menu backdrop
    menuCam.position.set(-3.0, 1.45, 4.6);
    menuCam.lookAt(-4.6, 1.15, 0.2);
    if (menuAvatar) menuAvatar.root.rotation.y = Math.PI - 0.2 + Math.sin(t * 0.0004) * 0.45;
    menuAvatar?.update(dt, { crouched: false, onGround: true, speed: 0, moveAngle: 0, pitch: 0.05, dead: false });
  }
  input.endFrame();
  if (effects) effects.update(dt);
  const pxScale = post.h / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2));
  effects?.setScale(pxScale);
  snow?.update(t / 1000, cam, pxScale);
  coronas?.update(dt, cam, phys);
  if (menuAvatar && world) lightModel(menuAvatar, world);
  const u = post.mat.uniforms;
  u.uScope.value = fx.scoped ? 1 : 0; u.uDamage.value = fx.damage; u.uLowHp.value = fx.lowHp; u.uDead.value = fx.dead;
  const passes = [[scene, cam]];
  if (game && game.player.alive) passes.push([game.vm.scene, game.vm.camera, true]);
  post.render(passes);
}

boot().catch(e => { console.error(e); $('load-text').textContent = 'Failed to load: ' + e.message; });
window.__akimbo = { get game() { return game; }, settings, startBot, phys: () => phys, scene, renderer, post, get world() { return world; }, get menuAvatar() { return menuAvatar; } };
