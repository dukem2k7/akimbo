// Period-correct output: the scene is rendered at a 1999-2001 resolution (480/600/768 lines) and
// bilinear-upscaled, with optional 16-bit (RGB565, Voodoo-style) dithering and GTA III "trails"
// (frame feedback motion blur). Also handles the scope mask, damage flash and the death fade.
import * as THREE from 'three';

export class Post {
  constructor(renderer) {
    this.renderer = renderer;
    this.lines = 600; this.trails = 0.3; this.bits16 = true;
    const mk = () => new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true });
    this.rt = mk(); this.acc = [mk(), mk()]; this.accI = 0;
    for (const t of [this.rt, ...this.acc]) t.texture.colorSpace = THREE.NoColorSpace; // linear; encoded in the shader
    this.blend = new THREE.ShaderMaterial({
      uniforms: { tCur: { value: null }, tPrev: { value: null }, uK: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D tCur, tPrev; uniform float uK; varying vec2 vUv;
        void main(){ vec3 c = texture2D(tCur, vUv).rgb; vec3 p = texture2D(tPrev, vUv).rgb; gl_FragColor = vec4(mix(c, p, uK), 1.0); }`,
      depthTest: false, depthWrite: false,
    });
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null }, uRes: { value: new THREE.Vector2() }, uBits: { value: 1 },
        uDamage: { value: 0 }, uFlash: { value: 0 }, uScope: { value: 0 }, uLowHp: { value: 0 }, uDead: { value: 0 }, uAspect: { value: 1 },
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        uniform sampler2D tDiffuse; uniform vec2 uRes; uniform float uBits, uDamage, uFlash, uScope, uLowHp, uDead, uAspect;
        varying vec2 vUv;
        float bayer(vec2 p){
          int x = int(mod(p.x, 4.0)), y = int(mod(p.y, 4.0)); int i = x + y * 4;
          float m[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
          for (int k = 0; k < 16; k++) if (k == i) return m[k] / 16.0 - 0.5;
          return 0.0;
        }
        void main(){
          vec3 c = texture2D(tDiffuse, vUv).rgb;
          c = mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
          // death: drain the colour (gta iii style), darken
          c = mix(c, vec3(0.8, 0.1, 0.06), uDamage * 0.35 * (1.0 - uDead));
          vec2 q = vUv - 0.5;
          float edge = smoothstep(0.25, 0.75, length(q * vec2(uAspect, 1.0)) / max(1.0, uAspect * 0.6));
          c = mix(c, vec3(0.55, 0.0, 0.0), uLowHp * edge * 0.6);
          c += uFlash;
          float l = dot(c, vec3(0.299, 0.587, 0.114));
          c = mix(c, vec3(l) * 0.85, uDead);
          if (uScope > 0.5) {
            vec2 sp = q * vec2(uAspect, 1.0); float r = length(sp);
            if (r > 0.45 || abs(sp.x) < 0.0018 || abs(sp.y) < 0.0018) c = vec3(0.0);
          }
          // 16-bit colour: RGB565 with ordered dither (3dfx/TNT era)
          if (uBits > 0.5) {
            float d = bayer(gl_FragCoord.xy);
            c.r = floor(c.r * 31.0 + d + 0.5) / 31.0; c.g = floor(c.g * 63.0 + d + 0.5) / 63.0; c.b = floor(c.b * 31.0 + d + 0.5) / 31.0;
          }
          gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat); this.quad.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.quad);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.pixel = 1;
  }

  setSize(w, h) {
    const lines = this.lines > 0 ? Math.min(h, this.lines) : h;
    this.h = Math.round(lines); this.w = Math.round(lines * w / h);
    this.rt.setSize(this.w, this.h); this.acc[0].setSize(this.w, this.h); this.acc[1].setSize(this.w, this.h);
    this.mat.uniforms.uRes.value.set(this.w, this.h);
    this.mat.uniforms.uAspect.value = w / h;
  }

  render(passes) {
    const r = this.renderer;
    r.setRenderTarget(this.rt); r.autoClear = false; r.clear(true, true, true);
    for (const [scene, cam, clearDepth] of passes) { if (clearDepth) r.clearDepth(); r.render(scene, cam); }
    let src = this.rt.texture;
    if (this.trails > 0.01) {
      const prev = this.acc[this.accI], next = this.acc[1 - this.accI];
      this.blend.uniforms.tCur.value = this.rt.texture; this.blend.uniforms.tPrev.value = prev.texture; this.blend.uniforms.uK.value = this.trails;
      this.quad.material = this.blend; r.setRenderTarget(next); r.render(this.scene, this.cam);
      this.accI = 1 - this.accI; src = next.texture;
    }
    this.quad.material = this.mat;
    this.mat.uniforms.tDiffuse.value = src;
    this.mat.uniforms.uBits.value = this.bits16 ? 1 : 0;
    r.setRenderTarget(null); r.render(this.scene, this.cam);
    r.autoClear = true;
  }
}
