// Oda adlarının zeminde yazılacağı yeri seçer: duvarın, eşyanın ve halının dışında boş bir yer.

import { CATALOG, hits } from './catalog.js';

const SIZES = [0.62, 0.54, 0.46, 0.39, 0.33, 0.28, 0.24];
// Kuşbakışı kamera hafif güneyden bakar: yüksek şeyler kuzeylerindeki zemini örter.
const HIDES = 0.45; // her metre yükseklik için örtülen metre
const WALL = 0.75;

/** Eşyaların örttüğü kareler: 2 eşya, 1 yalnızca halı. */
export function coverage(grid, items) {
  const { w, h, res } = grid;
  const out = new Uint8Array(w * h);
  for (const item of items) {
    const def = CATALOG[item.type];
    const s = item.scale || 1;
    const reach = (Math.hypot(def.w, def.d) * s) / 2 + 0.1;
    const [ax, ay] = grid.cell(item.x - reach, item.y - reach);
    const [bx, by] = grid.cell(item.x + reach, item.y + reach);
    for (let j = Math.max(0, Math.floor(ay)); j <= Math.min(h - 1, by); j++) {
      for (let i = Math.max(0, Math.floor(ax)); i <= Math.min(w - 1, bx); i++) {
        if (!hits(item, (i + 0.5 - grid.ox) * res, (j + 0.5 - grid.oy) * res, 0.04)) continue;
        const level = def.flat ? 1 : 2;
        const north = def.flat ? 0 : Math.round((def.h * HIDES) / res);
        for (let n = 0; n <= north && j + n < h; n++) {
          const k = (j + n) * w + i;
          out[k] = Math.max(out[k], level);
        }
      }
    }
  }
  return out;
}

/** Bir dikdörtgendeki dolu kare sayısını anında veren toplam tablosu. */
function sums(grid, id, covered, limit) {
  const { w, h, owner, dist, res } = grid;
  const table = new Int32Array((w + 1) * (h + 1));
  const shadow = Math.round((WALL * HIDES) / res);
  const clear = new Int32Array(w).fill(99); // bu sütunda güneydeki son duvardan beri geçen kare
  for (let j = 0; j < h; j++) {
    let row = 0;
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      clear[i] = dist[k] < 0.5 ? 0 : clear[i] + 1;
      row += owner[k] !== id || dist[k] < 1.5 || clear[i] <= shadow || covered[k] >= limit ? 1 : 0;
      table[(j + 1) * (w + 1) + i + 1] = table[j * (w + 1) + i + 1] + row;
    }
  }
  return table;
}

/**
 * @param room   buildHome'un verdiği oda
 * @param ratio  yazının eni / boyu
 * @param tall   yazı çeyrek tur dönük mü (haritada y boyunca mı uzanıyor)
 * @returns {x, y, size} yazının ortası ve boyu (metre)
 */
export function labelSpot(grid, room, ratio, covered, tall = false) {
  const { w, h, res } = grid;
  const [cx, cy] = grid.cell(room.label.x, room.label.y);
  // Önce halıdan da kaçın; yer yoksa halının üstü kabul.
  for (const limit of [1, 2]) {
    const table = sums(grid, room.id, covered, limit);
    for (const size of SIZES) {
      const along = Math.ceil((size * ratio) / res / 2);
      const across = Math.ceil((size * 0.9) / res / 2);
      const [a, b] = tall ? [across, along] : [along, across];
      let best = null;
      let far = Infinity;
      for (let y = b; y < h - b; y++) {
        for (let x = a; x < w - a; x++) {
          const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
          if (d >= far) continue;
          const y0 = (y - b) * (w + 1);
          const y1 = (y + b + 1) * (w + 1);
          if (table[y1 + x + a + 1] - table[y0 + x + a + 1] - table[y1 + x - a] + table[y0 + x - a]) continue;
          far = d;
          best = { x: (x + 0.5 - grid.ox) * res, y: (y + 0.5 - grid.oy) * res, size };
        }
      }
      if (best) return best;
    }
  }
  const [wide, deep] = tall ? [room.label.height, room.label.room] : [room.label.room, room.label.height];
  const size = Math.min(0.5, Math.max(0.2, Math.min((wide * 0.86) / ratio, deep * 0.8)));
  return { x: room.label.x, y: room.label.y, size };
}
