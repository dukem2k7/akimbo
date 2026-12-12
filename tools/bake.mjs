// Pre-bakes public/assets/lightmap.bin (+ .json header) so the browser doesn't have to.
// Run after editing public/shared/map.js:  node tools/bake.mjs
import fs from 'node:fs';
import { Physics } from '../public/shared/physics.js';
import { buildMap, loadMapPhysics } from '../public/shared/map.js';
import { buildGeometry } from '../public/shared/worldgeo.js';
import { bakeLighting, packBake } from '../public/shared/bake.js';

const phys = await Physics.load(fs.readFileSync(new URL('../public/wasm/physics.wasm', import.meta.url)));
const map = buildMap(); loadMapPhysics(phys, map);
const geo = buildGeometry(map);
let nv = 0; for (const b of geo.buckets.values()) nv += b.pos.length / 3;
console.log('vertices', nv, 'buckets', geo.buckets.size);
const t0 = Date.now();
const bake = bakeLighting(phys, map, geo, (f) => process.stdout.write(`\r${(f * 100).toFixed(0)}%   `));
console.log(`\nbaked in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
const { header, bytes } = packBake(geo.buckets, bake);
fs.writeFileSync(new URL('../public/assets/lightmap.bin', import.meta.url), bytes);
fs.writeFileSync(new URL('../public/assets/lightmap.json', import.meta.url), JSON.stringify(header));
console.log('wrote lightmap.bin', bytes.length, 'bytes');
