// Thin JS wrapper around physics.wasm — works in the browser and in Node.
export class Physics {
  static async load(source) {
    // source: URL string (browser) or ArrayBuffer/Uint8Array (Node)
    let inst;
    if (typeof source === 'string') {
      const res = await fetch(source);
      if (WebAssembly.instantiateStreaming && res.headers.get('content-type')?.includes('wasm')) {
        inst = (await WebAssembly.instantiateStreaming(res, {})).instance;
      } else {
        inst = (await WebAssembly.instantiate(await res.arrayBuffer(), {})).instance;
      }
    } else {
      inst = (await WebAssembly.instantiate(source, {})).instance;
    }
    return new Physics(inst.exports);
  }

  constructor(w) {
    this.w = w;
    const buf = () => w.memory.buffer;
    this._f32 = (ptr, n) => new Float32Array(buf(), ptr, n);
    this.tune = this._f32(w.tune_ptr(), 24);
    this.hit = this._f32(w.hit_ptr(), 8);
    this.ents = [];
    for (let i = 0; i < 8; i++) this.ents.push({ s: this._f32(w.ent_ptr(i), 16), in: this._f32(w.ent_input_ptr(i), 8) });
  }

  clear() { this.w.world_clear(); }
  addBox(b, flags = 1) { return this.w.world_add_box(b[0], b[1], b[2], b[3], b[4], b[5], flags); }

  // returns distance or -1; this.hit holds [dist, nx, ny, nz, boxIndex]
  raycast(o, d, maxd, ignoreMask = 0) { return this.w.raycast(o[0], o[1], o[2], d[0], d[1], d[2], maxd, ignoreMask); }
  rayAABB(o, d, mn, mx, maxd) { return this.w.ray_aabb(o[0], o[1], o[2], d[0], d[1], d[2], mn[0], mn[1], mn[2], mx[0], mx[1], mx[2], maxd); }
  los(a, b) { return this.w.los(a[0], a[1], a[2], b[0], b[1], b[2]) === 1; }

  // movement: entity slot i
  ent(i) { return this.ents[i]; }
  move(i, dt) { this.w.pm_move(i, dt); }

  navBuild(ox, oz, cell, w, h, floorY) { this.navInfo = { ox, oz, cell, w, h }; return this.w.nav_build(ox, oz, cell, w, h, floorY); }
  navBlocked(x, z) { const n = this.navInfo; return this.w.nav_blocked(Math.floor((x - n.ox) / n.cell), Math.floor((z - n.oz) / n.cell)) === 1; }
  path(sx, sz, tx, tz) {
    const n = this.w.nav_path(sx, sz, tx, tz);
    const p = this._f32(this.w.path_ptr(), n * 2);
    const out = [];
    for (let i = 0; i < n; i++) out.push([p[i * 2], p[i * 2 + 1]]);
    return out;
  }
}
