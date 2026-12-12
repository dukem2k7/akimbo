// AKIMBO — physics core compiled to WebAssembly (no libc).
// AABB world, Quake/Source-style player movement (air strafing, bhop, slide),
// raycasts, and grid A* pathfinding for bots.
//
// Build: see build.sh  (clang --target=wasm32 -nostdlib -O3)

#define EXPORT __attribute__((visibility("default")))
#define MAX_BOXES 2048
#define MAX_ENTS 8
#define EPS 0.001f

static inline float fabsf_(float x) { return __builtin_fabsf(x); }
static inline float sqrtf_(float x) { return __builtin_sqrtf(x); }
static inline float minf(float a, float b) { return a < b ? a : b; }
static inline float maxf(float a, float b) { return a > b ? a : b; }

// ---------------------------------------------------------------- world
typedef struct { float mn[3], mx[3]; int flags; } Box;
static Box boxes[MAX_BOXES];
static int nboxes = 0;

#define BOX_SOLID   1
#define BOX_NOBULLET 2   // e.g. fences: block players, bullets pass
#define BOX_NOPLAYER 4   // e.g. glass trigger; bullets hit

EXPORT void world_clear(void) { nboxes = 0; }
EXPORT int world_add_box(float x0, float y0, float z0, float x1, float y1, float z1, int flags) {
  if (nboxes >= MAX_BOXES) return -1;
  Box *b = &boxes[nboxes];
  b->mn[0] = minf(x0, x1); b->mn[1] = minf(y0, y1); b->mn[2] = minf(z0, z1);
  b->mx[0] = maxf(x0, x1); b->mx[1] = maxf(y0, y1); b->mx[2] = maxf(z0, z1);
  b->flags = flags;
  return nboxes++;
}
EXPORT int world_count(void) { return nboxes; }

// ---------------------------------------------------------------- tuning (GoldSrc / CS beta, 1 unit = 0.025 m)
// index: 0 maxspeed(250u knife) 1 duckmult(0.333) 2 accelerate 3 airaccelerate 4 aircap(30u)
//        5 friction 6 stopspeed(75u) 7 gravity(800u) 8 jumpvel(sqrt(2*800*45)) 9 stepsize(18u)
//        10 halfwidth(16u) 11 standheight(72u) 12 duckheight(36u) 13 sv_maxspeed(320u)
static float tune[24] = {
  6.25f, 0.333f, 10.0f, 10.0f, 0.75f,
  4.0f, 1.875f, 20.0f, 6.708f, 0.45f,
  0.40f, 1.80f, 0.90f, 8.0f
};
EXPORT float *tune_ptr(void) { return tune; }

// ---------------------------------------------------------------- entities
// state (16 floats): 0-2 pos (feet center) 3-5 vel 6 onGround 7 crouched 8 slideTimer
//                    9 height 10 jumpHeldLast 11 landed(this tick) 12 slideCooldown 13 impactSpeed
// input (8 floats):  0 wishX 1 wishZ (world-space dir, may be zero) 2 jump 3 crouch 4 speedScale
typedef struct { float s[16]; float in[8]; } Ent;
static Ent ents[MAX_ENTS];
EXPORT float *ent_ptr(int i) { return ents[i].s; }

static int overlaps(const float *mn, const float *mx, const Box *b) {
  return mn[0] < b->mx[0] - EPS && mx[0] > b->mn[0] + EPS &&
         mn[1] < b->mx[1] - EPS && mx[1] > b->mn[1] + EPS &&
         mn[2] < b->mx[2] - EPS && mx[2] > b->mn[2] + EPS;
}

static void ent_bounds(const float *p, float h, float *mn, float *mx) {
  float hw = tune[10];
  mn[0] = p[0] - hw; mx[0] = p[0] + hw;
  mn[1] = p[1];      mx[1] = p[1] + h;
  mn[2] = p[2] - hw; mx[2] = p[2] + hw;
}

static int box_free(const float *p, float h) {
  float mn[3], mx[3]; ent_bounds(p, h, mn, mx);
  for (int i = 0; i < nboxes; i++)
    if ((boxes[i].flags & BOX_NOPLAYER) == 0 && overlaps(mn, mx, &boxes[i])) return 0;
  return 1;
}

// sweep the entity's AABB along one axis, return the distance actually travelled
static float move_axis(float *p, float h, int ax, float d) {
  if (d == 0.0f) return 0.0f;
  float mn[3], mx[3]; ent_bounds(p, h, mn, mx);
  int a1 = (ax + 1) % 3, a2 = (ax + 2) % 3;
  for (int i = 0; i < nboxes; i++) {
    const Box *b = &boxes[i];
    if (b->flags & BOX_NOPLAYER) continue;
    if (!(mn[a1] < b->mx[a1] - EPS && mx[a1] > b->mn[a1] + EPS)) continue;
    if (!(mn[a2] < b->mx[a2] - EPS && mx[a2] > b->mn[a2] + EPS)) continue;
    if (d > 0) {
      if (b->mn[ax] >= mx[ax] - EPS) { float lim = b->mn[ax] - mx[ax]; if (lim < d) d = maxf(lim, 0.0f); }
    } else {
      if (b->mx[ax] <= mn[ax] + EPS) { float lim = b->mx[ax] - mn[ax]; if (lim > d) d = minf(lim, 0.0f); }
    }
  }
  p[ax] += d;
  return d;
}

static void accelerate(float *v, float wx, float wz, float wishspeed, float accel, float dt, float cap) {
  float ws = wishspeed < cap ? wishspeed : cap;
  float cur = v[0] * wx + v[2] * wz;
  float add = ws - cur;
  if (add <= 0) return;
  float as = accel * wishspeed * dt;
  if (as > add) as = add;
  v[0] += as * wx; v[2] += as * wz;
}

static void friction(float *v, float f, float dt) {
  float sp = sqrtf_(v[0] * v[0] + v[2] * v[2]);
  if (sp < 0.01f) { v[0] = v[2] = 0; return; }
  float ctl = sp < tune[6] ? tune[6] : sp;
  float drop = ctl * f * dt;
  float ns = sp - drop; if (ns < 0) ns = 0;
  ns /= sp; v[0] *= ns; v[2] *= ns;
}

static void slide_move(float *p, float *v, float h, int onGround, float dt) {
  float dx = v[0] * dt, dz = v[2] * dt;
  float o[3] = {p[0], p[1], p[2]};
  float ax = move_axis(p, h, 0, dx);
  float az = move_axis(p, h, 2, dz);
  int blocked = (fabsf_(ax - dx) > 1e-5f) || (fabsf_(az - dz) > 1e-5f);
  if (blocked && onGround) {
    // try stepping up
    float a[3] = {p[0], p[1], p[2]};
    float s[3] = {o[0], o[1], o[2]};
    float up = move_axis(s, h, 1, tune[9]);
    float sx = move_axis(s, h, 0, dx);
    float sz = move_axis(s, h, 2, dz);
    move_axis(s, h, 1, -up);
    float da = (a[0] - o[0]) * (a[0] - o[0]) + (a[2] - o[2]) * (a[2] - o[2]);
    float ds = sx * sx + sz * sz;
    if (ds > da + 1e-6f) { p[0] = s[0]; p[1] = s[1]; p[2] = s[2]; ax = sx; az = sz; }
  }
  if (fabsf_(ax - dx) > 1e-5f) v[0] = 0;
  if (fabsf_(az - dz) > 1e-5f) v[2] = 0;
}

// state: 0-2 pos 3-5 vel 6 onGround 7 ducked 8 (unused) 9 hullHeight 10 jumpHeldLast
//        11 landed this tick 12 (unused) 13 fall speed at landing
// input: 0 wishX 1 wishZ 2 jump 3 duck 4 speed scale (weapon maxspeed / 250, walk key...)
static void pm_tick(Ent *e, float dt) {
  float *p = e->s, *v = e->s + 3;
  float wx = e->in[0], wz = e->in[1];
  int wantJump = e->in[2] > 0.5f, wantDuck = e->in[3] > 0.5f;
  float scale = e->in[4];
  int onGround = e->s[6] > 0.5f;
  e->s[11] = 0;
  float tuck = tune[11] - tune[12];

  // PM_Duck: instant hull swap; ducking in the air tucks the legs up
  if (wantDuck) {
    if (e->s[7] < 0.5f) { e->s[7] = 1; if (!onGround) p[1] += tuck; }
  } else if (e->s[7] > 0.5f) {
    float test[3] = {p[0], p[1], p[2]};
    if (!onGround) test[1] -= tuck;
    if (box_free(test, tune[11])) { e->s[7] = 0; p[1] = test[1]; }
  }
  float h = e->s[7] > 0.5f ? tune[12] : tune[11];
  e->s[9] = h;

  float wl = sqrtf_(wx * wx + wz * wz);
  if (wl > 1e-4f) { wx /= wl; wz /= wl; } else { wx = wz = 0; }
  float wishspeed = wl > 1e-4f ? tune[0] * scale : 0.0f;
  if (wishspeed > tune[13]) wishspeed = tune[13];

  // PM_Jump: needs a fresh press (no auto-hop, exactly like GoldSrc's oldbuttons check)
  int jumpEdge = wantJump && e->s[10] < 0.5f;
  if (onGround && jumpEdge) { v[1] = tune[8]; onGround = 0; }

  if (onGround) {
    friction(v, tune[5], dt);
    float ws = wishspeed * (e->s[7] > 0.5f ? tune[1] : 1.0f);
    accelerate(v, wx, wz, ws, tune[2], dt, 1e9f);
    v[1] = 0;
  } else {
    // PM_AirAccelerate: wishspeed clamped to 30u, accel uses the full wishspeed
    accelerate(v, wx, wz, wishspeed, tune[3], dt, tune[4]);
    v[1] -= tune[7] * dt * 0.5f;     // PM_AddCorrectGravity (first half)
  }

  slide_move(p, v, h, onGround, dt);

  float dy = v[1] * dt;
  float my = move_axis(p, h, 1, dy);
  int wasGround = e->s[6] > 0.5f;
  if (dy < 0 && my > dy + 1e-5f) {
    if (!wasGround) { e->s[11] = 1; e->s[13] = -v[1]; }
    onGround = 1; v[1] = 0;
  } else if (dy > 0 && my < dy - 1e-5f) {
    v[1] = 0;
  } else if (onGround && v[1] <= 0) {
    float probe[3] = {p[0], p[1], p[2]};
    float down = move_axis(probe, h, 1, -tune[9]);
    if (down > -tune[9] + 1e-4f) { p[1] = probe[1]; onGround = 1; }
    else onGround = 0;
  } else onGround = 0;
  if (!onGround) v[1] -= tune[7] * dt * 0.5f;  // second half of gravity
  if (onGround && v[1] < 0) v[1] = 0;
  e->s[6] = onGround ? 1.0f : 0.0f;
  e->s[10] = wantJump ? 1.0f : 0.0f;
}

EXPORT void pm_move(int i, float dt) {
  if (i < 0 || i >= MAX_ENTS) return;
  Ent *e = &ents[i];
  float d = dt > 0.1f ? 0.1f : dt;
  int steps = (int)(d / (1.0f / 125.0f)) + 1;
  float sdt = d / steps;
  for (int k = 0; k < steps; k++) pm_tick(e, sdt);
}
EXPORT float *ent_input_ptr(int i) { return ents[i].in; }

// ---------------------------------------------------------------- raycasts
static float hit_out[8]; // dist, nx, ny, nz, boxIndex
EXPORT float *hit_ptr(void) { return hit_out; }

static float ray_box(const float *o, const float *inv, const float *mn, const float *mx, float maxd, int *axis) {
  float tmin = 0.0f, tmax = maxd; int ax = -1;
  for (int a = 0; a < 3; a++) {
    float t1 = (mn[a] - o[a]) * inv[a];
    float t2 = (mx[a] - o[a]) * inv[a];
    if (t1 > t2) { float t = t1; t1 = t2; t2 = t; }
    if (t1 > tmin) { tmin = t1; ax = a; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1.0f;
  }
  *axis = ax;
  return tmin;
}

// mask: flags that make a box IGNORED
EXPORT float raycast(float ox, float oy, float oz, float dx, float dy, float dz, float maxd, int ignoreMask) {
  float o[3] = {ox, oy, oz}, d[3] = {dx, dy, dz};
  float inv[3];
  for (int a = 0; a < 3; a++) inv[a] = fabsf_(d[a]) < 1e-9f ? 1e30f : 1.0f / d[a];
  float best = maxd; int bi = -1, bax = -1;
  for (int i = 0; i < nboxes; i++) {
    if (boxes[i].flags & ignoreMask) continue;
    int ax;
    float t = ray_box(o, inv, boxes[i].mn, boxes[i].mx, best, &ax);
    if (t >= 0.0f && t < best && ax >= 0) { best = t; bi = i; bax = ax; }
  }
  hit_out[0] = bi >= 0 ? best : -1.0f;
  hit_out[1] = hit_out[2] = hit_out[3] = 0;
  if (bi >= 0) hit_out[1 + bax] = d[bax] > 0 ? -1.0f : 1.0f;
  hit_out[4] = (float)bi;
  return hit_out[0];
}

// ray vs arbitrary AABB (used for player hitboxes)
EXPORT float ray_aabb(float ox, float oy, float oz, float dx, float dy, float dz,
                      float x0, float y0, float z0, float x1, float y1, float z1, float maxd) {
  float o[3] = {ox, oy, oz}, d[3] = {dx, dy, dz}, mn[3] = {x0, y0, z0}, mx[3] = {x1, y1, z1}, inv[3];
  for (int a = 0; a < 3; a++) inv[a] = fabsf_(d[a]) < 1e-9f ? 1e30f : 1.0f / d[a];
  int ax;
  float t = ray_box(o, inv, mn, mx, maxd, &ax);
  if (t < 0) return -1.0f;
  if (ax < 0) return 0.0f; // origin inside
  return t;
}

// line of sight between two points (bullet-blocking geometry only)
EXPORT int los(float ax, float ay, float az, float bx, float by, float bz) {
  float dx = bx - ax, dy = by - ay, dz = bz - az;
  float L = sqrtf_(dx * dx + dy * dy + dz * dz);
  if (L < 1e-4f) return 1;
  float t = raycast(ax, ay, az, dx / L, dy / L, dz / L, L, BOX_NOBULLET);
  return t < 0 ? 1 : 0;
}

// ---------------------------------------------------------------- nav grid + A*
#define GMAX 160
static unsigned char grid[GMAX * GMAX];   // 0 walkable, 1 blocked
static float gox, goz, gcell; static int gw, gh;
static int came[GMAX * GMAX];
static float gscore[GMAX * GMAX];
static unsigned char closed[GMAX * GMAX];
static int heap[GMAX * GMAX]; static float heapf[GMAX * GMAX]; static int hn;
static float path_out[2 * 512]; static int path_len;

EXPORT float *path_ptr(void) { return path_out; }

EXPORT int nav_build(float ox, float oz, float cell, int w, int h, float floorY) {
  if (w > GMAX || h > GMAX) return 0;
  gox = ox; goz = oz; gcell = cell; gw = w; gh = h;
  float pad = tune[10] * 0.9f;
  for (int j = 0; j < h; j++) for (int i = 0; i < w; i++) {
    float cx = ox + (i + 0.5f) * cell, cz = oz + (j + 0.5f) * cell;
    float mn[3] = {cx - pad, floorY + tune[9] + 0.02f, cz - pad};
    float mx[3] = {cx + pad, floorY + tune[11] - 0.05f, cz + pad};
    int blocked = 0;
    for (int b = 0; b < nboxes && !blocked; b++)
      if ((boxes[b].flags & BOX_NOPLAYER) == 0 && overlaps(mn, mx, &boxes[b])) blocked = 1;
    grid[j * w + i] = (unsigned char)blocked;
  }
  return 1;
}
EXPORT int nav_blocked(int i, int j) { if (i < 0 || j < 0 || i >= gw || j >= gh) return 1; return grid[j * gw + i]; }

static void hpush(int n, float f) {
  int i = hn++; heap[i] = n; heapf[i] = f;
  while (i > 0) { int p = (i - 1) >> 1; if (heapf[p] <= heapf[i]) break;
    int t = heap[p]; heap[p] = heap[i]; heap[i] = t; float tf = heapf[p]; heapf[p] = heapf[i]; heapf[i] = tf; i = p; }
}
static int hpop(void) {
  int r = heap[0]; hn--; heap[0] = heap[hn]; heapf[0] = heapf[hn];
  int i = 0;
  for (;;) { int l = 2 * i + 1, rr = l + 1, m = i;
    if (l < hn && heapf[l] < heapf[m]) m = l;
    if (rr < hn && heapf[rr] < heapf[m]) m = rr;
    if (m == i) break;
    int t = heap[m]; heap[m] = heap[i]; heap[i] = t; float tf = heapf[m]; heapf[m] = heapf[i]; heapf[i] = tf; i = m; }
  return r;
}
static int cell_of(float x, float z, int *ci, int *cj) {
  int i = (int)((x - gox) / gcell), j = (int)((z - goz) / gcell);
  if (i < 0) i = 0; if (j < 0) j = 0; if (i >= gw) i = gw - 1; if (j >= gh) j = gh - 1;
  *ci = i; *cj = j; return j * gw + i;
}
static int nearest_free(int idx) {
  if (!grid[idx]) return idx;
  int ci = idx % gw, cj = idx / gw;
  for (int r = 1; r < 8; r++)
    for (int dj = -r; dj <= r; dj++) for (int di = -r; di <= r; di++) {
      int i = ci + di, j = cj + dj;
      if (i >= 0 && j >= 0 && i < gw && j < gh && !grid[j * gw + i]) return j * gw + i;
    }
  return idx;
}

// returns number of waypoints written to path_ptr (x,z pairs), start excluded
EXPORT int nav_path(float sx, float sz, float tx, float tz) {
  int si, sj, ti, tj;
  int s = nearest_free(cell_of(sx, sz, &si, &sj));
  int t = nearest_free(cell_of(tx, tz, &ti, &tj));
  ti = t % gw; tj = t / gw;
  int N = gw * gh;
  for (int k = 0; k < N; k++) { gscore[k] = 1e30f; closed[k] = 0; came[k] = -1; }
  hn = 0; gscore[s] = 0; hpush(s, 0);
  static const int di[8] = {1, -1, 0, 0, 1, 1, -1, -1};
  static const int dj[8] = {0, 0, 1, -1, 1, -1, 1, -1};
  static const float dc[8] = {1, 1, 1, 1, 1.4142f, 1.4142f, 1.4142f, 1.4142f};
  int found = 0, iters = 0;
  while (hn > 0 && iters++ < 40000) {
    int c = hpop();
    if (closed[c]) continue;
    closed[c] = 1;
    if (c == t) { found = 1; break; }
    int ci = c % gw, cj = c / gw;
    for (int k = 0; k < 8; k++) {
      int ni = ci + di[k], nj = cj + dj[k];
      if (ni < 0 || nj < 0 || ni >= gw || nj >= gh) continue;
      int n = nj * gw + ni;
      if (grid[n] || closed[n]) continue;
      if (k >= 4 && (grid[cj * gw + ni] || grid[nj * gw + ci])) continue; // no corner cutting
      float g = gscore[c] + dc[k];
      if (g < gscore[n]) {
        gscore[n] = g; came[n] = c;
        float hx = (float)(ni - ti), hz = (float)(nj - tj);
        hpush(n, g + sqrtf_(hx * hx + hz * hz));
      }
    }
  }
  if (!found) { path_len = 0; return 0; }
  // walk back
  int tmp[1024]; int L = 0; int c = t;
  while (c != s && c >= 0 && L < 1024) { tmp[L++] = c; c = came[c]; }
  // string-pull: keep cells where direction changes
  path_len = 0;
  int prevdx = 99, prevdz = 99;
  for (int k = L - 1; k >= 0; k--) {
    int cc = tmp[k];
    int nx = (k > 0) ? tmp[k - 1] : -1;
    int dx = nx >= 0 ? (nx % gw) - (cc % gw) : 0, dz = nx >= 0 ? (nx / gw) - (cc / gw) : 0;
    if ((dx != prevdx || dz != prevdz || k == 0) && path_len < 512) {
      path_out[path_len * 2] = gox + ((cc % gw) + 0.5f) * gcell;
      path_out[path_len * 2 + 1] = goz + ((cc / gw) + 0.5f) * gcell;
      path_len++;
    }
    prevdx = dx; prevdz = dz;
  }
  if (path_len < 512) { path_out[path_len * 2] = tx; path_out[path_len * 2 + 1] = tz; path_len++; }
  return path_len;
}
