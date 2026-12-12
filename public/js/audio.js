// Procedural WebAudio sound effects (no audio files needed) with simple 3D panning.
export class Audio {
  constructor() {
    this.ctx = null; this.master = null; this.volume = 0.7;
    this.listener = { x: 0, y: 0, z: 0 };
  }
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.gain.value = this.volume;
    const comp = this.ctx.createDynamicsCompressor();
    this.master.connect(comp); comp.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 2;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.startWind();
  }
  setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = v; }

  setListener(pos, yaw) {
    if (!this.ctx) return;
    const L = this.ctx.listener;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    if (L.positionX) {
      L.positionX.value = pos.x; L.positionY.value = pos.y; L.positionZ.value = pos.z;
      L.forwardX.value = fx; L.forwardY.value = 0; L.forwardZ.value = fz; L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    } else { L.setPosition(pos.x, pos.y, pos.z); L.setOrientation(fx, 0, fz, 0, 1, 0); }
  }

  out(pos) {
    if (!pos) return this.master;
    const p = this.ctx.createPanner();
    p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 3; p.rolloffFactor = 1.1; p.maxDistance = 120;
    if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; } else p.setPosition(pos.x, pos.y, pos.z);
    p.connect(this.master);
    return p;
  }

  noiseBurst(dest, { dur = 0.2, f = 1200, q = 0.8, type = 'bandpass', gain = 0.6, attack = 0.002, sweep = 0 } = {}) {
    const c = this.ctx, t = c.currentTime;
    const s = c.createBufferSource(); s.buffer = this.noise; s.playbackRate.value = 0.8 + Math.random() * 0.4;
    const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(f, t); fl.Q.value = q;
    if (sweep) fl.frequency.exponentialRampToValueAtTime(Math.max(40, f * sweep), t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(fl); fl.connect(g); g.connect(dest);
    s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  tone(dest, { f = 200, f2 = 60, dur = 0.15, type = 'sine', gain = 0.5, delay = 0 } = {}) {
    const c = this.ctx, t = c.currentTime + delay;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
  }

  shot(w, pos) {
    if (!this.ctx) return;
    const o = this.out(pos);
    const P = {
      pistol: [0.18, 1800, 0.55, 150], uzi: [0.11, 2400, 0.45, 180], ak47: [0.22, 1300, 0.65, 110], m16: [0.17, 1700, 0.55, 140],
      shotgun: [0.38, 900, 0.85, 70], sniper: [0.6, 1100, 0.9, 60], rpg: [0.5, 500, 0.7, 50],
    }[w] || [0.15, 1500, 0.5, 120];
    this.noiseBurst(o, { dur: P[0], f: P[1], q: 0.7, gain: P[2], sweep: 0.35 });
    this.tone(o, { f: P[3] * 1.6, f2: P[3] * 0.5, dur: P[0] * 0.8, type: 'triangle', gain: P[2] * 0.8 });
    if (w === 'sniper' || w === 'shotgun') this.noiseBurst(o, { dur: 0.9, f: 400, type: 'lowpass', gain: 0.25, sweep: 0.3 });
  }
  explosion(pos) {
    if (!this.ctx) return;
    const o = this.out(pos);
    this.noiseBurst(o, { dur: 1.6, f: 900, type: 'lowpass', q: 0.5, gain: 1.0, sweep: 0.06, attack: 0.005 });
    this.tone(o, { f: 90, f2: 25, dur: 0.9, gain: 0.9 });
  }
  swing(pos) { if (this.ctx) this.noiseBurst(this.out(pos), { dur: 0.22, f: 700, q: 2, gain: 0.35, sweep: 2.5, attack: 0.08 }); }
  thud(pos) { if (this.ctx) { const o = this.out(pos); this.tone(o, { f: 160, f2: 50, dur: 0.18, gain: 0.8 }); this.noiseBurst(o, { dur: 0.1, f: 500, gain: 0.4 }); } }
  step(pos, loud = 0.25) { if (this.ctx) this.noiseBurst(this.out(pos), { dur: 0.09 + Math.random() * 0.04, f: 2200 + Math.random() * 1500, q: 1.2, gain: loud, type: 'bandpass' }); }
  land(pos) { if (this.ctx) this.noiseBurst(this.out(pos), { dur: 0.18, f: 1200, q: 0.6, gain: 0.45 }); }
  click() { if (this.ctx) this.tone(this.master, { f: 1800, f2: 1500, dur: 0.03, type: 'square', gain: 0.15 }); }
  reload(pos) { if (!this.ctx) return; const o = this.out(pos); this.tone(o, { f: 900, f2: 700, dur: 0.04, type: 'square', gain: 0.18 }); this.tone(o, { f: 600, f2: 500, dur: 0.05, type: 'square', gain: 0.18, delay: 0.35 }); this.tone(o, { f: 1100, f2: 900, dur: 0.04, type: 'square', gain: 0.2, delay: 0.7 }); }
  hitmarker(head) { if (!this.ctx) return; this.tone(this.master, { f: head ? 1900 : 1200, f2: head ? 1700 : 1000, dur: head ? 0.12 : 0.06, type: head ? 'sine' : 'square', gain: head ? 0.35 : 0.15 }); }
  hurt() { if (this.ctx) { this.tone(this.master, { f: 140, f2: 70, dur: 0.2, type: 'sawtooth', gain: 0.25 }); this.noiseBurst(this.master, { dur: 0.12, f: 600, gain: 0.3 }); } }
  pickup() { if (!this.ctx) return; this.tone(this.master, { f: 660, f2: 660, dur: 0.07, type: 'square', gain: 0.15 }); this.tone(this.master, { f: 990, f2: 990, dur: 0.1, type: 'square', gain: 0.15, delay: 0.07 }); }
  beep(hi = false) { if (this.ctx) this.tone(this.master, { f: hi ? 1320 : 880, f2: hi ? 1320 : 880, dur: hi ? 0.35 : 0.12, type: 'square', gain: 0.16 }); }
  flame(pos) { if (this.ctx) this.noiseBurst(this.out(pos), { dur: 0.12, f: 500, q: 0.4, gain: 0.3, type: 'lowpass' }); }
  throwSnd(pos) { if (this.ctx) this.noiseBurst(this.out(pos), { dur: 0.15, f: 1000, q: 1.5, gain: 0.25, sweep: 0.6, attack: 0.03 }); }
  bounce(pos) { if (this.ctx) this.tone(this.out(pos), { f: 420, f2: 300, dur: 0.06, type: 'square', gain: 0.2 }); }
  glass(pos) { if (this.ctx) this.noiseBurst(this.out(pos), { dur: 0.4, f: 5000, q: 3, gain: 0.4 }); }

  startWind() {
    const c = this.ctx;
    const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 420; f.Q.value = 0.6;
    const g = c.createGain(); g.gain.value = 0.06;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.09; const lg = c.createGain(); lg.gain.value = 220;
    lfo.connect(lg); lg.connect(f.frequency);
    const lfo2 = c.createOscillator(); lfo2.frequency.value = 0.05; const lg2 = c.createGain(); lg2.gain.value = 0.03;
    lfo2.connect(lg2); lg2.connect(g.gain);
    s.connect(f); f.connect(g); g.connect(this.master);
    s.start(); lfo.start(); lfo2.start();
  }
}
