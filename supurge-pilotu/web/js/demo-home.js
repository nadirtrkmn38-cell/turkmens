// Robotu olmadan denemek isteyenler için örnek ev: 3+1 bir daire.
// Harita, gerçek robotun gönderdiğiyle aynı biçimde üretilir; böylece demo da aynı kodu çalıştırır.

import { ROOM_BASE, UNKNOWN, WALL } from './geometry.js';

const RES = 50;
const OFFSET = 24000; // robotların haritası da 25 metre civarından başlar (mm)

// [oda numarası, x0, y0, x1, y1] metre
const AREAS = [
  [1, 0, 0, 5.6, 3.95],
  [1, 0, 3.95, 2.75, 5.2],
  [3, 2.75, 4.1, 11.4, 5.2],
  [2, 5.75, 0, 8.5, 3.95],
  [3, 6.6, 3.95, 7.5, 4.1],
  [7, 8.65, 0, 11.4, 3.95],
  [3, 9.5, 3.95, 10.4, 4.1],
  [4, 0, 5.35, 4.2, 9.2],
  [3, 3.1, 5.2, 4, 5.35],
  [5, 4.35, 5.35, 6.6, 9.2],
  [3, 5, 5.2, 5.8, 5.35],
  [6, 6.75, 5.35, 11.4, 9.2],
  [3, 7.4, 5.2, 8.3, 5.35],
  [8, 1.6, -1.4, 5.6, -0.15],
  [8, 4.1, -0.15, 5.1, 0],
];

const ROOMS = {
  1: 'Salon',
  2: 'Mutfak',
  3: 'Koridor',
  4: 'Yatak odası',
  5: 'Banyo',
  6: 'Çocuk odası',
  7: 'Çalışma odası',
  8: 'Balkon',
};

const FURNITURE = [
  ['tv', 2, 0.22, 90],
  ['rug', 2, 1.65, 0],
  ['coffee', 2, 1.55, 90],
  ['sofa', 2, 3, -90],
  ['armchair', 0.6, 1.75, 0],
  ['lamp', 0.5, 3.1, 0],
  ['plant', 0.4, 0.4, 0],
  ['table', 4.65, 2.45, 0],
  ['chair', 4.08, 2.12, 0],
  ['chair', 4.08, 2.78, 0],
  ['chair', 5.22, 2.12, 180],
  ['chair', 5.22, 2.78, 180],
  ['sideboard', 1.2, 5.02, -90],
  ['cat', 3.45, 0.5, 60],
  ['counter', 7.12, 0.3, 90],
  ['fridge', 8.15, 1.02, 180],
  ['table', 6.55, 2.55, 90, 0.8],
  ['stool', 6.1, 1.98, 0],
  ['stool', 6.95, 3.1, 0],
  ['sideboard', 8.75, 4.28, 90],
  ['desk', 11.05, 2.1, 180],
  ['officeChair', 10.35, 2.05, 20],
  ['bookcase', 9.75, 0.17, 90],
  ['roundRug', 9.85, 2.1, 0],
  ['plant', 11.1, 0.45, 40],
  ['bed', 2.1, 8.12, -90],
  ['nightstand', 0.95, 8.98, -90],
  ['nightstand', 3.25, 8.98, -90],
  ['wardrobe', 0.32, 6.6, 0],
  ['rug', 2.1, 6.95, 0, 0.72],
  ['tub', 5.47, 8.8, -90],
  ['toilet', 6.25, 7.15, 180],
  ['sink', 4.62, 7.25, 0],
  ['washer', 4.67, 6.2, 0],
  ['singleBed', 10.35, 8.68, 180],
  ['desk', 11.05, 6.55, 180, 0.85],
  ['chair', 10.5, 6.5, 0],
  ['wardrobe', 7.75, 8.88, -90],
  ['roundRug', 8.95, 7.15, 0],
  ['toys', 9.1, 7.3, 30],
  ['bookcase', 6.92, 6.95, 0, 0.75],
  ['table', 2.6, -0.95, 90, 0.6],
  ['chair', 2, -0.95, 0],
  ['chair', 3.2, -0.95, 180],
  ['plant', 1.85, -0.4, 0],
  ['plant', 5.3, -1.1, 70],
];

/** Örnek evin haritası, eşyaları ve robotun başlangıç yeri. */
export function demoHome() {
  const pad = 6;
  const xs = AREAS.flatMap(([, a, , b]) => [a, b]);
  const ys = AREAS.flatMap(([, , a, , b]) => [a, b]);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const cell = (v, o) => Math.round(((v - o) * 1000) / RES) + pad;
  const w = cell(Math.max(...xs), x0) + pad;
  const h = cell(Math.max(...ys), y0) + pad;
  const cells = new Uint8Array(w * h);
  for (const [room, ax, ay, bx, by] of AREAS) {
    for (let y = cell(ay, y0); y < cell(by, y0); y++) {
      for (let x = cell(ax, x0); x < cell(bx, x0); x++) cells[y * w + x] = ROOM_BASE + room;
    }
  }
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const k = y * w + x;
      if (cells[k] !== UNKNOWN) continue;
      const around = [k - 1, k + 1, k - w, k + w, k - w - 1, k - w + 1, k + w - 1, k + w + 1];
      if (around.some((q) => cells[q] >= ROOM_BASE)) cells[k] = WALL;
    }
  }
  const left = OFFSET / RES - pad;
  const mm = (x, y, a) => ({
    x: Math.round((x - x0) * 1000) + OFFSET,
    y: Math.round((y - y0) * 1000) + OFFSET,
    a,
  });
  return {
    map: {
      w,
      h,
      left,
      top: left,
      res: RES,
      cells,
      rooms: ROOMS,
      charger: mm(0.07, 4.45, 0),
      robot: mm(0.95, 4.45, 0),
      noGo: [],
      noMop: [],
      walls: [],
      obstacles: [],
    },
    // Eşyalar da robot koordinatlarında tutulur ki kayıtlı düzenle aynı biçimde olsun.
    furniture: FURNITURE.map(([type, x, y, a, scale]) => ({ type, ...mm(x, y, a), scale: scale || 1 })),
  };
}
