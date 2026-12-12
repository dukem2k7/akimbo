// HUD: counter-strike beta bottom bar, crosshair, kill feed, scoreboard and weapon selection;
// gta iii top-right cluster, help box, radar and big outlined messages.
import { WEAPONS } from '../shared/constants.js';

const $ = (id) => document.getElementById(id);
const icon = (w) => `assets/icons/${WEAPONS[w]?.icon || 'pistol'}.png`;
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class HUD {
  constructor() {
    this.el = $('hud');
    this.t = {}; this.lastKey = ''; this.lastWeapon = null;
    this.hp = 100; this.money = 0; this.moneyShown = 0;
    this.clockMin = 14 * 60; // gta iii world clock: afternoon, one game minute every few seconds
  }
  show(v) { this.el.classList.toggle('hidden', !v); }
  timer(name, dur, off) { this.t[name] = { left: dur, off }; }

  // gta iii health: heart + number, flashes when hit, keeps flashing when low
  setHP(hp) {
    const h = $('gta-health');
    if (hp < this.hp) { h.classList.remove('flash'); void h.offsetWidth; h.classList.add('flash'); }
    this.hp = hp;
    $('hp-num').textContent = Math.max(0, Math.ceil(hp));
    h.classList.toggle('low', hp > 0 && hp <= 25);
  }
  // gta iii money rolls up to the new total
  setMoney(n, instant = false) { this.money = Math.max(0, Math.floor(n)); if (instant) this.moneyShown = this.money; }

  setWeapon(sh) {
    const w = sh.current; if (!w) return;
    const W = WEAPONS[w], a = sh.ammo[w] || { mag: 0, reserve: 0 };
    const key = w + a.mag + '/' + a.reserve + sh.slots.join();
    if (key === this.lastKey) return;
    this.lastKey = key;
    $('wicon').src = icon(w);
    const melee = W.kind === 'melee', single = W.slot === 3 || W.kind === 'flame';
    $('gta-ammo').textContent = melee ? '' : single ? String(a.mag) : `${a.mag}-${a.reserve}`;
    if (w !== this.lastWeapon) { const first = this.lastWeapon === null; this.lastWeapon = w; if (!first) this.weaponSelect(sh); }
  }

  // half-life slot columns while switching
  weaponSelect(sh) {
    const el = $('wsel'); el.innerHTML = '';
    sh.slots.forEach((s, i) => {
      const col = document.createElement('div'); col.className = 'slot';
      col.innerHTML = `<div class="num">${i + 1}</div>` + (s ? `<div class="it ${s === sh.current ? 'on' : ''}"><img src="${icon(s)}" alt=""></div>` : '');
      el.appendChild(col);
    });
    el.classList.remove('hidden'); $('helpbox').classList.add('hidden');
    this.timer('wsel', 1.4, () => el.classList.add('hidden'));
  }

  setNames(me, them) { this.names = [me, them]; }
  setScore(mine, theirs, target) { $('ctr-score').textContent = `${mine} - ${theirs}`; this.target = target; }
  setTimer(sec) {
    const s = Math.max(0, Math.ceil(sec));
    $('ctr-time').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    $('ctr-time').parentElement.classList.toggle('urgent', s <= 10);
  }

  // gta iii big message: 'win' gold, 'lose' red, '' white
  center(big, sub = '', dur = 2, cls = '') {
    $('gtabig-main').textContent = big; $('gtabig-sub').textContent = sub;
    $('gtabig-main').className = cls === 'lose' ? 'red' : cls === 'win' ? '' : 'white';
    this.timer('big', dur, () => { $('gtabig-main').textContent = ''; $('gtabig-sub').textContent = ''; });
  }
  centerPrint(text, dur = 2) { $('centerprint').textContent = text; this.timer('cp', dur, () => ($('centerprint').textContent = '')); }
  title(text, dur = 2.5) { const t = $('gtatitle'); t.textContent = text; t.classList.add('on'); this.timer('title', dur, () => t.classList.remove('on')); }
  help(text, dur = 5) {
    const h = $('helpbox'); h.textContent = text; h.classList.remove('hidden'); $('wsel').classList.add('hidden');
    this.timer('help', dur, () => h.classList.add('hidden'));
  }

  hitmarker(head) { const h = $('hitmarker'); h.classList.toggle('head', !!head); h.classList.add('on'); this.timer('hit', 0.1, () => h.classList.remove('on')); }

  // angle: 0 = in front, +pi/2 = to the right
  damageFrom(angle) {
    const a = Math.atan2(Math.sin(angle), Math.cos(angle));
    const which = Math.abs(a) < Math.PI / 4 ? 'pt' : Math.abs(a) > Math.PI * 3 / 4 ? 'pb' : a > 0 ? 'pr' : 'pl';
    const el = document.querySelector('#pain .' + which); el.classList.add('on');
    this.timer('pain' + which, 0.2, () => el.classList.remove('on'));
  }

  crosshair(gap, scoped) { const c = $('crosshair'); c.style.setProperty('--gap', `${Math.round(gap)}px`); c.classList.toggle('scoped', scoped); }
  spectate(text) { const s = $('spectate'); s.classList.toggle('hidden', !text); s.textContent = text || ''; }

  scoreboard(show, rows) {
    $('scoreboard').classList.toggle('hidden', !show);
    if (!show) return;
    $('sb-target').textContent = this.target ?? 5;
    $('sb-table').innerHTML = '<tr><th>name</th><th>model</th><th class="r">rounds</th><th class="r">kills</th><th class="r">deaths</th><th class="r">latency</th></tr>' +
      rows.map(r => `<tr class="${r.me ? 'me' : 'them'}"><td>${esc(r.name)}</td><td>${r.skin}</td><td class="r">${r.score}</td><td class="r">${r.kills ?? 0}</td><td class="r">${r.deaths ?? 0}</td><td class="r">${r.ping ?? 0}</td></tr>`).join('');
  }

  update() {
    const now = performance.now() / 1000, dt = Math.min(0.5, now - (this.lastT ?? now)); this.lastT = now; // wall clock, not game time
    for (const [k, t] of Object.entries(this.t)) { t.left -= dt; if (t.left <= 0) { delete this.t[k]; t.off?.(); } }
    // money roll-up
    if (this.moneyShown !== this.money) {
      const step = Math.max(1, Math.ceil(Math.abs(this.money - this.moneyShown) * Math.min(1, dt * 6)));
      this.moneyShown += Math.sign(this.money - this.moneyShown) * Math.min(step, Math.abs(this.money - this.moneyShown));
    }
    $('gta-money').textContent = '$' + String(this.moneyShown).padStart(8, '0');
    // world clock
    this.clockMin = (this.clockMin + dt / 5) % 1440;
    const m = Math.floor(this.clockMin);
    $('gta-clock').textContent = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }
}

// ------------------------------------------------------------------ gta iii radar
export class Radar {
  constructor(canvas, map) {
    this.c = canvas; this.g = canvas.getContext('2d');
    const S = 4, R = 46; // px per metre, half-extent in metres
    this.S = S; this.R = R;
    const img = document.createElement('canvas'); img.width = img.height = R * 2 * S;
    const g = img.getContext('2d');
    const X = (x) => (x + R) * S;
    g.fillStyle = '#56606a'; g.fillRect(0, 0, img.width, img.height);       // outer
    const boxes = map.boxes.filter(b => !b.decor && b.m !== 'clip');
    const draw = (filter, col) => { g.fillStyle = col; for (const b of boxes.filter(filter)) g.fillRect(X(b.b[0]), X(b.b[2]), (b.b[3] - b.b[0]) * S, (b.b[5] - b.b[2]) * S); };
    draw(b => b.m === 'road', '#8a929a');                                        // streets
    draw(b => b.m === 'stone' && b.b[4] < 0.3, '#a9b2ba');                       // pavements / blocks
    draw(b => b.b[4] - b.b[1] > 0.3 && b.b[4] - b.b[1] < 2.0 && b.m !== 'fence', '#7a828a');
    draw(b => b.b[4] - b.b[1] >= 2.0 && b.m !== 'fence' && b.m !== 'bark', '#2c3238'); // buildings and containers
    draw(b => b.m === 'fence', '#3c444c');
    this.img = img;
  }
  draw(me, yaw, blips) {
    const g = this.g, W = this.c.width, H = this.c.height, r = W / 2 - 6, k = 2.1;
    g.clearRect(0, 0, W, H);
    g.save();
    g.beginPath(); g.arc(W / 2, H / 2, r, 0, Math.PI * 2); g.clip();
    g.translate(W / 2, H / 2); g.rotate(yaw);
    g.globalAlpha = 0.85;
    const s = k / this.S;
    g.drawImage(this.img, (-me[0] - this.R) * k, (-me[2] - this.R) * k, this.img.width * s, this.img.height * s);
    g.globalAlpha = 1;
    for (const b of blips) {
      let x = (b.p[0] - me[0]) * k, y = (b.p[2] - me[2]) * k;
      const d = Math.hypot(x, y); if (d > r - 5) { x *= (r - 5) / d; y *= (r - 5) / d; }
      g.save(); g.translate(x, y); g.rotate(-yaw);
      g.fillStyle = b.c; g.strokeStyle = '#000'; g.lineWidth = 1.5;
      if (b.kind === 'enemy') {
        const dy = (b.p[1] - me[1]);
        g.beginPath();
        if (dy > 2) { g.moveTo(0, -6); g.lineTo(6, 4); g.lineTo(-6, 4); } else if (dy < -2) { g.moveTo(0, 6); g.lineTo(6, -4); g.lineTo(-6, -4); } else g.rect(-5, -5, 10, 10);
        g.closePath(); g.fill(); g.stroke();
      } else { g.beginPath(); g.rect(-3, -3, 6, 6); g.fill(); g.stroke(); }
      g.restore();
    }
    g.restore();
    // ring + north
    g.strokeStyle = 'rgba(0,0,0,0.85)'; g.lineWidth = 5; g.beginPath(); g.arc(W / 2, H / 2, r, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 1.5; g.beginPath(); g.arc(W / 2, H / 2, r - 3, 0, Math.PI * 2); g.stroke();
    const na = -Math.PI / 2 + yaw;
    const nx = W / 2 + Math.cos(na) * (r - 2), ny = H / 2 + Math.sin(na) * (r - 2);
    g.fillStyle = '#000'; g.beginPath(); g.arc(nx, ny, 9, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; g.font = 'bold 13px "Trebuchet MS", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('n', nx, ny + 1);
    // player arrow
    g.save(); g.translate(W / 2, H / 2);
    g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, -8); g.lineTo(6, 7); g.lineTo(0, 3); g.lineTo(-6, 7); g.closePath(); g.stroke(); g.fill();
    g.restore();
  }
}
