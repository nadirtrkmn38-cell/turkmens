// Robotun lazerle çıkardığı 5 cm'lik kare haritayı 3D ev için çokgenlere çevirir.
// Three.js'e bağımlı değildir; hem tarayıcıda hem Node testlerinde çalışır.
//
// Dünya koordinatları metredir: +x sağ, +y yukarı (haritadaki gibi), başlangıç
// noktası evin ortası. Robotun milimetre koordinatlarına `toWorld` / `toRobot` ile geçilir.

export const UNKNOWN = 0;
export const WALL = 1;
export const FLOOR = 2;
export const FILL = 3;
export const ROOM_BASE = 32;

const OUTER = 2; // dış duvarın dışarı doğru kalınlaştırılacağı kare sayısı
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const N8 = [...N4, [1, 1], [1, -1], [-1, 1], [-1, -1]];

/** base64 metni bayt dizisine çevirir. */
export function decodeBytes(text) {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Haritanın etrafına boş çerçeve ekler; kenar kontrolleri böylece gerekmez. */
function pad(cells, w, h, p) {
  const W = w + 2 * p;
  const out = new Uint8Array(W * (h + 2 * p));
  for (let y = 0; y < h; y++) out.set(cells.subarray(y * w, (y + 1) * w), (y + p) * W + p);
  return out;
}

/** Aynı maskedeki bitişik kareleri numaralar. `count` bileşen sayısı, `size` kare sayıları. */
export function components(mask, w, h, neighbours = N8) {
  const label = new Int32Array(w * h);
  const size = [0];
  const stack = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || label[s]) continue;
    const id = size.length;
    let n = 0;
    label[s] = id;
    stack.push(s);
    while (stack.length) {
      const c = stack.pop();
      const x = c % w;
      const y = (c - x) / w;
      n++;
      for (const [dx, dy] of neighbours) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const k = ny * w + nx;
        if (mask[k] && !label[k]) {
          label[k] = id;
          stack.push(k);
        }
      }
    }
    size.push(n);
  }
  return { label, size, count: size.length - 1 };
}

/** Her karenin en yakın dolu kareye uzaklığı (kare cinsinden, merkezden merkeze). */
export function distanceField(mask, w, h) {
  const INF = 1e12;
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const out = new Float64Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = mask[i] ? 0 : INF;

  const pass = (len) => {
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      d[q] = (q - v[k]) ** 2 + f[v[k]];
    }
  };

  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = out[y * w + x];
    pass(h);
    for (let y = 0; y < h; y++) out[y * w + x] = d[y];
  }
  const res = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = out[y * w + x];
    pass(w);
    for (let x = 0; x < w; x++) res[y * w + x] = Math.sqrt(Math.min(d[x], INF));
  }
  return res;
}

/** Maskenin sınırını (iso değerinden) kapalı halkalar olarak izler; içi solda kalır. */
export function traceContours(field, w, h, iso = 0.5) {
  // Noktalar kare merkezleridir. Kenar kimliği: yatay (x,y)-(x+1,y) -> 2k, dikey (x,y)-(x,y+1) -> 2k+1
  const next = new Map();
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : field[y * w + x]);
  const W = w + 2;
  const key = (x, y, vertical) => 2 * ((y + 1) * W + x + 1) + vertical;
  const link = (from, to) => next.set(from, to);

  for (let y = -1; y < h; y++) {
    for (let x = -1; x < w; x++) {
      const a = at(x, y) >= iso;
      const b = at(x + 1, y) >= iso;
      const c = at(x + 1, y + 1) >= iso;
      const d = at(x, y + 1) >= iso;
      const code = a | (b << 1) | (c << 2) | (d << 3);
      if (code === 0 || code === 15) continue;
      const S = key(x, y, 0);
      const N = key(x, y + 1, 0);
      const Wst = key(x, y, 1);
      const E = key(x + 1, y, 1);
      switch (code) {
        case 1: link(S, Wst); break;
        case 2: link(E, S); break;
        case 3: link(E, Wst); break;
        case 4: link(N, E); break;
        case 6: link(N, S); break;
        case 7: link(N, Wst); break;
        case 8: link(Wst, N); break;
        case 9: link(S, N); break;
        case 11: link(E, N); break;
        case 12: link(Wst, E); break;
        case 13: link(S, E); break;
        case 14: link(Wst, S); break;
        default: {
          // Çapraz durum: ortadaki değer köşeleri birleştirir ya da ayırır.
          const joined = (at(x, y) + at(x + 1, y) + at(x + 1, y + 1) + at(x, y + 1)) / 4 >= iso;
          if (code === 5) {
            if (joined) { link(S, E); link(N, Wst); } else { link(S, Wst); link(N, E); }
          } else if (joined) { link(Wst, S); link(E, N); } else { link(E, S); link(Wst, N); }
        }
      }
    }
  }

  const point = (id) => {
    const vertical = id & 1;
    const k = id >> 1;
    const x = (k % W) - 1;
    const y = Math.floor(k / W) - 1;
    const p = at(x, y);
    const q = vertical ? at(x, y + 1) : at(x + 1, y);
    const t = p === q ? 0.5 : (iso - p) / (q - p);
    return vertical ? [x, y + t] : [x + t, y];
  };

  const loops = [];
  for (const start of [...next.keys()]) {
    if (!next.has(start)) continue;
    const loop = [];
    let id = start;
    while (next.has(id)) {
      loop.push(point(id));
      const to = next.get(id);
      next.delete(id);
      id = to;
    }
    if (loop.length > 2) loops.push(loop);
  }
  return loops;
}

export function signedArea(loop) {
  let s = 0;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    s += loop[j][0] * loop[i][1] - loop[i][0] * loop[j][1];
  }
  return s / 2;
}

export function pointInLoop([px, py], loop) {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [xi, yi] = loop[i];
    const [xj, yj] = loop[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Açık çizgiyi Douglas-Peucker ile sadeleştirir. */
function simplifyLine(points, tol) {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    const [ax, ay] = points[i];
    const dx = points[j][0] - ax;
    const dy = points[j][1] - ay;
    const len = Math.hypot(dx, dy);
    let best = tol;
    let at = -1;
    for (let k = i + 1; k < j; k++) {
      const px = points[k][0] - ax;
      const py = points[k][1] - ay;
      const dist = len ? Math.abs(px * dy - py * dx) / len : Math.hypot(px, py);
      if (dist > best) {
        best = dist;
        at = k;
      }
    }
    if (at > 0) {
      keep[at] = 1;
      stack.push([i, at], [at, j]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Kapalı halkayı sadeleştirir. Başlangıç için birbirinden en uzak iki nokta seçilir. */
export function simplifyLoop(loop, tol) {
  if (loop.length < 4) return loop;
  let cx = 0;
  let cy = 0;
  for (const [x, y] of loop) {
    cx += x / loop.length;
    cy += y / loop.length;
  }
  const farthest = (x, y) => {
    let best = -1;
    let at = 0;
    loop.forEach((p, i) => {
      const d = (p[0] - x) ** 2 + (p[1] - y) ** 2;
      if (d > best) {
        best = d;
        at = i;
      }
    });
    return at;
  };
  const a = farthest(cx, cy);
  const turned = [...loop.slice(a), ...loop.slice(0, a)];
  const [ax, ay] = turned[0];
  let b = 1;
  let best = -1;
  turned.forEach((p, i) => {
    const d = (p[0] - ax) ** 2 + (p[1] - ay) ** 2;
    if (d > best) {
      best = d;
      b = i;
    }
  });
  const first = simplifyLine(turned.slice(0, b + 1), tol);
  const second = simplifyLine([...turned.slice(b), turned[0]], tol);
  return [...first.slice(0, -1), ...second.slice(0, -1)];
}

/**
 * Eksenlere neredeyse paralel kenarları tam yatay / dikey yapar. Kısa kenarlarda (kapı
 * pervazı gibi) `slack` kadar sapmaya izin verilir, çünkü orada eğim ölçüm gürültüsüdür.
 */
export function squareUp(loop, minLength, slack = 0.9, maxSlope = 0.1) {
  const n = loop.length;
  if (n < 4) return loop;
  const kind = loop.map((p, i) => {
    const q = loop[(i + 1) % n];
    const dx = Math.abs(q[0] - p[0]);
    const dy = Math.abs(q[1] - p[1]);
    if (Math.max(dx, dy) < minLength) return 0;
    const allowed = (len) => Math.max(len * maxSlope, Math.min(slack, len * 0.35));
    if (dy <= allowed(dx)) return 1; // yatay
    if (dx <= allowed(dy)) return 2; // dikey
    return 0;
  });
  const out = loop.map((p) => [...p]);
  const done = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!kind[i] || done[i]) continue;
    // Aynı yöndeki ardışık kenarları birlikte hizala.
    let a = i;
    while (kind[(a - 1 + n) % n] === kind[i] && (a - 1 + n) % n !== i) a = (a - 1 + n) % n;
    const axis = kind[i] === 1 ? 1 : 0;
    const run = [a];
    let e = a;
    while (kind[e] === kind[i] && run.length <= n) {
      done[e] = 1;
      e = (e + 1) % n;
      run.push(e);
      if (e === a) break;
    }
    let sum = 0;
    let weight = 0;
    for (let k = 0; k + 1 < run.length; k++) {
      const p = loop[run[k]];
      const q = loop[run[k + 1]];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      sum += ((p[axis] + q[axis]) / 2) * len;
      weight += len;
    }
    for (const k of run) out[k][axis] = sum / weight;
  }
  return out.filter((p, i) => {
    const q = out[(i + 1) % n];
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6;
  });
}

/** Halkaları dış sınır + delikler olarak gruplar. */
export function groupLoops(loops) {
  const outers = loops
    .filter((l) => signedArea(l) > 0)
    .map((l) => ({ outer: l, holes: [], area: signedArea(l) }))
    .sort((a, b) => a.area - b.area);
  for (const hole of loops) {
    if (signedArea(hole) >= 0) continue;
    const owner = outers.find((o) => pointInLoop(hole[0], o.outer));
    if (owner) owner.holes.push(hole);
  }
  return outers;
}

/** İkili maskeyi iki kat büyütür; ince duvarları her yana yarım kare genişletir. */
function upscale(mask, w, h, thicken) {
  const W = w * 2;
  const H = h * 2;
  const out = new Float32Array(W * H);
  const set = (x, y) => {
    if (x >= 0 && y >= 0 && x < W && y < H) out[y * W + x] = 1;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      const near = (dx, dy) => {
        const nx = x + dx;
        const ny = y + dy;
        return nx >= 0 && ny >= 0 && nx < w && ny < h && mask[ny * w + nx];
      };
      const thinX = thicken && !near(1, 0) && !near(-1, 0);
      const thinY = thicken && !near(0, 1) && !near(0, -1);
      for (let j = thinY ? -1 : 0; j <= (thinY ? 2 : 1); j++) {
        for (let i = thinX ? -1 : 0; i <= (thinX ? 2 : 1); i++) set(2 * x + i, 2 * y + j);
      }
    }
  }
  return { field: out, W, H };
}

/** Duvar benzeri maskeden düzgün çokgenler (kare koordinatlarında, kare köşesi = tam sayı). */
function wallShapes(mask, w, h, tol) {
  const { field, W, H } = upscale(mask, w, h, true);
  const loops = traceContours(field, W, H, 0.5)
    .map((l) => l.map(([x, y]) => [(x + 0.5) / 2, (y + 0.5) / 2]))
    .map((l) => squareUp(simplifyLoop(l, tol), 2.4))
    .filter((l) => l.length > 2 && Math.abs(signedArea(l)) > 0.8);
  return groupLoops(loops);
}

/** Zemin benzeri maskeden çokgenler; komşu odalar aynı çizgide buluşur. */
function areaShapes(mask, w, h, tol) {
  const loops = traceContours(mask, w, h, 0.5)
    .map((l) => l.map(([x, y]) => [x + 0.5, y + 0.5]))
    .map((l) => simplifyLoop(l, tol))
    .filter((l) => l.length > 2 && Math.abs(signedArea(l)) > 0.8);
  return groupLoops(loops);
}

/** Lazerin pencere ve aralıklardan dışarı kaçan ince ışınlarını ayıklayıp gerçek zemini verir. */
function cleanFloor(cells, w, h, anchors) {
  const n = w * h;
  const floor = new Uint8Array(n);
  for (let i = 0; i < n; i++) floor[i] = cells[i] === FLOOR || cells[i] >= ROOM_BASE ? 1 : 0;

  // Robotun sığamayacağı kadar dar yerleri bul: 35 cm'lik pencereyle aşındır, sonra geri büyüt.
  const R = 3;
  let grown = new Uint8Array(n);
  for (let y = R; y < h - R; y++) {
    for (let x = R; x < w - R; x++) {
      let ok = 1;
      for (let j = -R; ok && j <= R; j++) {
        for (let i = -R; i <= R; i++) {
          if (!floor[(y + j) * w + x + i]) {
            ok = 0;
            break;
          }
        }
      }
      grown[y * w + x] = ok;
    }
  }
  for (let step = 0; step < R + 1; step++) {
    const out = grown.slice();
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const k = y * w + x;
        if (grown[k] || !floor[k]) continue;
        if (N8.some(([dx, dy]) => grown[k + dy * w + dx])) out[k] = 1;
      }
    }
    grown = out;
  }

  // Kalan ince parçalar bilinmeyen boşluğa bakıyorsa ışındır; duvar dibindeyse zemindir.
  const thin = new Uint8Array(n);
  for (let i = 0; i < n; i++) thin[i] = floor[i] && !grown[i] ? 1 : 0;
  const parts = components(thin, w, h);
  const open = new Float64Array(parts.count + 1);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const k = y * w + x;
      if (!parts.label[k]) continue;
      for (const [dx, dy] of N4) if (cells[k + dy * w + dx] === UNKNOWN) open[parts.label[k]]++;
    }
  }
  for (let i = 0; i < n; i++) {
    const id = parts.label[i];
    if (id && open[id] / parts.size[id] > 0.3) floor[i] = 0;
  }

  // Ana evden kopuk küçük lekeleri at (robotun ya da istasyonun üstünde olduğu parça hariç).
  const islands = components(floor, w, h, N4);
  const largest = islands.size.reduce((a, b) => Math.max(a, b), 0);
  const keep = new Set();
  for (let id = 1; id <= islands.count; id++) {
    if (islands.size[id] === largest || islands.size[id] >= 400) keep.add(id);
  }
  for (const [x, y] of anchors) {
    for (let j = -2; j <= 2; j++) {
      for (let i = -2; i <= 2; i++) {
        const k = (y + j) * w + x + i;
        if (k >= 0 && k < n && islands.size[islands.label[k]] > 40) keep.add(islands.label[k]);
      }
    }
  }
  keep.delete(0);
  for (let i = 0; i < n; i++) if (floor[i] && !keep.has(islands.label[i])) floor[i] = 0;
  return floor;
}

/** Maskeyi kare fırçayla büyütür; köşeler dik kalır. */
function dilate(mask, w, h, R, allowed) {
  const out = mask.slice();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      for (let j = -R; j <= R; j++) {
        for (let i = -R; i <= R; i++) {
          const nx = x + i;
          const ny = y + j;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const k = ny * w + nx;
          if (allowed[k]) out[k] = 1;
        }
      }
    }
  }
  return out;
}

const TILE_NAMES = /mutfak|banyo|tuvalet|wc|lavabo|balkon|teras|çamaşır|camasir|kiler|kitchen|bath|toilet|laundry|balcony|restroom/i;

export function floorKind(name) {
  return TILE_NAMES.test(name || '') ? 'tile' : 'wood';
}

/**
 * Haritadan 3D evin bütün parçalarını çıkarır.
 *
 * @param map  Sunucudan gelen harita: w, h, left, top, res, cells (base64 ya da Uint8Array),
 *             rooms {numara: ad}, carpet, noGo, noMop, walls, obstacles, charger, robot
 * @param origin  Dünya koordinatlarının sıfırı (robot mm'si). Harita yenilenirken öncekinin
 *                `origin`i verilir ki süpürge ve kamera yerinden oynamasın.
 */
export function buildHome(map, origin = null) {
  const P = 4;
  const w = map.w + 2 * P;
  const h = map.h + 2 * P;
  const n = w * h;
  const bytes = typeof map.cells === 'string' ? decodeBytes(map.cells) : map.cells;
  const cells = pad(bytes, map.w, map.h, P);
  const res = map.res / 1000;
  const left = map.left - P;
  const top = map.top - P;

  const cellOf = (p) => [Math.floor(p.x / map.res) - left, Math.floor(p.y / map.res) - top];
  const anchors = [map.robot, map.charger].filter(Boolean).map(cellOf);
  const floor = cleanFloor(cells, w, h, anchors);

  // Zemine değen duvar kareleri gerçek duvardır; uzaktaki tekil noktalar gürültü.
  const nearFloor = distanceField(floor, w, h);
  const wall = new Uint8Array(n);
  for (let i = 0; i < n; i++) wall[i] = cells[i] === WALL && nearFloor[i] <= 2.3 ? 1 : 0;

  // Dışarıyı kenardan başlayarak doldur. Ulaşılamayan boşluklar evin içinde kalmıştır.
  // Önce yalnızca geniş yerlerden geçilir; iki oda arasındaki dar kanallar duvarın içi sayılır.
  const built = new Uint8Array(n);
  for (let i = 0; i < n; i++) built[i] = floor[i] || wall[i] ? 1 : 0;
  const nearBuilt = distanceField(built, w, h);
  const outside = new Uint8Array(n);
  let queue = [0];
  outside[0] = 1;
  while (queue.length) {
    const k = queue.pop();
    const x = k % w;
    const y = (k - x) / w;
    for (const [dx, dy] of N4) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const q = ny * w + nx;
      if (outside[q] || nearBuilt[q] <= 2.5) continue;
      outside[q] = 1;
      queue.push(q);
    }
  }
  for (let i = 0; i < n; i++) if (outside[i]) queue.push(i);
  for (let step = 0; step < 4; step++) {
    const next = [];
    for (const k of queue) {
      for (const d of [1, -1, w, -w]) {
        const q = k + d;
        if (q < 0 || q >= n || outside[q] || built[q]) continue;
        outside[q] = 1;
        next.push(q);
      }
    }
    queue = next;
  }

  const enclosed = new Uint8Array(n);
  for (let i = 0; i < n; i++) enclosed[i] = !floor[i] && !wall[i] && !outside[i] ? 1 : 0;
  const voids = components(enclosed, w, h);
  const depth = distanceField(enclosed.map((v) => (v ? 0 : 1)), w, h);
  const deepest = new Float64Array(voids.count + 1);
  for (let i = 0; i < n; i++) deepest[voids.label[i]] = Math.max(deepest[voids.label[i]], depth[i]);
  // 60 cm'den kalın kapalı boşluk (hiç girilmemiş oda gibi) boş bırakılır, incesi duvarın içidir.
  for (let i = 0; i < n; i++) {
    if (enclosed[i] && deepest[voids.label[i]] > 6) {
      enclosed[i] = 0;
      outside[i] = 1;
    }
  }

  // Çevresi tamamen zemin olan duvar parçaları mobilya ayağı ya da alçak eşyadır.
  const parts = components(wall, w, h);
  const box = Array.from({ length: parts.count + 1 }, () => [w, h, -1, -1, 0]);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const k = y * w + x;
      const id = parts.label[k];
      if (!id) continue;
      const b = box[id];
      b[0] = Math.min(b[0], x);
      b[1] = Math.min(b[1], y);
      b[2] = Math.max(b[2], x);
      b[3] = Math.max(b[3], y);
      if (N8.some(([dx, dy]) => outside[k + dy * w + dx] || enclosed[k + dy * w + dx])) b[4] = 1;
    }
  }
  const posts = [];
  const low = new Uint8Array(n);
  const shell = new Uint8Array(n);
  const isPost = box.map(([x0, y0, x1, y1, shellSide]) => !shellSide && x1 - x0 < 4 && y1 - y0 < 4);
  for (let i = 0; i < n; i++) {
    const id = parts.label[i];
    if (!id) continue;
    if (box[id][4]) shell[i] = 1;
    else if (!isPost[id]) low[i] = 1;
  }

  const solid = dilate(shell, w, h, OUTER, outside);
  for (let i = 0; i < n; i++) if (enclosed[i]) solid[i] = 1;

  // Evin ortası dünya koordinatlarının başlangıcı olur.
  let x0 = w;
  let y0 = h;
  let x1 = 0;
  let y1 = 0;
  for (let i = 0; i < n; i++) {
    if (!floor[i] && !solid[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x + 1);
    y1 = Math.max(y1, y + 1);
  }
  if (x1 <= x0) throw new Error('Haritada zemin bulunamadı');
  const ox = origin ? origin.x / map.res - left : (x0 + x1) / 2;
  const oy = origin ? origin.y / map.res - top : (y0 + y1) / 2;
  const toMetres = ([x, y]) => [(x - ox) * res, (y - oy) * res];
  const scale = (shapes) =>
    shapes.map((s) => ({ outer: s.outer.map(toMetres), holes: s.holes.map((l) => l.map(toMetres)) }));

  for (let id = 1; id <= parts.count; id++) {
    if (!isPost[id]) continue;
    const [a, b, c, d] = box[id];
    const [x, y] = toMetres([(a + c + 1) / 2, (b + d + 1) / 2]);
    posts.push({ x, y, r: Math.min(0.06, 0.02 + 0.012 * Math.max(c - a, d - b)) });
  }

  // Odalar: numarasız zemin ve duvar altı kareler en yakın odaya katılır.
  const owner = new Int16Array(n).fill(-1);
  let frontier = [];
  for (let i = 0; i < n; i++) {
    if (floor[i] && cells[i] >= ROOM_BASE) {
      owner[i] = cells[i] - ROOM_BASE;
      frontier.push(i);
    }
  }
  const segmented = frontier.length > 0;
  if (!segmented) {
    for (let i = 0; i < n; i++) {
      if (floor[i]) {
        owner[i] = 0;
        frontier.push(i);
      }
    }
  }
  const spread = (allowed, limit) => {
    for (let step = 0; step < limit && frontier.length; step++) {
      const next = [];
      for (const k of frontier) {
        for (const d of [1, -1, w, -w]) {
          const q = k + d;
          if (q < 0 || q >= n || owner[q] >= 0 || !allowed(q)) continue;
          owner[q] = owner[k];
          next.push(q);
        }
      }
      frontier = next;
    }
  };
  spread((q) => floor[q], Infinity);
  // Mobilya ayaklarının ve duvarların altı da zemin olsun ki arada boşluk görünmesin.
  frontier = [];
  for (let i = 0; i < n; i++) if (owner[i] >= 0) frontier.push(i);
  spread((q) => wall[q] || solid[q] || enclosed[q], 2);

  const names = map.rooms || {};
  const rooms = [];
  for (const id of [...new Set(owner)].filter((v) => v >= 0).sort((a, b) => a - b)) {
    const mask = new Uint8Array(n);
    const free = new Uint8Array(n);
    let area = 0;
    for (let i = 0; i < n; i++) {
      if (owner[i] !== id) {
        // Komşu odaya bir kare taş ki kapı eşiğinde çizgi görünmesin.
        const beside = owner[i] >= 0 && [i + 1, i - 1, i + w, i - w].some((q) => owner[q] === id);
        if (beside) mask[i] = 1;
        continue;
      }
      mask[i] = 1;
      if (floor[i]) {
        free[i] = 1;
        area++;
      }
    }
    if (!area) continue;
    const name = segmented ? names[id] || '' : '';
    rooms.push({
      id,
      name,
      kind: floorKind(name),
      area: area * res * res,
      label: labelSpot(free, w, h, toMetres, res),
      shapes: scale(areaShapes(mask, w, h, 0.55)),
    });
  }

  const blocked = new Uint8Array(n);
  for (let i = 0; i < n; i++) blocked[i] = solid[i] || wall[i] ? 1 : 0;

  const carpetBytes = map.carpet
    ? pad(typeof map.carpet === 'string' ? decodeBytes(map.carpet) : map.carpet, map.w, map.h, P)
    : null;
  let carpets = [];
  if (carpetBytes) {
    for (let i = 0; i < n; i++) if (!floor[i]) carpetBytes[i] = 0;
    carpets = scale(areaShapes(carpetBytes, w, h, 0.9)).filter((s) => Math.abs(signedArea(s.outer)) > 0.15);
  }

  const originX = (left + ox) * map.res;
  const originY = (top + oy) * map.res;
  const toWorld = (p) => ({
    x: (p.x - originX) / 1000,
    y: (p.y - originY) / 1000,
    a: p.a == null ? null : (p.a * Math.PI) / 180,
  });
  const toRobot = (x, y) => ({ x: Math.round(x * 1000 + originX), y: Math.round(y * 1000 + originY) });
  const flat = (list) => {
    const pts = [];
    for (let i = 0; i < list.length; i += 2) {
      const p = toWorld({ x: list[i], y: list[i + 1] });
      pts.push([p.x, p.y]);
    }
    return pts;
  };

  return {
    bounds: {
      x0: (x0 - ox) * res,
      y0: (y0 - oy) * res,
      x1: (x1 - ox) * res,
      y1: (y1 - oy) * res,
    },
    walls: scale(wallShapes(solid, w, h, 1.05)),
    low: scale(wallShapes(low, w, h, 0.5)),
    posts,
    rooms,
    carpets,
    noGo: (map.noGo || []).map(flat),
    noMop: (map.noMop || []).map(flat),
    virtualWalls: (map.walls || []).map(flat),
    obstacles: (map.obstacles || []).map(([x, y, kind]) => ({ ...toWorld({ x, y }), kind })),
    charger: map.charger ? toWorld(map.charger) : null,
    grid: new Grid({ w, h, res, ox, oy, blocked, floor, owner }),
    origin: { x: originX, y: originY },
    toWorld,
    toRobot,
  };
}

/** Oda adının yazılacağı yer: duvarlara en uzak nokta ve orada yazıya kalan genişlik. */
function labelSpot(free, w, h, toMetres, res) {
  const dist = distanceField(free.map((v) => (v ? 0 : 1)), w, h);
  let sx = 0;
  let sy = 0;
  let count = 0;
  let max = 0;
  for (let i = 0; i < free.length; i++) {
    if (!free[i]) continue;
    sx += i % w;
    sy += Math.floor(i / w);
    count++;
    max = Math.max(max, dist[i]);
  }
  const cx = sx / count;
  const cy = sy / count;
  let best = Infinity;
  let at = 0;
  for (let i = 0; i < free.length; i++) {
    if (!free[i] || dist[i] < max * 0.8) continue;
    const d = Math.hypot((i % w) - cx, Math.floor(i / w) - cy);
    if (d < best) {
      best = d;
      at = i;
    }
  }
  const x = at % w;
  const y = Math.floor(at / w);
  let a = x;
  let b = x;
  while (free[y * w + a - 1]) a--;
  while (free[y * w + b + 1]) b++;
  const [mx, my] = toMetres([x + 0.5, y + 0.5]);
  return { x: mx, y: my, room: 2 * Math.min(x - a, b - x) * res, height: 2 * dist[at] * res };
}

/** Çarpışma ve yol bulma için ızgara. Bütün girdiler dünya koordinatlarındadır (metre). */
export class Grid {
  constructor({ w, h, res, ox, oy, blocked, floor, owner }) {
    Object.assign(this, { w, h, res, ox, oy, blocked, floor, owner });
    this.dist = distanceField(blocked, w, h);
  }

  /** Aynı evin, verilen eşyalar da engel sayılan kopyası. */
  withObstacles(shapes) {
    const copy = new Grid({ ...this, blocked: this.blocked.slice() });
    if (shapes.length) copy.block(shapes);
    return copy;
  }

  cell(x, y) {
    return [x / this.res + this.ox, y / this.res + this.oy];
  }

  /** Noktanın en yakın duvara uzaklığı (metre). Harita dışı açık alan sayılır. */
  clearance(x, y) {
    const { w, h, dist } = this;
    const [cx, cy] = this.cell(x, y);
    const fx = Math.min(Math.max(cx - 0.5, 0), w - 1.001);
    const fy = Math.min(Math.max(cy - 0.5, 0), h - 1.001);
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const u = fx - i;
    const v = fy - j;
    const k = j * w + i;
    const d =
      dist[k] * (1 - u) * (1 - v) + dist[k + 1] * u * (1 - v) + dist[k + w] * (1 - u) * v + dist[k + w + 1] * u * v;
    return Math.max(0, d - 0.5) * this.res;
  }

  /** Verilen şekilleri ({x,y,r} ya da {polygon}) engel olarak ekler. */
  block(shapes) {
    const { w, h, res, blocked } = this;
    for (const s of shapes) {
      const pts = s.polygon || [[s.x - s.r, s.y - s.r], [s.x + s.r, s.y + s.r]];
      const [ax, ay] = this.cell(Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])));
      const [bx, by] = this.cell(Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1])));
      for (let j = Math.max(0, Math.floor(ay)); j <= Math.min(h - 1, by); j++) {
        for (let i = Math.max(0, Math.floor(ax)); i <= Math.min(w - 1, bx); i++) {
          const x = (i + 0.5 - this.ox) * res;
          const y = (j + 0.5 - this.oy) * res;
          const inside = s.polygon
            ? pointInLoop([x, y], s.polygon)
            : Math.hypot(x - s.x, y - s.y) <= Math.max(s.r, res * 0.71);
          if (inside) blocked[j * w + i] = 1;
        }
      }
    }
    this.dist = distanceField(blocked, w, h);
  }

  /** Duvardan uzaklaşma yönü (birim vektör). */
  normal(x, y) {
    const e = this.res;
    const gx = this.clearance(x + e, y) - this.clearance(x - e, y);
    const gy = this.clearance(x, y + e) - this.clearance(x, y - e);
    const len = Math.hypot(gx, gy);
    return len > 1e-6 ? [gx / len, gy / len] : [0, 0];
  }

  isFloor(x, y) {
    const [cx, cy] = this.cell(x, y);
    const i = Math.floor(cx);
    const j = Math.floor(cy);
    return i >= 0 && j >= 0 && i < this.w && j < this.h && this.floor[j * this.w + i] === 1;
  }

  roomAt(x, y) {
    const [cx, cy] = this.cell(x, y);
    const i = Math.floor(cx);
    const j = Math.floor(cy);
    return i >= 0 && j >= 0 && i < this.w && j < this.h ? this.owner[j * this.w + i] : -1;
  }
}
