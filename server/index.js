// AKIMBO room server: serves the static client and runs 1v1 rooms over WebSocket.
// Deploy as a single Render (render.com) web service — see render.yaml / README.md.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Physics } from '../public/shared/physics.js';
import { buildMap, loadMapPhysics } from '../public/shared/map.js';
import { Match } from '../public/shared/match.js';
import { PROTOCOL_VERSION, RULES, SKINS, makeRoomCode } from '../public/shared/constants.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.resolve(__dirname, '../public');
const PORT = process.env.PORT || 8080;
const MAX_ROOMS = +(process.env.MAX_ROOMS || 500);

// one physics instance is enough: the server only does stateless ray/LOS queries
const phys = await Physics.load(fs.readFileSync(path.join(PUBLIC, 'wasm/physics.wasm')));
const map = buildMap();
loadMapPhysics(phys, map);

// ------------------------------------------------------------------ static files
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
  '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.md': 'text/plain; charset=utf-8',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.bin', '.wasm', '.svg']);
const gzCache = new Map();

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
  if (url.pathname === '/stats') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ rooms: rooms.size, players: [...rooms.values()].reduce((n, r) => n + r.clients.size, 0) }));
  }
  let p = decodeURIComponent(url.pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found'); }
    const ext = path.extname(file).toLowerCase();
    const headers = {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
      'access-control-allow-origin': '*',
    };
    const gz = COMPRESSIBLE.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (gz) {
      const key = file + st.mtimeMs;
      let body = gzCache.get(key);
      if (!body) { body = zlib.gzipSync(fs.readFileSync(file), { level: 7 }); gzCache.set(key, body); }
      res.writeHead(200, { ...headers, 'content-encoding': 'gzip', 'content-length': body.length, vary: 'accept-encoding' });
      return res.end(body);
    }
    res.writeHead(200, { ...headers, 'content-length': st.size });
    fs.createReadStream(file).pipe(res);
  });
});

// ------------------------------------------------------------------ rooms
const rooms = new Map(); // code -> { code, match, clients: Map<id, ws>, created }

function createRoom(roundsToWin) {
  let code;
  do code = makeRoomCode(); while (rooms.has(code));
  const room = { code, clients: new Map(), created: Date.now(), nextId: 1 };
  room.match = new Match({
    physics: phys, map, roundsToWin,
    send: (id, msg) => { const ws = room.clients.get(id); if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); },
  });
  rooms.set(code, room);
  return room;
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

wss.on('connection', (ws, req) => {
  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));
  let room = null, id = null;
  let budget = 200, budgetAt = Date.now(); // simple flood protection

  ws.on('message', (data) => {
    const t = Date.now();
    budget = Math.min(200, budget + ((t - budgetAt) / 1000) * 120); budgetAt = t;
    if (--budget < 0) return;
    let m; try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;

    if (!room) {
      if (m.t !== 'hello') return;
      if (m.v !== PROTOCOL_VERSION) return fail('Version mismatch — refresh the page.');
      const info = { name: String(m.name || 'Player').slice(0, 16), skin: SKINS.includes(m.skin) ? m.skin : 'arctic' };
      if (m.mode === 'create') {
        if (rooms.size >= MAX_ROOMS) return fail('Server is full, try again later.');
        const r = [3, 5, 7].includes(+m.rounds) ? +m.rounds : RULES.roundsToWin;
        room = createRoom(r);
      } else {
        const code = String(m.code || '').toUpperCase().trim();
        room = rooms.get(code);
        if (!room) return fail(`No room called ${code}.`);
        if (room.clients.size >= 2) { room = null; return fail('That room is already full.'); }
      }
      id = room.nextId++;
      room.clients.set(id, ws);
      ws.send(JSON.stringify({ t: 'welcome', id, code: room.code, roundsToWin: room.match.roundsToWin }));
      room.match.join(id, info);
      log(`room ${room.code}: ${info.name} joined (${room.clients.size}/2)`);
      return;
    }
    room.match.onMessage(id, m);
  });

  ws.on('close', () => {
    if (!room) return;
    room.clients.delete(id);
    room.match.leave(id);
    log(`room ${room.code}: player ${id} left (${room.clients.size}/2)`);
    if (room.clients.size === 0) rooms.delete(room.code);
  });

  function fail(msg) { ws.send(JSON.stringify({ t: 'error', msg })); ws.close(); }
});

// match clocks
setInterval(() => { for (const r of rooms.values()) r.match.tick(); }, 50);
// drop dead sockets
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); }
}, 15000);

function log(...a) { console.log(new Date().toISOString().slice(11, 19), ...a); }

server.listen(PORT, () => log(`AKIMBO server on http://localhost:${PORT}  (ws path /ws)`));
