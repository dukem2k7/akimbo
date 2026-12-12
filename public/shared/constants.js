// Shared game constants — imported by the browser client AND the Node server.

export const GAME_NAME = 'AKIMBO';
export const PROTOCOL_VERSION = 3;

export const RULES = {
  maxHp: 100,
  roundsToWin: 5,
  roundTime: 75,        // seconds
  freezeTime: 3,        // countdown before each round
  roundEndTime: 4,
  pickupRadius: 1.3,
  moneyHeal: 25,
  stateRate: 30,        // client state packets per second
};

// slot: 0 melee, 1 pistol, 2 primary, 3 throwable
// kind: melee | hitscan | projectile | throw | flame | place
// anim: CS player animation set used by the third-person model
export const WEAPONS = {
  bat:          { name: 'Baseball Bat',  slot: 0, speed: 250, kind: 'melee',     dmg: 55,  rate: 1.7,  range: 2.1, anim: 'knife',     icon: 'bat' },
  pistol:       { name: 'Colt 45',       slot: 1, speed: 250, kind: 'hitscan',   dmg: 34,  rate: 4.5,  mag: 9,   reserve: 36, reload: 1.3, spread: 0.008, moveSpread: 0.03, recoil: 0.035, range: 120, auto: false, anim: 'onehanded', icon: 'pistol' },
  uzi:          { name: 'Uzi',           slot: 2, speed: 250, kind: 'hitscan',   dmg: 17,  rate: 14,   mag: 30,  reserve: 90, reload: 1.6, spread: 0.035, moveSpread: 0.03, recoil: 0.012, range: 60,  auto: true,  anim: 'mp5',       icon: 'uzi' },
  ak47:         { name: 'AK-47',         slot: 2, speed: 221, kind: 'hitscan',   dmg: 31,  rate: 9.5,  mag: 30,  reserve: 60, reload: 2.2, spread: 0.010, moveSpread: 0.07, recoil: 0.022, range: 150, auto: true,  anim: 'ak47',      icon: 'ak47' },
  m16:          { name: 'M16',           slot: 2, speed: 230, kind: 'hitscan',   dmg: 26,  rate: 11,   mag: 30,  reserve: 60, reload: 2.0, spread: 0.007, moveSpread: 0.05, recoil: 0.016, range: 150, auto: true,  anim: 'carbine',   icon: 'm16' },
  shotgun:      { name: 'Shotgun',       slot: 2, speed: 220, kind: 'hitscan',   dmg: 13,  rate: 1.15, mag: 6,   reserve: 18, reload: 2.4, spread: 0.075, moveSpread: 0.01, recoil: 0.07,  range: 40,  auto: false, pellets: 9, anim: 'shotgun', icon: 'shotgun' },
  sniper:       { name: 'Sniper Rifle',  slot: 2, speed: 210, kind: 'hitscan',   dmg: 92,  rate: 0.85, mag: 5,   reserve: 10, reload: 2.6, spread: 0.09,  scopedSpread: 0.0, moveSpread: 0.12, recoil: 0.09, range: 300, auto: false, scope: true, anim: 'rifle', icon: 'sniper' },
  rpg:          { name: 'Rocket Launcher', slot: 2, speed: 210, kind: 'projectile', dmg: 125, radius: 4.6, rate: 0.75, mag: 1, reserve: 3, reload: 2.4, speed: 30, recoil: 0.08, auto: false, anim: 'rifle', icon: 'rpg' },
  flamethrower: { name: 'Flamethrower',  slot: 2, speed: 220, kind: 'flame',     dmg: 7,   rate: 12,   mag: 120, reserve: 0,  reload: 0,  range: 7.5, cone: 0.22, auto: true, anim: 'm249', icon: 'flamethrower' },
  grenade:      { name: 'Grenade',       slot: 3, speed: 250, kind: 'throw',     dmg: 115, radius: 5.0, rate: 1.0, mag: 3, reserve: 0, fuse: 2.2, throwSpeed: 17, auto: false, anim: 'grenade', icon: 'grenade' },
  molotov:      { name: 'Molotov',       slot: 3, speed: 250, kind: 'throw',     dmg: 8,   radius: 2.7, rate: 1.0, mag: 2, reserve: 0, burn: 6.0, throwSpeed: 16, impact: true, auto: false, anim: 'grenade', icon: 'molotov' },
  mine:         { name: 'Land Mine',     slot: 3, speed: 250, kind: 'place',     dmg: 130, radius: 4.2, rate: 1.0, mag: 2, reserve: 0, armTime: 1.0, trigger: 1.5, auto: false, anim: 'grenade', icon: 'mine' },
};

// GoldSrc fall damage (units/s converted to m/s; 1u = 0.025 m)
export const FALL = { safe: 14.5, punch: 8.75, dmgPerMs: 9.0 };

export const HEAD_MULT = 2.5;
export const LEG_MULT = 0.75;
export const SELF_SPLASH = 0.5;

// Pickup pool for the random weapon drops each round (weights)
export const PICKUP_POOL = [
  ['uzi', 10], ['ak47', 8], ['m16', 8], ['shotgun', 9], ['sniper', 5], ['rpg', 4],
  ['flamethrower', 4], ['grenade', 8], ['molotov', 7], ['mine', 5], ['money', 9],
];

export const SKINS = ['arctic', 'gign', 'gsg9', 'guerilla', 'leet', 'sas', 'terror', 'urban', 'vip'];

// deterministic PRNG (mulberry32) so server + clients agree
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function weightedPick(r, pool) {
  const total = pool.reduce((s, p) => s + p[1], 0);
  let x = r() * total;
  for (const [k, w] of pool) { if ((x -= w) <= 0) return k; }
  return pool[pool.length - 1][0];
}

// Player hitboxes (axis-aligned, in metres) relative to the feet position
export function hitboxes(p, crouched) {
  const h = crouched ? 0.9 : 1.8;   // 36u duck hull, 72u standing
  const hw = 0.27;
  const head = 0.30;
  return [
    { zone: 'head', mn: [p[0] - head / 2, p[1] + h - head - 0.02, p[2] - head / 2], mx: [p[0] + head / 2, p[1] + h - 0.02, p[2] + head / 2] },
    { zone: 'body', mn: [p[0] - hw, p[1] + h * 0.45, p[2] - hw], mx: [p[0] + hw, p[1] + h - head - 0.02, p[2] + hw] },
    { zone: 'legs', mn: [p[0] - hw * 0.85, p[1], p[2] - hw * 0.85], mx: [p[0] + hw * 0.85, p[1] + h * 0.45, p[2] + hw * 0.85] },
  ];
}

export function zoneMult(zone) {
  return zone === 'head' ? HEAD_MULT : zone === 'legs' ? LEG_MULT : 1;
}

export function makeRoomCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 5; i++) s += A[(Math.random() * A.length) | 0];
  return s;
}
