// Katalogdaki eşyaların 3D şekilleri. Eşyanın önü +x yönüne bakar, tabanı y=0'dadır.

import * as THREE from '../vendor/three/three.module.min.js';
import { CATALOG } from './catalog.js';
import { Shape } from './shapes.js';

const C = {
  teal: '#1f7a75',
  tealLight: '#2c918a',
  red: '#c41e3a',
  honey: '#e6a64c',
  oak: '#c68f56',
  walnut: '#7d5233',
  cream: '#f3e9d6',
  white: '#fbfaf6',
  grey: '#c9ccca',
  dark: '#2b3433',
  black: '#161b1b',
  leaf: '#3f8f4f',
  leafDark: '#2f7341',
  clay: '#c9693f',
  sky: '#8fc4dd',
  pink: '#eba9a0',
};

const BOOKS = [C.red, C.honey, C.teal, C.cream, '#3d5a80', C.clay, C.pink, C.dark];

function legs(s, w, d, h, t, color, inset = 0.02) {
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) s.box(x * (d / 2 - t / 2 - inset), 0, z * (w / 2 - t / 2 - inset), t, h, t, color, 0.008);
  }
}

function bed(s, w, d, cover, coverLight, pillows) {
  legs(s, w, d, 0.16, 0.08, C.walnut);
  s.box(0, 0.15, 0, d, 0.13, w, C.oak, 0.02);
  s.box(-d / 2 + 0.04, 0.15, 0, 0.08, 0.78, w + 0.04, C.oak, 0.03);
  s.box(0.03, 0.26, 0, d - 0.12, 0.2, w - 0.08, C.white, 0.06);
  s.box(0.27, 0.31, 0, d - 0.62, 0.19, w - 0.02, cover, 0.07);
  s.box(-0.36 * d + 0.36, 0.48, 0, 0.3, 0.045, w - 0.01, coverLight, 0.02);
  for (let i = 0; i < pillows; i++) {
    const z = pillows === 1 ? 0 : (i - 0.5) * w * 0.46;
    s.box(-d / 2 + 0.33, 0.44, z, 0.38, 0.14, w * (pillows === 1 ? 0.62 : 0.4), C.white, 0.06);
  }
}

const BUILD = {
  sofa(s) {
    s.box(0, 0.1, 0, 0.88, 0.22, 2.08, C.teal, 0.05);
    s.box(-0.35, 0.22, 0, 0.2, 0.56, 2.08, C.teal, 0.08);
    for (const z of [-1, 1]) {
      s.box(0.02, 0.18, z * 0.95, 0.86, 0.4, 0.19, C.teal, 0.08);
      s.box(0.1, 0.3, z * 0.425, 0.68, 0.17, 0.83, C.tealLight, 0.06);
      s.box(-0.2, 0.42, z * 0.425, 0.18, 0.36, 0.78, C.tealLight, 0.07, [0, 0, 0.14]);
    }
    s.box(-0.02, 0.45, 0.62, 0.13, 0.36, 0.36, C.honey, 0.06, [0, 0.2, 0.3]);
    s.box(-0.02, 0.45, -0.64, 0.13, 0.36, 0.36, C.red, 0.06, [0, -0.25, 0.3]);
    for (const x of [-0.36, 0.36]) for (const z of [-0.95, 0.95]) s.cyl(x, 0, z, 0.02, 0.11, C.walnut);
  },
  armchair(s) {
    for (const x of [-0.28, 0.3]) for (const z of [-0.3, 0.3]) s.cyl(x, 0, z, 0.018, 0.16, C.walnut);
    s.box(0.02, 0.14, 0, 0.72, 0.2, 0.74, C.honey, 0.06);
    s.box(0.06, 0.31, 0, 0.6, 0.13, 0.52, '#edb765', 0.05);
    s.box(-0.32, 0.26, 0, 0.16, 0.58, 0.76, C.honey, 0.07, [0, 0, 0.12]);
    for (const z of [-0.34, 0.34]) s.box(0, 0.26, z, 0.62, 0.26, 0.12, C.honey, 0.05);
  },
  coffee(s) {
    legs(s, 1.05, 0.6, 0.36, 0.045, C.walnut, 0.04);
    s.box(0, 0.35, 0, 0.6, 0.045, 1.05, C.oak, 0.02);
    s.box(0.05, 0.395, 0.22, 0.2, 0.025, 0.28, C.red, 0.004, [0, 0.3, 0]);
    s.box(0.05, 0.42, 0.21, 0.17, 0.02, 0.25, C.cream, 0.004, [0, 0.1, 0]);
    s.cyl(-0.08, 0.395, -0.25, 0.035, 0.07, C.white, 0.042);
  },
  tv(s) {
    s.box(0, 0.06, 0, 0.38, 0.38, 1.8, C.oak, 0.02);
    for (const z of [-0.6, 0, 0.6]) s.box(0.186, 0.1, z, 0.02, 0.3, 0.56, '#d9a56c', 0.008);
    s.box(0, 0, 0, 0.3, 0.07, 1.7, C.dark, 0.005);
    s.box(-0.03, 0.44, 0, 0.16, 0.02, 0.4, C.black, 0.005);
    s.box(-0.03, 0.46, 0, 0.035, 0.08, 0.08, C.black, 0.005);
    s.box(-0.03, 0.52, 0, 0.04, 0.68, 1.2, C.black, 0.01);
    s.box(-0.006, 0.545, 0, 0.006, 0.63, 1.15, '#2d5560', 0.001);
    s.box(0.02, 0.44, 0.74, 0.12, 0.16, 0.12, C.cream, 0.02);
  },
  table(s) {
    legs(s, 1.4, 0.85, 0.71, 0.06, C.oak, 0.03);
    s.box(0, 0.7, 0, 0.85, 0.045, 1.4, C.oak, 0.02);
    s.cyl(0, 0.745, 0, 0.13, 0.06, C.white, 0.17);
    s.ball(0.05, 0.81, 0.03, 0.045, C.red);
    s.ball(-0.05, 0.81, 0.02, 0.045, C.honey);
    s.ball(0, 0.81, -0.06, 0.045, '#9dbb4a');
  },
  chair(s) {
    legs(s, 0.42, 0.42, 0.44, 0.03, C.walnut, 0.01);
    s.box(0, 0.43, 0, 0.44, 0.04, 0.43, C.cream, 0.018);
    for (const z of [-0.18, 0.18]) s.box(-0.2, 0.44, z, 0.03, 0.42, 0.03, C.walnut, 0.008);
    s.box(-0.2, 0.66, 0, 0.03, 0.19, 0.42, C.cream, 0.014);
  },
  bed: (s) => bed(s, 1.65, 2.1, C.red, '#dd6b75', 2),
  singleBed: (s) => bed(s, 0.98, 2.02, C.sky, C.honey, 1),
  nightstand(s) {
    s.box(0, 0.08, 0, 0.38, 0.4, 0.45, C.oak, 0.02);
    s.box(0.186, 0.29, 0, 0.012, 0.15, 0.39, '#d9a56c', 0.005);
    s.box(0.186, 0.11, 0, 0.012, 0.15, 0.39, '#d9a56c', 0.005);
    s.box(0, 0, 0, 0.3, 0.09, 0.36, C.walnut, 0.005);
    s.cyl(-0.02, 0.48, 0, 0.05, 0.16, C.clay, 0.02);
    s.cyl(-0.02, 0.62, 0, 0.11, 0.15, C.cream, 0.075);
  },
  wardrobe(s) {
    s.box(0, 0, 0, 0.58, 2.1, 1.8, C.cream, 0.02);
    for (const z of [-0.6, 0, 0.6]) {
      s.box(0.292, 0.07, z, 0.018, 1.98, 0.585, C.white, 0.008);
      s.box(0.31, 0.95, z + (z > 0.3 ? -0.24 : 0.24), 0.02, 0.26, 0.018, C.walnut, 0.006);
    }
  },
  bookcase(s) {
    const H = 1.7;
    for (const z of [-0.685, 0.685]) s.box(0, 0, z, 0.32, H, 0.03, C.oak, 0.004);
    s.box(-0.15, 0, 0, 0.015, H, 1.4, '#b07b46', 0.003);
    let n = 0;
    for (let row = 0; row <= 5; row++) {
      const y = 0.05 + row * 0.324;
      s.box(0, y, 0, 0.32, 0.028, 1.36, C.oak, 0.004);
      if (row === 5) break;
      let z = -0.64;
      while (z < 0.6) {
        n++;
        if (n % 9 === 0) {
          s.cyl(0.02, y + 0.028, z + 0.07, 0.045, 0.12, C.clay, 0.06);
          z += 0.17;
          continue;
        }
        const t = 0.028 + ((n * 37) % 23) / 900;
        s.box(0, y + 0.028, z + t / 2, 0.2, 0.19 + ((n * 53) % 17) / 220, t, BOOKS[(n * 5) % BOOKS.length], 0.003);
        z += t + (n % 13 === 0 ? 0.16 : 0.004);
      }
    }
  },
  sideboard(s) {
    s.box(0, 0.14, 0, 0.34, 0.6, 1.2, C.teal, 0.02);
    for (const z of [-0.29, 0.29]) {
      s.box(0.166, 0.18, z, 0.014, 0.52, 0.55, C.tealLight, 0.006);
      s.ball(0.185, 0.45, z * 0.25, 0.014, C.honey);
    }
    legs(s, 1.2, 0.34, 0.15, 0.03, C.walnut, 0.03);
    s.cyl(0, 0.74, 0.38, 0.05, 0.18, C.white, 0.07);
    s.box(-0.02, 0.74, -0.3, 0.2, 0.03, 0.3, C.red, 0.006, [0, 0.2, 0]);
  },
  desk(s) {
    legs(s, 1.35, 0.65, 0.7, 0.045, C.dark, 0.02);
    s.box(0, 0.7, 0, 0.65, 0.04, 1.35, C.oak, 0.014);
    s.box(-0.2, 0.74, 0, 0.16, 0.012, 0.24, C.dark, 0.004);
    s.box(-0.21, 0.75, 0, 0.02, 0.12, 0.04, C.dark, 0.004);
    s.box(-0.2, 0.86, 0, 0.025, 0.36, 0.62, C.black, 0.01);
    s.box(-0.184, 0.875, 0, 0.004, 0.33, 0.59, '#2f8f97', 0.001);
    s.box(0.12, 0.74, 0, 0.13, 0.015, 0.42, C.white, 0.005);
    s.cyl(-0.12, 0.74, 0.52, 0.06, 0.012, C.red);
    s.cyl(-0.12, 0.75, 0.52, 0.01, 0.3, C.red);
    s.cyl(-0.12, 1.03, 0.52, 0.09, 0.1, C.red, 0.03);
  },
  officeChair(s) {
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5;
      s.box(Math.cos(a) * 0.13, 0.045, Math.sin(a) * 0.13, 0.26, 0.025, 0.035, C.dark, 0.006, [0, -a, 0]);
      s.ball(Math.cos(a) * 0.25, 0.028, Math.sin(a) * 0.25, 0.028, C.black);
    }
    s.cyl(0, 0.06, 0, 0.025, 0.36, C.grey);
    s.box(0.01, 0.42, 0, 0.48, 0.09, 0.48, C.dark, 0.04);
    s.box(-0.25, 0.54, 0, 0.07, 0.48, 0.44, C.dark, 0.03, [0, 0, 0.12]);
  },
  counter(s) {
    s.box(-0.02, 0, 0, 0.5, 0.1, 2.68, C.dark, 0.004);
    s.box(0, 0.1, 0, 0.58, 0.76, 2.7, C.cream, 0.008);
    s.box(0.01, 0.86, 0, 0.62, 0.04, 2.7, '#5d6b69', 0.008);
    for (let i = 0; i < 5; i++) {
      const z = -1.08 + i * 0.54;
      s.box(0.292, 0.13, z, 0.014, 0.52, 0.52, i === 3 ? C.dark : C.tealLight, 0.006);
      s.box(0.292, 0.67, z, 0.014, 0.16, 0.52, i === 3 ? C.black : C.tealLight, 0.006);
      s.box(0.306, 0.61, z, 0.018, 0.016, 0.24, C.grey, 0.005);
    }
    s.box(0, 0.895, 0.54, 0.46, 0.012, 0.54, C.black, 0.006);
    for (const x of [-0.11, 0.11]) for (const z of [0.42, 0.66]) s.cyl(x, 0.905, z, 0.075, 0.008, '#45504e');
    s.box(0, 0.892, -0.6, 0.36, 0.012, 0.56, C.grey, 0.006);
    s.cyl(-0.2, 0.9, -0.6, 0.014, 0.24, C.grey);
    s.box(-0.12, 1.12, -0.6, 0.18, 0.02, 0.024, C.grey, 0.008);
    s.cyl(-0.1, 0.9, 1.08, 0.07, 0.17, C.red, 0.06);
    s.cyl(-0.1, 0.905, 0.42, 0.085, 0.1, C.honey);
  },
  fridge(s) {
    s.box(0, 0.03, 0, 0.66, 1.82, 0.68, '#e9eceb', 0.03);
    s.box(0.32, 0.06, 0, 0.03, 0.66, 0.66, C.white, 0.014);
    s.box(0.32, 0.74, 0, 0.03, 1.09, 0.66, C.white, 0.014);
    for (const [y, h] of [[0.5, 0.2], [0.8, 0.4]]) s.box(0.352, y, 0.27, 0.02, h, 0.022, C.grey, 0.008);
    s.box(0.337, 1.4, -0.12, 0.006, 0.1, 0.08, C.red, 0.002);
    s.box(0.337, 1.25, 0.02, 0.006, 0.08, 0.1, C.honey, 0.002);
  },
  stool(s) {
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      s.cyl(Math.cos(a) * 0.12, 0, Math.sin(a) * 0.12, 0.014, 0.43, C.walnut);
    }
    s.cyl(0, 0.42, 0, 0.17, 0.045, C.red, 0.18, 26);
  },
  tub(s) {
    s.box(0, 0, 0, 0.75, 0.56, 1.7, C.white, 0.09);
    s.box(0, 0.548, 0, 0.55, 0.016, 1.46, '#9fd8d6', 0.007);
    s.cyl(-0.05, 0.56, 0.78, 0.016, 0.14, C.grey);
    s.box(0, 0.69, 0.71, 0.02, 0.02, 0.16, C.grey, 0.006);
    s.ball(0.05, 0.575, -0.35, 0.035, C.honey);
  },
  toilet(s) {
    s.box(-0.23, 0.36, 0, 0.18, 0.4, 0.38, C.white, 0.04);
    s.box(0.03, 0, 0, 0.36, 0.34, 0.22, C.white, 0.08);
    s.box(0.06, 0.28, 0, 0.5, 0.11, 0.36, C.white, 0.05);
    s.box(0.06, 0.39, 0, 0.5, 0.03, 0.37, '#eceae4', 0.012);
    s.cyl(-0.23, 0.76, 0, 0.022, 0.012, C.grey);
  },
  sink(s) {
    s.box(0, 0.08, 0, 0.44, 0.66, 0.72, C.oak, 0.02);
    for (const z of [-0.18, 0.18]) s.box(0.222, 0.12, z, 0.014, 0.58, 0.33, '#d9a56c', 0.006);
    s.box(0, 0.74, 0, 0.48, 0.09, 0.76, C.white, 0.03);
    s.box(0.02, 0.822, 0, 0.3, 0.012, 0.46, '#cfe5e4', 0.005);
    s.cyl(-0.17, 0.83, 0, 0.013, 0.13, C.grey);
    s.box(-0.11, 0.95, 0, 0.13, 0.018, 0.022, C.grey, 0.006);
  },
  washer(s) {
    s.box(0, 0.01, 0, 0.56, 0.84, 0.6, C.white, 0.025);
    const ring = new THREE.CylinderGeometry(0.19, 0.19, 0.03, 28).toNonIndexed();
    ring.rotateZ(Math.PI / 2);
    s.add(ring, C.grey, [0.285, 0.42, 0]);
    const glass = new THREE.CylinderGeometry(0.145, 0.145, 0.034, 28).toNonIndexed();
    glass.rotateZ(Math.PI / 2);
    s.add(glass, '#2f5c66', [0.289, 0.42, 0]);
    s.box(0.281, 0.7, 0.05, 0.01, 0.09, 0.4, '#dfe3e2', 0.004);
    s.ball(0.29, 0.745, -0.2, 0.026, C.grey);
  },
  plant(s) {
    s.cyl(0, 0, 0, 0.12, 0.27, C.clay, 0.17, 22);
    s.cyl(0, 0.255, 0, 0.15, 0.02, '#4a3020');
    s.cyl(0, 0.26, 0, 0.016, 0.42, C.walnut, 0.01);
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4;
      const up = 0.42 + i * 0.058;
      const out = 0.2 - i * 0.012;
      const leaf = new THREE.SphereGeometry(1, 9, 6).toNonIndexed();
      leaf.scale(0.15, 0.016, 0.062);
      leaf.rotateZ(0.35 + (i % 3) * 0.14);
      s.add(leaf, i % 2 ? C.leaf : C.leafDark, [Math.cos(a) * out * 0.75, up, -Math.sin(a) * out * 0.75], [0, a, 0]);
    }
  },
  lamp(s) {
    s.cyl(0, 0, 0, 0.14, 0.025, C.walnut, 0.135, 26);
    s.cyl(0, 0.02, 0, 0.012, 1.25, C.walnut);
    s.cyl(0, 1.22, 0, 0.19, 0.3, '#ffe9bd', 0.13, 26);
  },
  toys(s) {
    s.box(0.12, 0, 0.1, 0.1, 0.1, 0.1, C.red, 0.01, [0, 0.4, 0]);
    s.box(0.02, 0, 0.18, 0.1, 0.1, 0.1, C.honey, 0.01, [0, -0.2, 0]);
    s.box(0.07, 0.1, 0.14, 0.1, 0.1, 0.1, C.tealLight, 0.01, [0, 0.15, 0]);
    s.ball(-0.18, 0.085, -0.12, 0.085, C.red);
    s.box(0.16, 0.03, -0.2, 0.2, 0.05, 0.1, C.sky, 0.015, [0, 0.5, 0]);
    s.box(0.14, 0.075, -0.2, 0.1, 0.05, 0.08, C.white, 0.015, [0, 0.5, 0]);
  },
  cat(s) {
    const fur = '#e39a45';
    const pale = '#f7e3c4';
    s.ball(-0.05, 0.11, 0, 0.105, fur, [1, 1.05, 0.88]);
    s.ball(0.02, 0.17, 0, 0.075, fur, [0.9, 1.25, 0.9]);
    s.ball(0.055, 0.13, 0, 0.055, pale, [0.8, 1.3, 0.8]);
    s.ball(0.06, 0.285, 0, 0.065, fur, [1, 0.92, 1]);
    s.ball(0.112, 0.268, 0, 0.026, pale);
    s.ball(0.136, 0.274, 0, 0.007, C.pink);
    for (const z of [-1, 1]) {
      const ear = new THREE.ConeGeometry(0.024, 0.05, 4).toNonIndexed();
      s.add(ear, fur, [0.05, 0.352, z * 0.036], [z * 0.2, 0, 0]);
      s.ball(0.116, 0.298, z * 0.024, 0.009, C.black);
      s.box(0.085, 0, z * 0.032, 0.05, 0.09, 0.032, pale, 0.014);
    }
    for (let i = 0; i < 6; i++) s.ball(-0.15 - Math.sin(i * 0.5) * 0.05, 0.025, 0.02 + i * 0.03, 0.021, fur);
  },
};

const geometries = new Map();

export function furnitureGeometry(type) {
  if (!geometries.has(type)) {
    const s = new Shape();
    BUILD[type](s);
    geometries.set(type, s.build());
  }
  return geometries.get(type);
}

export const isRug = (type) => type === 'rug' || type === 'roundRug';

/** Halının düz şekli; desen halının tamamına bir kez oturur. */
export function rugGeometry(type) {
  if (!geometries.has(type)) {
    const { w, d, round } = CATALOG[type];
    const shape = new THREE.Shape();
    if (round) {
      shape.absarc(0, 0, w / 2, 0, Math.PI * 2);
    } else {
      const x = d / 2;
      const y = w / 2;
      const r = 0.05;
      shape.moveTo(-x + r, -y);
      shape.lineTo(x - r, -y);
      shape.absarc(x - r, -y + r, r, -Math.PI / 2, 0);
      shape.lineTo(x, y - r);
      shape.absarc(x - r, y - r, r, 0, Math.PI / 2);
      shape.lineTo(-x + r, y);
      shape.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI);
      shape.lineTo(-x, -y + r);
      shape.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5);
    }
    const g = new THREE.ShapeGeometry(shape, 40);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) / w + 0.5, uv.getX(i) / d + 0.5);
    g.rotateX(-Math.PI / 2);
    geometries.set(type, g);
  }
  return geometries.get(type);
}
