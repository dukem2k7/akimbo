// Dynamic-object lighting in the GoldSrc / RenderWare manner: models take the baked light level
// where they stand (no real-time shadows), and get a GTA III style blob shadow underneath.
import * as THREE from 'three';

const _c = [0, 0, 0];
export function lightModel(av, world) {
  if (!av || !world) return;
  const p = av.root.position;
  world.sampleLight([p.x, p.y + 1.0, p.z], _c);
  const k = 1 / 0.92;
  for (const m of av.materials) m.color.setRGB(Math.pow(_c[0] * k, 2.2), Math.pow(_c[1] * k, 2.2), Math.pow(_c[2] * k, 2.2));
  if (av.weaponMeshObj) av.weaponMeshObj.material.color.setRGB(Math.pow(_c[0] * k, 2.2), Math.pow(_c[1] * k, 2.2), Math.pow(_c[2] * k, 2.2));
}

let blobTex = null;
export function blobShadow(scene, radius = 0.5) {
  if (!blobTex) {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(0,0,0,0.85)'); r.addColorStop(0.55, 'rgba(0,0,0,0.5)'); r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    blobTex = new THREE.CanvasTexture(c);
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, opacity: 0.5, polygonOffset: true, polygonOffsetFactor: -2, fog: true }));
  m.rotation.x = -Math.PI / 2; m.renderOrder = 1;
  scene.add(m);
  return m;
}
