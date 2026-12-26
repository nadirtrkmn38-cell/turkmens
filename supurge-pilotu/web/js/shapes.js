// Basit parçalardan (kutu, silindir, küre) tek bir renkli geometri kuran yardımcı.
// Her eşya tek ağ olur; telefonlarda çizim yükü düşük kalır.

import * as THREE from '../vendor/three/three.module.min.js';

const cache = new Map();

/** Kenarları yuvarlatılmış kutu; tabanı y=0'da, ortası x=z=0'da. */
function roundedBox(w, h, d, r) {
  const key = [w, h, d, r].map((v) => v.toFixed(3)).join();
  if (cache.has(key)) return cache.get(key);
  r = Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001);
  let g;
  if (r < 0.004) {
    g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    g.translate(0, h / 2, 0);
  } else {
    const x = w / 2 - r;
    const z = d / 2 - r;
    const s = new THREE.Shape();
    s.moveTo(-x, -z - r);
    s.lineTo(x, -z - r);
    s.absarc(x, -z, r, -Math.PI / 2, 0);
    s.lineTo(x + r, z);
    s.absarc(x, z, r, 0, Math.PI / 2);
    s.lineTo(-x, z + r);
    s.absarc(-x, z, r, Math.PI / 2, Math.PI);
    s.lineTo(-x - r, -z);
    s.absarc(-x, -z, r, Math.PI, Math.PI * 1.5);
    const b = r * 0.8;
    g = new THREE.ExtrudeGeometry(s, {
      depth: h - 2 * b,
      bevelThickness: b,
      bevelSize: b,
      bevelOffset: -b,
      bevelSegments: 2,
      curveSegments: 3,
    });
    if (g.index) g = g.toNonIndexed();
    g.rotateX(-Math.PI / 2);
    g.translate(0, b, 0);
  }
  cache.set(key, g);
  return g;
}

export class Shape {
  constructor() {
    this.parts = [];
  }

  /** Hazır geometriyi yerine koyar. rot: [x, y, z] radyan. */
  add(geometry, color, [x, y, z], rot = null) {
    this.parts.push({ geometry, color: new THREE.Color(color), at: [x, y, z], rot });
    return this;
  }

  /** x: öne doğru, y: taban yüksekliği, z: yana doğru. */
  box(x, y, z, w, h, d, color, r = 0.02, rot = null) {
    return this.add(roundedBox(w, h, d, r), color, [x, y, z], rot);
  }

  cyl(x, y, z, radius, h, color, top = radius, sides = 20) {
    const g = new THREE.CylinderGeometry(top, radius, h, sides).toNonIndexed();
    g.translate(0, h / 2, 0);
    return this.add(g, color, [x, y, z]);
  }

  ball(x, y, z, r, color, squash = [1, 1, 1]) {
    const g = new THREE.SphereGeometry(r, 14, 10).toNonIndexed();
    g.scale(...squash);
    return this.add(g, color, [x, y, z]);
  }

  build() {
    let count = 0;
    for (const p of this.parts) count += p.geometry.attributes.position.count;
    const position = new Float32Array(count * 3);
    const normal = new Float32Array(count * 3);
    const color = new Float32Array(count * 3);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    let o = 0;
    for (const { geometry, color: c, at, rot } of this.parts) {
      q.setFromEuler(new THREE.Euler(...(rot || [0, 0, 0])));
      m.compose(new THREE.Vector3(...at), q, new THREE.Vector3(1, 1, 1));
      const p = geometry.attributes.position;
      const n = geometry.attributes.normal;
      for (let i = 0; i < p.count; i++, o += 3) {
        v.fromBufferAttribute(p, i).applyMatrix4(m).toArray(position, o);
        v.fromBufferAttribute(n, i).applyQuaternion(q).toArray(normal, o);
        color[o] = c.r;
        color[o + 1] = c.g;
        color[o + 2] = c.b;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    g.setAttribute('color', new THREE.BufferAttribute(color, 3));
    return g;
  }
}
