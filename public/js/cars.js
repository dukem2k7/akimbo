// GTA III style parked cars: extruded side profile, env-mapped paint, glass, wheels, snow on top.
import * as THREE from 'three';
import { lightModel } from './lighting.js';

const PAINT = { paint_red: 0x8e1d18, paint_blue: 0x1d3a72, paint_green: 0x2a5236, paint_white: 0xd4d4cc, paint_black: 0x1c1d22, paint_yellow: 0xc0901a };

let env = null;
function envMap() {
  if (env) return env;
  const face = (top) => {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 64);
    if (top === 'up') { gr.addColorStop(0, '#e8eef6'); gr.addColorStop(1, '#c8d0dc'); }
    else if (top === 'down') { gr.addColorStop(0, '#f2f4f8'); gr.addColorStop(1, '#ffffff'); }
    else { gr.addColorStop(0, '#9aa6b8'); gr.addColorStop(0.48, '#dfe5ee'); gr.addColorStop(0.52, '#5c6168'); gr.addColorStop(1, '#f0f2f6'); }
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    if (top === 'side') { g.fillStyle = 'rgba(60,64,72,0.7)'; for (let i = 0; i < 5; i++) g.fillRect(i * 14 + 2, 14 + (i % 3) * 4, 9, 17); }
    return c;
  };
  env = new THREE.CubeTexture([face('side'), face('side'), face('up'), face('down'), face('side'), face('side')]);
  env.needsUpdate = true;
  return env;
}

function bodyShape() {
  const s = new THREE.Shape();
  const P = [[-2.2, 0.32], [-2.22, 0.78], [-2.05, 0.92], [-1.3, 0.96], [-1.0, 1.47], [0.42, 1.5], [0.98, 0.98], [2.05, 0.86], [2.22, 0.68], [2.2, 0.32]];
  s.moveTo(P[0][0], P[0][1]); for (const p of P.slice(1)) s.lineTo(p[0], p[1]); s.closePath();
  // wheel arches
  for (const wx of [-1.38, 1.38]) { const h = new THREE.Path(); h.absarc(wx, 0.32, 0.4, 0, Math.PI, false); h.lineTo(wx - 0.4, 0.32); }
  return s;
}
function glassShape() {
  const s = new THREE.Shape();
  const P = [[-1.22, 0.97], [-0.96, 1.42], [0.4, 1.45], [0.92, 0.99]];
  s.moveTo(P[0][0], P[0][1]); for (const p of P.slice(1)) s.lineTo(p[0], p[1]); s.closePath();
  return s;
}

export function buildCars(scene, map, world) {
  const out = [];
  const glassMat = new THREE.MeshLambertMaterial({ color: 0x2a3644, envMap: envMap(), reflectivity: 0.55, combine: THREE.MixOperation });
  const tyreMat = new THREE.MeshLambertMaterial({ color: 0x151517 });
  const hubMat = new THREE.MeshLambertMaterial({ color: 0x9a9ea4, envMap: envMap(), reflectivity: 0.5, combine: THREE.MixOperation });
  const snowMat = new THREE.MeshLambertMaterial({ map: world.textures.snow, color: 0xffffff });
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfff6dc });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0x9a1410 });
  const W = 1.84;
  const bodyGeo = new THREE.ExtrudeGeometry(bodyShape(), { depth: W, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 1 });
  bodyGeo.translate(0, 0, -W / 2);
  const glassGeo = new THREE.ExtrudeGeometry(glassShape(), { depth: W - 0.12, bevelEnabled: false }); glassGeo.translate(0, 0.005, -(W - 0.12) / 2);
  const glassGeo2 = new THREE.ExtrudeGeometry(glassShape(), { depth: W + 0.1, bevelEnabled: false }); glassGeo2.scale(0.92, 1, 1); glassGeo2.translate(-0.02, 0.03, -(W + 0.1) / 2);
  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 12); wheelGeo.rotateX(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.26, 8); hubGeo.rotateX(Math.PI / 2);
  for (const c of map.cars) {
    const g = new THREE.Group();
    const paint = new THREE.MeshLambertMaterial({ color: PAINT[c.paint] ?? 0x888888, envMap: envMap(), reflectivity: 0.16, combine: THREE.MixOperation });
    g.add(new THREE.Mesh(bodyGeo, paint));
    g.add(new THREE.Mesh(glassGeo2, glassMat));
    for (const wx of [-1.38, 1.38]) for (const wz of [-0.86, 0.86]) {
      const w = new THREE.Mesh(wheelGeo, tyreMat); w.position.set(wx, 0.34, wz); g.add(w);
      const h = new THREE.Mesh(hubGeo, hubMat); h.position.set(wx, 0.34, wz); g.add(h);
    }
    for (const z of [-0.62, 0.62]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.3), headMat); hl.position.set(2.22, 0.72, z); g.add(hl);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.34), tailMat); tl.position.set(-2.22, 0.76, z); g.add(tl);
    }
    // snow drifts on roof, bonnet and boot
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.1, W - 0.12), snowMat); roof.position.set(-0.29, 1.53, 0); g.add(roof);
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.06, W - 0.3), snowMat); hood.position.set(1.5, 0.92, 0); hood.rotation.z = -0.1; g.add(hood);
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.06, W - 0.3), snowMat); boot.position.set(-1.7, 0.97, 0); g.add(boot);
    g.position.set(c.p[0], c.p[1], c.p[2]);
    g.rotation.y = c.alongX ? 0 : Math.PI / 2;
    scene.add(g);
    // prelit: tint every material by the baked light at the car
    const cc = [0, 0, 0]; world.sampleLight([c.p[0], 1.0, c.p[2]], cc);
    const k = (v) => Math.pow(v / 1.35, 2.2); // cars stand in the open: normalise to open-air light
    g.traverse(o => { if (o.isMesh && o.material.isMeshLambertMaterial) { o.material = o.material.clone(); o.material.color.multiply(new THREE.Color(k(cc[0]), k(cc[1]), k(cc[2]))); } });
    out.push(g);
  }
  return out;
}
