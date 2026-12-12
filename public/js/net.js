// Transports. Both expose: send(msg), onMessage = fn(msg), close(), ping (ms)
import { Match } from '../shared/match.js';
import { PROTOCOL_VERSION } from '../shared/constants.js';

// In-browser "server" for bot matches: runs the same Match code the Node server runs.
export class LocalHub {
  constructor({ physics, map, roundsToWin }) {
    this.clients = new Map();
    this.match = new Match({
      physics, map, roundsToWin,
      send: (id, msg) => {
        const c = this.clients.get(id);
        if (c) { const copy = JSON.parse(JSON.stringify(msg)); queueMicrotask(() => c.onMessage?.(copy)); }
      },
    });
    this.timer = setInterval(() => this.match.tick(), 50);
  }
  connect(id, info) {
    const hub = this;
    const client = {
      id, ping: 0, onMessage: null,
      send(msg) { queueMicrotask(() => hub.match.onMessage(id, msg)); },
      close() { hub.match.leave(id); hub.clients.delete(id); },
    };
    this.clients.set(id, client);
    queueMicrotask(() => {
      client.onMessage?.({ t: 'welcome', id, code: 'LOCAL', roundsToWin: this.match.roundsToWin });
      this.match.join(id, info);
    });
    return client;
  }
  destroy() { clearInterval(this.timer); for (const c of [...this.clients.values()]) c.close(); }
}

export function defaultServerUrl() {
  const q = new URLSearchParams(location.search).get('server') || localStorage.getItem('akimbo.server');
  if (q) return q;
  if (location.protocol === 'file:') return 'ws://localhost:8080/ws';
  return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
}

// WebSocket client to the Node room server.
export class WSClient {
  constructor(url, hello) {
    this.onMessage = null; this.onClose = null; this.ping = 0; this.id = null;
    this.ws = new WebSocket(url);
    this.ready = new Promise((res, rej) => {
      this.ws.onopen = () => { this.ws.send(JSON.stringify({ ...hello, t: 'hello', v: PROTOCOL_VERSION })); res(); };
      this.ws.onerror = () => rej(new Error('Could not reach the game server at ' + url));
    });
    this.ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'pong') { this.ping = Math.round(performance.now() - m.ts); return; }
      if (m.t === 'welcome') this.id = m.id;
      this.onMessage?.(m);
    };
    this.ws.onclose = () => { clearInterval(this.pinger); this.onClose?.(); };
    this.pinger = setInterval(() => this.send({ t: 'ping', ts: performance.now() }), 2000);
  }
  send(msg) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(msg)); }
  close() { clearInterval(this.pinger); this.ws.onclose = null; this.ws.close(); }
}
