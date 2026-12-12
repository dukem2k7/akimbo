// Particles, tracers, bullet holes, explosions, fire, muzzle flashes.
import * as THREE from 'three';

function spriteTex(kind) {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  if (kind === 'smoke') {
    for (let i = 0; i < 26; i++) {
      const x = 32 + (Math.random() - 0.5) * 26, y = 32 + (Math.random() - 0.5) * 26, r = 8 + Math.random() * 14;
      const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,0.22)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    }
  } else if (kind === 'fire') {
    for (let i = 0; i < 18; i++) {
      const x = 32 + (Math.random() - 0.5) * 22, y = 32 + (Math.random() - 0.5) * 22, r = 6 + Math.random() * 16;
      const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,230,0.6)'); gr.addColorStop(0.4, 'rgba(255,200,90,0.35)'); gr.addColorStop(1, 'rgba(255,90,0,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    }
  } else {
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  }
  const t = new THREE.CanvasTexture(c); return t;
}

class ParticleSystem {
  constructor(scene, max, additive, tex = 'dot') {
    this.max = max; this.n = 0; this.cursor = 0;
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max); this.alpha = new Float32Array(max);
    this.vel = new Float32Array(max * 3); this.life = new Float32Array(max); this.maxLife = new Float32Array(max);
    this.grav = new Float32Array(max); this.drag = new Float32Array(max); this.grow = new Float32Array(max); this.a0 = new Float32Array(max);
    this.rot = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    this.aRot = new THREE.BufferAttribute(this.rot, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('color', this.aCol); g.setAttribute('psize', this.aSize); g.setAttribute('alpha', this.aAlpha); g.setAttribute('rot', this.aRot);
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uScale: { value: 300 }, map: { value: null } }]),
      vertexShader: `attribute vec3 color; attribute float psize; attribute float alpha; attribute float rot; uniform float uScale; varying vec3 vC; varying float vA; varying float vR;
        #include <fog_pars_vertex>
        void main(){ vC = color; vA = alpha; vR = rot; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = psize * uScale / max(0.1, -mvPosition.z);
        #include <fog_vertex>
        }`,
      fragmentShader: `uniform sampler2D map; varying vec3 vC; varying float vA; varying float vR;
        #include <fog_pars_fragment>
        void main(){ vec2 c = gl_PointCoord - 0.5; float cs = cos(vR), sn = sin(vR); c = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs) + 0.5;
        vec4 t = texture2D(map, c); if (t.a < 0.01) discard;
        gl_FragColor = vec4(vC * t.rgb, vA * t.a);
        #include <fog_fragment>
        }`,
    });
    this.mat.uniforms.map.value = spriteTex(tex);
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 3 : 2;
    scene.add(this.points);
  }
  emit(p, v, color, size, life, { grav = 0, drag = 0, grow = 0, alpha = 1 } = {}) {
    const i = this.cursor; this.cursor = (this.cursor + 1) % this.max;
    this.pos.set(p, i * 3); this.vel.set(v, i * 3);
    this.col[i * 3] = color[0]; this.col[i * 3 + 1] = color[1]; this.col[i * 3 + 2] = color[2];
    this.size[i] = size; this.life[i] = life; this.maxLife[i] = life;
    this.grav[i] = grav; this.drag[i] = drag; this.grow[i] = grow; this.a0[i] = alpha; this.alpha[i] = alpha;
    this.rot[i] = Math.random() * 6.28;
  }
  update(dt) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { if (this.alpha[i] !== 0) this.alpha[i] = 0; continue; }
      this.life[i] -= dt;
      const k = Math.max(0, this.life[i] / this.maxLife[i]);
      const dr = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i * 3] *= dr; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * dr - this.grav[i] * dt; this.vel[i * 3 + 2] *= dr;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.size[i] += this.grow[i] * dt;
      this.alpha[i] = this.a0[i] * Math.min(1, k * 2.2);
    }
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aSize.needsUpdate = this.aAlpha.needsUpdate = this.aRot.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.add = new ParticleSystem(scene, 2000, true, 'fire');
    this.norm = new ParticleSystem(scene, 2000, false, 'smoke');
    this.spark = new ParticleSystem(scene, 600, true, 'dot');
    // blood decals
    const bc = document.createElement('canvas'); bc.width = bc.height = 64; const bg = bc.getContext('2d');
    for (let i = 0; i < 14; i++) { const x = 32 + (Math.random() - 0.5) * 30, y = 32 + (Math.random() - 0.5) * 30 + i, r = 3 + Math.random() * 9; bg.fillStyle = `rgba(${90 + Math.random() * 40},0,0,0.85)`; bg.beginPath(); bg.arc(x, y, r, 0, 7); bg.fill(); }
    for (let i = 0; i < 5; i++) { bg.fillStyle = 'rgba(100,0,0,0.8)'; bg.fillRect(20 + Math.random() * 24, 34, 2 + Math.random() * 2, 12 + Math.random() * 18); }
    this.bloodMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(bc), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, fog: true });
    // third-person muzzle flash sprites (cs style)
    const mc = document.createElement('canvas'); mc.width = mc.height = 64; const mg = mc.getContext('2d');
    const grd = mg.createRadialGradient(32, 32, 0, 32, 32, 32); grd.addColorStop(0, 'rgba(255,250,210,1)'); grd.addColorStop(0.3, 'rgba(255,180,60,0.9)'); grd.addColorStop(1, 'rgba(255,120,0,0)');
    mg.fillStyle = grd; mg.beginPath(); for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2, r = i % 2 ? 12 : 32; mg.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r); } mg.fill();
    this.flashMat = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(mc), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    this.flashes = [];
    // tracers
    this.maxT = 96;
    this.tPos = new Float32Array(this.maxT * 6); this.tCol = new Float32Array(this.maxT * 6); this.tLife = new Float32Array(this.maxT); this.tc = 0;
    const tg = new THREE.BufferGeometry();
    this.tgPos = new THREE.BufferAttribute(this.tPos, 3).setUsage(THREE.DynamicDrawUsage);
    this.tgCol = new THREE.BufferAttribute(this.tCol, 3).setUsage(THREE.DynamicDrawUsage);
    tg.setAttribute('position', this.tgPos); tg.setAttribute('color', this.tgCol);
    this.tracers = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
    this.tracers.frustumCulled = false;
    scene.add(this.tracers);
    // bullet holes
    const holeTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 16; const x = c.getContext('2d');
      const g = x.createRadialGradient(8, 8, 0, 8, 8, 8); g.addColorStop(0, 'rgba(10,10,10,1)'); g.addColorStop(0.45, 'rgba(25,22,20,0.9)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.fillRect(0, 0, 16, 16); const t = new THREE.CanvasTexture(c); t.magFilter = THREE.NearestFilter; return t; })();
    this.holeMat = new THREE.MeshBasicMaterial({ map: holeTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    this.scorchMat = new THREE.MeshBasicMaterial({ map: holeTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, opacity: 0.8 });
    this.holes = []; this.holeGeo = new THREE.PlaneGeometry(0.11, 0.11);
    // flash lights
    this.lights = [];
    for (let i = 0; i < 4; i++) { const l = new THREE.PointLight(0xffc070, 0, 10, 2); scene.add(l); this.lights.push({ l, life: 0, max: 1, i0: 0 }); }
    this.fires = [];
    this.shake = 0;
  }

  light(p, color, intensity, dist, life) {
    const s = this.lights.reduce((a, b) => (a.life < b.life ? a : b));
    s.l.position.copy(p); s.l.color.setHex(color); s.l.distance = dist; s.life = life; s.max = life; s.i0 = intensity; s.l.intensity = intensity;
  }

  tracer(a, b, color = [1, 0.85, 0.5]) {
    const i = this.tc; this.tc = (this.tc + 1) % this.maxT;
    this.tPos.set([a.x, a.y, a.z, b.x, b.y, b.z], i * 6);
    this.tCol.set([color[0] * 0.3, color[1] * 0.3, color[2] * 0.3, color[0], color[1], color[2]], i * 6);
    this.tLife[i] = 0.07;
  }

  muzzle(p, dir, big = 1, sprite = true) {
    if (sprite) {
      let f = this.flashes.find(x => x.life <= 0);
      if (!f) { f = { s: new THREE.Sprite(this.flashMat.clone()), life: 0 }; this.scene.add(f.s); this.flashes.push(f); }
      f.s.position.copy(p); f.s.scale.setScalar(0.45 * big); f.s.material.rotation = Math.random() * 6; f.life = 0.05; f.s.visible = true;
    }
    this.light(p, 0xffb060, 5 * big, 7, 0.06);
  }

  impact(p, n, kind = 'world') {
    if (kind === 'blood') {
      for (let i = 0; i < 3; i++) this.norm.emit([p.x, p.y, p.z], [n.x * 0.6 + (Math.random() - 0.5), n.y * 0.6 + Math.random() * 0.6, n.z * 0.6 + (Math.random() - 0.5)], [0.5, 0.03, 0.02], 0.22 + Math.random() * 0.15, 0.45, { grow: 0.5, alpha: 0.9, grav: 2 });
      for (let i = 0; i < 6; i++) this.spark.emit([p.x, p.y, p.z], [(Math.random() - 0.5) * 3, Math.random() * 2.5, (Math.random() - 0.5) * 3], [0.45, 0.02, 0.02], 0.05, 0.5, { grav: 9 });
      return;
    }
    const snow = kind === 'snow';
    // dust/snow puff
    this.norm.emit([p.x + n.x * 0.05, p.y + n.y * 0.05, p.z + n.z * 0.05], [n.x * 0.5, n.y * 0.5 + 0.25, n.z * 0.5], snow ? [1, 1, 1] : [0.72, 0.7, 0.66], snow ? 0.4 : 0.28, 0.7, { grow: 0.9, alpha: 0.7, drag: 2 });
    for (let i = 0; i < (snow ? 6 : 3); i++) this.norm.emit([p.x, p.y, p.z], [n.x * 2 + (Math.random() - 0.5) * 2.5, n.y * 2 + Math.random() * 2, n.z * 2 + (Math.random() - 0.5) * 2.5], snow ? [1, 1, 1] : [0.6, 0.58, 0.55], 0.07, 0.5, { grav: 9, drag: 1 });
    // half-life sparks on hard surfaces
    if (!snow) for (let i = 0; i < 4; i++) {
      const v = [n.x * 3 + (Math.random() - 0.5) * 5, n.y * 3 + Math.random() * 4, n.z * 3 + (Math.random() - 0.5) * 5];
      this.spark.emit([p.x, p.y, p.z], v, [1, 0.8, 0.4], 0.035, 0.25 + Math.random() * 0.2, { grav: 14 });
    }
    this.hole(p, n);
  }

  bloodDecal(p, n) {
    const m = new THREE.Mesh(this.holeGeo, this.bloodMat);
    m.position.set(p.x + n.x * 0.012, p.y + n.y * 0.012, p.z + n.z * 0.012);
    m.lookAt(p.x + n.x, p.y + n.y, p.z + n.z); m.rotateZ(Math.random() * 6.28); m.scale.setScalar(5 + Math.random() * 4);
    this.scene.add(m); this.holes.push(m); if (this.holes.length > 90) this.scene.remove(this.holes.shift());
  }

  hole(p, n) {
    let m;
    if (this.holes.length < 90) { m = new THREE.Mesh(this.holeGeo, this.holeMat); this.scene.add(m); this.holes.push(m); }
    else { m = this.holes.shift(); this.holes.push(m); }
    m.position.set(p.x + n.x * 0.01, p.y + n.y * 0.01, p.z + n.z * 0.01);
    m.lookAt(p.x + n.x, p.y + n.y, p.z + n.z);
    m.rotateZ(Math.random() * 6.28);
    m.scale.setScalar(0.8 + Math.random() * 0.5);
  }

  explosion(p, radius = 4.5) {
    for (let i = 0; i < 34; i++) {
      const d = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.9 - 0.1, Math.random() - 0.5).normalize().multiplyScalar(1.5 + Math.random() * radius * 1.3);
      this.add.emit([p.x, p.y + 0.5, p.z], [d.x, d.y, d.z], [1, 0.6 + Math.random() * 0.3, 0.35], 1.4 + Math.random() * 1.4, 0.45 + Math.random() * 0.35, { drag: 3.8, grow: 2.6 });
    }
    for (let i = 0; i < 30; i++) {
      const d = new THREE.Vector3(Math.random() - 0.5, Math.random() + 0.3, Math.random() - 0.5).normalize().multiplyScalar(6 + Math.random() * 9);
      this.spark.emit([p.x, p.y + 0.3, p.z], [d.x, d.y, d.z], [1, 0.7, 0.3], 0.06, 0.6 + Math.random() * 0.5, { grav: 12, drag: 0.5 });
    }
    for (let i = 0; i < 40; i++) {
      const d = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.7 + 0.1, Math.random() - 0.5).normalize().multiplyScalar(1 + Math.random() * 3);
      this.norm.emit([p.x, p.y + 0.4, p.z], [d.x, d.y, d.z], [0.18, 0.17, 0.17], 1.4 + Math.random() * 1.2, 2.2 + Math.random(), { drag: 1.2, grow: 1.8, alpha: 0.8, grav: -0.8 });
    }
    for (let i = 0; i < 40; i++) {
      const d = new THREE.Vector3(Math.random() - 0.5, Math.random() + 0.4, Math.random() - 0.5).normalize().multiplyScalar(4 + Math.random() * 7);
      this.norm.emit([p.x, p.y + 0.2, p.z], [d.x, d.y, d.z], [0.95, 0.97, 1], 0.08 + Math.random() * 0.1, 1.2, { grav: 12, drag: 0.6 });
    }
    this.light(p.clone().setY(p.y + 1), 0xff8a30, 60, radius * 5, 0.45);
    const s = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.45, 12), this.scorchMat);
    s.rotation.x = -Math.PI / 2; s.position.set(p.x, p.y + 0.03, p.z); this.scene.add(s);
    this.holes.push(s); if (this.holes.length > 90) this.scene.remove(this.holes.shift());
  }

  fireZone(p, r, dur) {
    const l = new THREE.PointLight(0xff7a20, 12, r * 4, 2); l.position.set(p.x, p.y + 0.8, p.z); this.scene.add(l);
    this.fires.push({ p: p.clone(), r, until: performance.now() / 1000 + dur, l });
  }

  flame(p, dir, owner = 1) {
    for (let i = 0; i < 3; i++) {
      const s = 7 + Math.random() * 4;
      const v = [dir.x * s + (Math.random() - 0.5) * 1.6, dir.y * s + (Math.random() - 0.5) * 1.6 + 0.5, dir.z * s + (Math.random() - 0.5) * 1.6];
      this.add.emit([p.x, p.y, p.z], v, [1, 0.5 + Math.random() * 0.3, 0.15], 0.15, 0.55 + Math.random() * 0.2, { drag: 1.6, grow: 1.4, grav: -1.5 });
    }
    if (Math.random() < 0.3) this.light(p, 0xff8030, 8, 8, 0.1);
  }

  smokeTrail(p) { this.norm.emit([p.x, p.y, p.z], [(Math.random() - 0.5) * 0.4, 0.3, (Math.random() - 0.5) * 0.4], [0.7, 0.7, 0.72], 0.25, 0.9, { grow: 0.9, alpha: 0.5 }); this.add.emit([p.x, p.y, p.z], [0, 0, 0], [1, 0.6, 0.2], 0.2, 0.06); }

  update(dt) {
    const t = performance.now() / 1000;
    this.add.update(dt); this.norm.update(dt); this.spark.update(dt);
    for (const f of this.flashes) { if (f.life > 0) { f.life -= dt; if (f.life <= 0) f.s.visible = false; } }
    for (let i = 0; i < this.maxT; i++) {
      if (this.tLife[i] <= 0) continue;
      this.tLife[i] -= dt;
      if (this.tLife[i] <= 0) this.tCol.fill(0, i * 6, i * 6 + 6);
      else for (let k = 0; k < 6; k++) this.tCol[i * 6 + k] *= 0.82;
    }
    this.tgPos.needsUpdate = this.tgCol.needsUpdate = true;
    for (const s of this.lights) {
      if (s.life <= 0) { s.l.intensity = 0; continue; }
      s.life -= dt; s.l.intensity = s.i0 * Math.max(0, s.life / s.max);
    }
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      if (t > f.until) { this.scene.remove(f.l); this.fires.splice(i, 1); continue; }
      f.l.intensity = 10 + Math.sin(t * 23) * 3 + Math.random() * 3;
      for (let k = 0; k < 3; k++) {
        const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * f.r;
        this.add.emit([f.p.x + Math.cos(a) * r, f.p.y + 0.1, f.p.z + Math.sin(a) * r], [0, 1.5 + Math.random() * 2, 0], [1, 0.45 + Math.random() * 0.3, 0.1], 0.35 + Math.random() * 0.3, 0.5 + Math.random() * 0.3, { grow: -0.3, drag: 0.5 });
      }
      if (Math.random() < 0.3) this.norm.emit([f.p.x + (Math.random() - 0.5) * f.r, f.p.y + 1.2, f.p.z + (Math.random() - 0.5) * f.r], [0, 1.2, 0], [0.2, 0.2, 0.2], 0.6, 1.8, { grow: 1, alpha: 0.4 });
    }
  }

  setScale(s) { this.add.mat.uniforms.uScale.value = s; this.norm.mat.uniforms.uScale.value = s; this.spark.mat.uniforms.uScale.value = s; }

  clearRound() {
    for (const f of this.fires) this.scene.remove(f.l);
    this.fires = [];
  }
}
