// "Snow City" — the 1v1 arena, described as axis-aligned boxes.
// Shared by client (rendering + physics) and server (spawns, pickups, LOS checks).
// Units: metres, Y up. Arena roughly x,z in [-36, 36].

const SOLID = 1, NOBULLET = 2;

export function buildMap() {
  const boxes = [];   // { b:[x0,y0,z0,x1,y1,z1], m:material, f:flags, snow:bool, decor:bool }
  const lights = [];  // { p:[x,y,z], c:hex, i:intensity, d:distance }
  const trees = [];   // { p:[x,y,z], h:height }
  const decals = [];  // flat quads on walls: { p, n:'x+|x-|z+|z-', w, h, m }

  const cars = [];     // { p:[x,y,z], alongX, paint } — drawn as models by the client
  const B = (x0, y0, z0, x1, y1, z1, m, o = {}) => {
    boxes.push({ b: [x0, y0, z0, x1, y1, z1], m, f: o.f ?? SOLID, snow: o.snow ?? true, decor: !!o.decor, hidden: !!o.hidden });
  };
  const G = 0.15; // block/sidewalk height

  // ---------------------------------------------------------------- ground & streets
  B(-90, -1, -90, 90, 0, 90, 'snow');                          // world ground
  B(-90, 0, -5, 90, 0.02, 5, 'road', { snow: false });           // east-west avenue
  B(-5, 0, -90, 5, 0.03, -5, 'road', { snow: false });           // north-south street (split so it doesn't z-fight)
  B(-5, 0, 5, 5, 0.03, 90, 'road', { snow: false });
  // four raised city blocks (sidewalk height)
  B(-36, 0, -36, -5, G, -5, 'stone');
  B(5, 0, -36, 36, G, -5, 'stone');
  B(-36, 0, 5, -5, G, 36, 'stone');
  B(5, 0, 5, 36, G, 36, 'stone');

  // ---------------------------------------------------------------- perimeter buildings
  const mats = ['bricks2', 'bricks1', 'stone', 'bricks2', 'bricks1'];
  let mi = 0;
  const facade = (x0, z0, x1, z1, h, face) => {
    const m = mats[mi++ % mats.length];
    B(x0, 0, z0, x1, h, z1, m);
    // roof parapet ledge
    B(x0 - 0.15, h, z0 - 0.15, x1 + 0.15, h + 0.35, z1 + 0.15, 'stone', { decor: true });
    // windows (decor) on the inner face
    const len = face === 'z+' || face === 'z-' ? x1 - x0 : z1 - z0;
    const n = Math.floor(len / 3.2);
    for (let fl = 1; fl * 3.2 + 1 < h - 0.5; fl++) {
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const y0 = fl * 3.2 - 0.2, y1 = y0 + 1.6;
        if (face === 'z+') { const x = x0 + t * (x1 - x0); B(x - 0.6, y0, z1, x + 0.6, y1, z1 + 0.06, 'window', { decor: true, snow: false }); B(x - 0.75, y0 - 0.12, z1, x + 0.75, y0, z1 + 0.22, 'stone', { decor: true }); }
        if (face === 'z-') { const x = x0 + t * (x1 - x0); B(x - 0.6, y0, z0 - 0.06, x + 0.6, y1, z0, 'window', { decor: true, snow: false }); B(x - 0.75, y0 - 0.12, z0 - 0.22, x + 0.75, y0, z0, 'stone', { decor: true }); }
        if (face === 'x+') { const z = z0 + t * (z1 - z0); B(x1, y0, z - 0.6, x1 + 0.06, y1, z + 0.6, 'window', { decor: true, snow: false }); B(x1, y0 - 0.12, z - 0.75, x1 + 0.22, y0, z + 0.75, 'stone', { decor: true }); }
        if (face === 'x-') { const z = z0 + t * (z1 - z0); B(x0 - 0.06, y0, z - 0.6, x0, y1, z + 0.6, 'window', { decor: true, snow: false }); B(x0 - 0.22, y0 - 0.12, z - 0.75, x0, y0, z + 0.75, 'stone', { decor: true }); }
      }
    }
    // a door at street level
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    if (face === 'z+') decals.push({ p: [cx, G + 1.1, z1 + 0.02], n: 'z+', w: 1.2, h: 2.2, m: 'door' });
    if (face === 'z-') decals.push({ p: [cx, G + 1.1, z0 - 0.02], n: 'z-', w: 1.2, h: 2.2, m: 'door' });
    if (face === 'x+') decals.push({ p: [x1 + 0.02, G + 1.1, cz], n: 'x+', w: 1.2, h: 2.2, m: 'door' });
    if (face === 'x-') decals.push({ p: [x0 - 0.02, G + 1.1, cz], n: 'x-', w: 1.2, h: 2.2, m: 'door' });
  };
  // north side (z = -36), split by the N-S street
  facade(-40, -44, -24, -36, 11, 'z+'); facade(-24, -44, -12, -36, 8, 'z+'); facade(-12, -44, -5, -36, 13, 'z+');
  facade(5, -44, 14, -36, 9, 'z+'); facade(14, -44, 27, -36, 14, 'z+'); facade(27, -44, 40, -36, 8, 'z+');
  // south side
  facade(-40, 36, -26, 44, 9, 'z-'); facade(-26, 36, -14, 44, 13, 'z-'); facade(-14, 36, -5, 44, 8, 'z-');
  facade(5, 36, 16, 44, 12, 'z-'); facade(16, 36, 28, 44, 8, 'z-'); facade(28, 36, 40, 44, 11, 'z-');
  // west side
  facade(-44, -36, -36, -20, 10, 'x+'); facade(-44, -20, -36, -5, 7, 'x+');
  facade(-44, 5, -36, 20, 12, 'x+'); facade(-44, 20, -36, 36, 8, 'x+');
  // east side
  facade(36, -36, 44, -22, 8, 'x-'); facade(36, -22, 44, -5, 12, 'x-');
  facade(36, 5, 44, 18, 9, 'x-'); facade(36, 18, 44, 36, 13, 'x-');

  // chain-link fences closing the street ends (bullets fly through)
  const fence = (x0, z0, x1, z1) => B(x0, 0, z0, x1, 4.2, z1, 'fence', { f: SOLID | NOBULLET, snow: false });
  fence(-36.05, -5, -35.95, 5); fence(35.95, -5, 36.05, 5);
  fence(-5, -36.05, 5, -35.95); fence(-5, 35.95, 5, 36.05);
  // invisible clip walls so nobody escapes over anything
  B(-37, 0, -37, -36, 40, 37, 'clip', { f: SOLID | NOBULLET });
  B(36, 0, -37, 37, 40, 37, 'clip', { f: SOLID | NOBULLET });
  B(-37, 0, -37, 37, 40, -36, 'clip', { f: SOLID | NOBULLET });
  B(-37, 0, 36, 37, 40, 37, 'clip', { f: SOLID | NOBULLET });

  // scenery past the fences (decor only, fades into the fog)
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      const d = 46 + k * 13, h = 8 + ((k * 7 + (s > 0 ? 3 : 0)) % 9);
      B(d * s - 5, 0, -18, d * s + 5, h, -7, mats[(k + 1) % 5], { decor: true });
      B(d * s - 5, 0, 7, d * s + 5, h + 3, 18, mats[(k + 2) % 5], { decor: true });
      B(-18, 0, d * s - 5, -7, h + 2, d * s + 5, mats[k % 5], { decor: true });
      B(7, 0, d * s - 5, 18, h, d * s + 5, mats[(k + 3) % 5], { decor: true });
    }
  }
  // abandoned bus behind the west fence
  B(-52, 0.5, -3.2, -40, 3.4, -0.6, 'metal_yellow', { decor: true });

  // ---------------------------------------------------------------- props
  const car = (x, z, alongX, paint) => {
    // collision + light occluders only; the visible car is a model built by the client
    const L = 4.4, W = 1.9;
    const [hx, hz] = alongX ? [L / 2, W / 2] : [W / 2, L / 2];
    const y = 0.03;
    B(x - hx, y + 0.25, z - hz, x + hx, y + 0.95, z + hz, paint, { hidden: true });
    const [cx, cz] = alongX ? [1.15, 0.85] : [0.85, 1.15];
    const ox = alongX ? -0.2 : 0, oz = alongX ? 0 : -0.2;
    B(x + ox - cx, y + 0.95, z + oz - cz, x + ox + cx, y + 1.5, z + oz + cz, 'window', { hidden: true });
    cars.push({ p: [x, y, z], alongX, paint });
  };
  const crate = (x, y, z, s = 1.0) => B(x - s / 2, y, z - s / 2, x + s / 2, y + s, z + s / 2, 'crate');
  const barrier = (x, z, alongX) => {
    const [hx, hz] = alongX ? [1.5, 0.3] : [0.3, 1.5];
    B(x - hx, 0.02, z - hz, x + hx, 0.45, z + hz, 'concrete');
    const [ix, iz] = alongX ? [1.5, 0.14] : [0.14, 1.5];
    B(x - ix, 0.45, z - iz, x + ix, 1.05, z + iz, 'concrete');
  };
  const lamp = (x, z, y0 = 0, light = true) => {
    B(x - 0.12, y0, z - 0.12, x + 0.12, y0 + 6, z + 0.12, 'metal_grey', { snow: false });
    B(x - 0.35, y0 + 6, z - 0.35, x + 0.35, y0 + 6.25, z + 0.35, 'metal_grey', { decor: true });
    B(x - 0.28, y0 + 5.85, z - 0.28, x + 0.28, y0 + 6, z + 0.28, 'lamp', { decor: true, snow: false });
    if (light) lights.push({ p: [x, y0 + 5.6, z], c: 0xffb46b, i: 9, d: 18 });
  };

  // center intersection
  barrier(-2.6, -1.8, true); barrier(2.8, 2.2, true); barrier(0.2, 0.2, false);
  lamp(-6, -6, G); lamp(6, -6, G); lamp(-6, 6, G); lamp(6, 6, G);
  car(-16, -2.6, true, 'paint_red'); car(17, 2.6, true, 'paint_blue');
  car(2.6, -20, false, 'paint_green'); car(-2.6, 22, false, 'paint_white');
  car(-29, 2.6, true, 'paint_black');
  // snow plow ridges along the avenue
  B(-34, 0.02, -4.9, -22, 0.55, -4.1, 'snow'); B(22, 0.02, 4.1, 34, 0.55, 4.9, 'snow');
  B(-4.9, 0.03, 12, -4.1, 0.6, 30, 'snow'); B(4.1, 0.03, -30, 4.9, 0.6, -12, 'snow');

  // ---- NW block: brick building with a climbable rooftop (sniper perch)
  B(-31, G, -31, -14, G + 6, -18, 'bricks2');
  B(-31.15, G + 6, -31.15, -13.85, G + 6.6, -30.85, 'stone');   // roof parapets (cover)
  B(-31.15, G + 6, -31.15, -30.85, G + 6.6, -17.85, 'stone');
  B(-23, G + 6, -26, -20, G + 7.4, -23, 'metal_grey');            // AC unit
  B(-28, G + 6, -21, -27, G + 8.2, -20, 'bricks1');               // chimney
  for (let i = 0; i < 15; i++) {                                    // exterior staircase
    const xa = -11.5 - i * 0.55, xb = xa - 0.55;
    B(xb, G, -18, xa, G + (i + 1) * 0.4, -16.3, 'wood');
  }
  B(-20.8, G, -18, -13.6, G + 6, -17.85, 'bricks2', { decor: true }); // keeps stair face tidy
  decals.push({ p: [-25, G + 1.1, -17.98], n: 'z+', w: 1.2, h: 2.2, m: 'door' });
  // bus shelter
  B(-12.5, G, -8.3, -12.3, G + 2.6, -6.6, 'metal_grey', { snow: false });
  B(-7.7, G, -8.3, -7.5, G + 2.6, -6.6, 'metal_grey', { snow: false });
  B(-12.7, G + 2.6, -8.5, -7.3, G + 2.8, -6.4, 'metal_grey');
  B(-12.3, G, -8.3, -7.7, G + 2.4, -8.2, 'glass', { snow: false });
  // alley clutter
  crate(-33.5, G, -15); crate(-33.5, G, -13.9); crate(-33.5, G + 1, -14.5);
  B(-35.5, G, -10, -33.4, G + 1.3, -7.6, 'metal_green');          // dumpster
  trees.push({ p: [-9, G, -28], h: 7 }, { p: [-9, G, -16], h: 6 });

  // ---- NE block: snowy park with a frozen fountain
  const fx = 21, fz = -21;
  B(fx - 4, G, fz - 4, fx + 4, G + 0.7, fz - 3.4, 'stone'); B(fx - 4, G, fz + 3.4, fx + 4, G + 0.7, fz + 4, 'stone');
  B(fx - 4, G, fz - 3.4, fx - 3.4, G + 0.7, fz + 3.4, 'stone'); B(fx + 3.4, G, fz - 3.4, fx + 4, G + 0.7, fz + 3.4, 'stone');
  B(fx - 3.4, G, fz - 3.4, fx + 3.4, G + 0.35, fz + 3.4, 'ice', { snow: false });
  B(fx - 0.6, G, fz - 0.6, fx + 0.6, G + 1.9, fz + 0.6, 'stone');
  B(fx - 1.1, G + 1.9, fz - 1.1, fx + 1.1, G + 2.2, fz + 1.1, 'stone');
  const parkTrees = [[9, -31], [14, -12], [30, -12], [33, -30], [11, -22], [27, -31], [32, -20], [17, -31]];
  for (const [x, z] of parkTrees) trees.push({ p: [x, G, z], h: 6 + ((x * 13 + z * 7) % 4) });
  B(9, G, -16, 11.5, G + 1.3, -13.5, 'rock'); B(10, G + 1.3, -15.5, 11.2, G + 2.0, -14.2, 'rock');
  B(29, G, -27, 32.5, G + 1.1, -24.5, 'rock'); B(26, G, -10, 27.6, G + 0.8, -8.2, 'rock');
  B(14, G, -25.5, 16.6, G + 0.5, -25, 'wood'); B(26, G, -17.5, 28.6, G + 0.5, -17, 'wood'); // benches
  // park fence along the avenue with gaps
  fence(6, -7.1, 16, -7.0); fence(20, -7.1, 34, -7.0);
  fence(7.0, -34, 7.1, -24); fence(7.0, -20, 7.1, -9);
  lamp(16, -18, G, false);

  // ---- SW block: shipping yard (containers + crates parkour)
  B(-31, G, 9, -25, G + 2.6, 11.4, 'metal_red');
  B(-31, G, 11.6, -25, G + 2.6, 14, 'metal_blue');
  B(-30, G + 2.6, 9.5, -27.6, G + 5.2, 15.5, 'metal_green');     // stacked crosswise
  B(-18, G, 22, -15.6, G + 2.6, 28, 'metal_yellow');
  B(-14, G, 13, -8, G + 2.6, 15.4, 'metal_blue');
  B(-33, G, 25, -27, G + 2.6, 27.4, 'metal_red');
  B(-33, G, 27.6, -27, G + 2.6, 30, 'metal_grey');
  // crate staircase up to the stacked container
  crate(-23.5, G, 12.0); crate(-23.5, G, 13.1); crate(-24.4, G + 1, 12.5);
  crate(-26.0, G + 2.6, 15.0);
  crate(-21, G, 18); crate(-20, G, 19.1); crate(-21, G + 1, 18.6, 0.9);
  crate(-10, G, 24); crate(-11.1, G, 24.3); crate(-10.5, G + 1, 24.1);
  crate(-34, G, 19); crate(-34, G, 17.9); crate(-24, G, 32); crate(-22.9, G, 32.4, 0.8);
  crate(-12, G, 31); crate(-8.4, G, 9.6);
  B(-23.5, G, 26, -21.5, G + 1.4, 30, 'metal_green');           // dumpster
  lamp(-20, 10, G, false);
  trees.push({ p: [-8, G, 33], h: 6 });

  // ---- SE block: gas station + corner store
  B(18, G, 21, 34, G + 5, 34, 'bricks1');
  B(17.8, G + 5, 20.8, 34.2, G + 5.4, 34.2, 'stone', { decor: true });
  B(18.5, G + 0.8, 20.94, 25.5, G + 2.8, 21.0, 'window', { decor: true, snow: false });
  B(27.5, G + 0.8, 20.94, 33, G + 2.8, 21.0, 'window', { decor: true, snow: false });
  B(18, G + 3.2, 20.2, 34, G + 3.5, 21, 'metal_red', { snow: true });     // awning
  decals.push({ p: [26.5, G + 1.1, 20.92], n: 'z-', w: 1.2, h: 2.2, m: 'door' });
  // canopy over pumps
  for (const [x, z] of [[9, 9], [19, 9], [9, 16], [19, 16]]) B(x - 0.25, G, z - 0.25, x + 0.25, G + 4.2, z + 0.25, 'metal_grey', { snow: false });
  B(7.5, G + 4.2, 7.5, 20.5, G + 4.7, 17.5, 'metal_white');
  B(12.6, G, 11.8, 13.4, G + 1.6, 13.2, 'metal_red'); B(15.6, G, 11.8, 16.4, G + 1.6, 13.2, 'metal_red');
  B(12.3, G, 11.5, 16.7, G + 0.2, 13.5, 'concrete');
  car(30, 10, false, 'paint_yellow');
  B(9, G, 26, 11.4, G + 1.4, 28, 'metal_green');                 // dumpster
  crate(8, G, 31); crate(9.1, G, 31.3); crate(8.5, G + 1, 31.1);
  barrier(24, 15, true);
  lamp(28, 18, G, false);
  trees.push({ p: [12, G, 34], h: 7 }, { p: [34, G, 13], h: 6 });

  // tree trunks are solid; crowns are drawn by the client
  for (const t of trees) {
    const [x, y, z] = t.p;
    B(x - 0.22, y, z - 0.22, x + 0.22, y + t.h * 0.5, z + 0.22, 'bark', { snow: false });
  }

  // ---------------------------------------------------------------- gameplay points
  // spawn pairs: [A, B] — each is [x, z, yaw]
  const spawns = [
    [[-33, -2], [33, 2]],
    [[-2, -33], [2, 33]],
    [[-30, 33], [31, -33]],
    [[-33.5, -33.5], [25, 6.5]],
  ].map(pair => pair.map(([x, z]) => [x, z, Math.atan2(x, z)])); // face the centre
  // pickup spots: [x, z, probeY] — the actual height is found by a downward raycast
  const pickups = [
    [-22, -27, 12],    // NW rooftop
    [0, 3.2, 3],       // intersection
    [21, -18.4, 1.0],  // fountain basin
    [-28.8, 13.5, 12], // top of the container stack
    [14.5, 14.6, 3.5], // under the canopy
    [26, 18, 3],       // store front
    [-24, 0, 3],       // avenue west
    [24, -0.5, 3],     // avenue east
    [-0.5, -26, 3],    // north street
    [0.5, 26, 3],      // south street
    [30.5, -25.6, 4],  // park rocks
    [-16.8, 25, 12],   // yellow container top
    [-33.5, -26, 3],   // NW alley
    [35, 28, 3],       // SE back alley
    [-11, 13.9, 12],   // blue container top
  ];

  return { boxes, lights, trees, decals, cars, spawns, pickups, bounds: [-36, -36, 36, 36] };
}

// Load the map's solid boxes into a physics instance (shared/physics.js)
export function loadMapPhysics(phys, map) {
  phys.clear();
  for (const bx of map.boxes) if (!bx.decor) phys.addBox(bx.b, bx.f);
  phys.navBuild(-36, -36, 0.5, 144, 144, 0.15);
}

// Resolve pickup spot heights with a downward ray.
export function resolvePickupSpots(phys, map) {
  return map.pickups.map(([x, z, py]) => {
    const t = phys.raycast([x, py, z], [0, -1, 0], 50, 0);
    const y = t >= 0 ? py - t : 0.15;
    return [x, y, z];
  });
}
export function resolveSpawn(phys, s) {
  const t = phys.raycast([s[0], 3, s[1]], [0, -1, 0], 50, 0);
  return [s[0], t >= 0 ? 3 - t : 0.15, s[1], s[2]];
}
