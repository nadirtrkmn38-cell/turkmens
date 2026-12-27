// Eve yerleştirilebilen eşyalar. Yalnızca ölçü ve ad burada; 3D şekilleri furniture.js çizer.
//
// w: genişlik, d: derinlik, h: yükseklik (metre). Eşyanın önü 0 derecede +x yönüne bakar,
// genişliği y ekseni boyuncadır. `legs` olanların altından süpürge geçebilir.

export const CATALOG = {
  sofa: { name: 'Koltuk', w: 2.1, d: 0.92, h: 0.8 },
  armchair: { name: 'Berjer', w: 0.8, d: 0.82, h: 0.85 },
  coffee: { name: 'Sehpa', w: 1.05, d: 0.6, h: 0.4, legs: 0.05 },
  tv: { name: 'Televizyon', w: 1.8, d: 0.4, h: 1.2 },
  table: { name: 'Yemek masası', w: 1.4, d: 0.85, h: 0.75, legs: 0.06 },
  chair: { name: 'Sandalye', w: 0.44, d: 0.46, h: 0.86, legs: 0.03 },
  rug: { name: 'Kilim', w: 1.8, d: 2.6, h: 0, flat: true },
  roundRug: { name: 'Yuvarlak halı', w: 1.9, d: 1.9, h: 0, flat: true, round: true },
  bed: { name: 'Çift kişilik yatak', w: 1.65, d: 2.1, h: 0.95, legs: 0.09 },
  singleBed: { name: 'Tek kişilik yatak', w: 0.98, d: 2.02, h: 0.8, legs: 0.08 },
  nightstand: { name: 'Komodin', w: 0.45, d: 0.4, h: 0.5 },
  wardrobe: { name: 'Gardırop', w: 1.8, d: 0.6, h: 2.1 },
  bookcase: { name: 'Kitaplık', w: 1.4, d: 0.32, h: 1.7 },
  sideboard: { name: 'Konsol', w: 1.2, d: 0.34, h: 0.75 },
  desk: { name: 'Çalışma masası', w: 1.35, d: 0.65, h: 0.74, legs: 0.05 },
  officeChair: { name: 'Ofis koltuğu', w: 0.56, d: 0.56, h: 1, stem: 0.24 },
  counter: { name: 'Mutfak tezgâhı', w: 2.7, d: 0.6, h: 0.9 },
  fridge: { name: 'Buzdolabı', w: 0.68, d: 0.68, h: 1.85 },
  stool: { name: 'Tabure', w: 0.36, d: 0.36, h: 0.46, stem: 0.13 },
  tub: { name: 'Küvet', w: 1.7, d: 0.75, h: 0.58 },
  toilet: { name: 'Klozet', w: 0.4, d: 0.65, h: 0.78 },
  sink: { name: 'Lavabo', w: 0.75, d: 0.48, h: 0.85 },
  washer: { name: 'Çamaşır makinesi', w: 0.6, d: 0.58, h: 0.85 },
  plant: { name: 'Saksı bitkisi', w: 0.42, d: 0.42, h: 1.15, stem: 0.17 },
  lamp: { name: 'Ayaklı lamba', w: 0.34, d: 0.34, h: 1.55, stem: 0.14 },
  toys: { name: 'Oyuncaklar', w: 0.7, d: 0.5, h: 0.3, flat: true },
  cat: { name: 'Kedi', w: 0.24, d: 0.42, h: 0.34, stem: 0.13 },
};

const rotate = (item, dx, dy) => {
  const a = ((item.a || 0) * Math.PI) / 180;
  return [item.x + dx * Math.cos(a) - dy * Math.sin(a), item.y + dx * Math.sin(a) + dy * Math.cos(a)];
};

/** Eşyanın yerde kapladığı alan: çokgenler ve daireler (dünya koordinatlarında). */
export function footprint(item) {
  const def = CATALOG[item.type];
  if (!def || def.flat) return [];
  const scale = item.scale || 1;
  const w = (def.w * scale) / 2;
  const d = (def.d * scale) / 2;
  if (def.stem) return [{ x: item.x, y: item.y, r: def.stem * scale }];
  if (def.legs) {
    const i = def.legs / 2 + 0.02;
    return [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([sx, sy]) => {
      const [x, y] = rotate(item, sx * (d - i), sy * (w - i));
      return { x, y, r: Math.max(0.03, def.legs / 2) };
    });
  }
  return [{ polygon: [[d, w], [-d, w], [-d, -w], [d, -w]].map(([x, y]) => rotate(item, x, y)) }];
}

/** Nokta eşyanın üstünde mi (seçmek için)? */
export function hits(item, x, y, margin = 0.05) {
  const def = CATALOG[item.type];
  const a = (-(item.a || 0) * Math.PI) / 180;
  const dx = x - item.x;
  const dy = y - item.y;
  const u = dx * Math.cos(a) - dy * Math.sin(a);
  const v = dx * Math.sin(a) + dy * Math.cos(a);
  const scale = item.scale || 1;
  return Math.abs(u) <= (def.d * scale) / 2 + margin && Math.abs(v) <= (def.w * scale) / 2 + margin;
}
