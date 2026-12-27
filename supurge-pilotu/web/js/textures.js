// Zemin, fayans ve yazı dokuları. Hepsi tarayıcıda çizilir; indirilen resim yoktur.

import * as THREE from '../vendor/three/three.module.min.js';

/** Tekrarlanabilir rastgele sayı üreteci (aynı ev her açılışta aynı görünsün diye). */
export function randomFrom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function draw(w, h, paint) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  paint(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function repeating(texture, metres) {
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1 / metres, 1 / metres);
  texture.anisotropy = 8;
  return texture;
}

/** Bal rengi ahşap parke. Doku 1,92 metrelik bir kareyi kaplar. */
export function woodTexture() {
  const size = 1024;
  const rows = 12;
  const rowH = size / rows;
  const t = draw(size, size, (g) => {
    const plank = (seed, x, y, w) => {
      const rand = randomFrom(seed);
      const light = 60 + rand() * 9;
      g.fillStyle = `hsl(${31 + rand() * 5} ${46 + rand() * 10}% ${light}%)`;
      g.fillRect(x, y, w, rowH);
      g.save();
      g.beginPath();
      g.rect(x, y, w, rowH);
      g.clip();
      for (let i = 0; i < 9; i++) {
        const gy = y + rand() * rowH;
        const bend = (rand() - 0.5) * 9;
        g.strokeStyle = `hsl(28 50% ${light - 14 - rand() * 10}% / ${0.12 + rand() * 0.16})`;
        g.lineWidth = 0.8 + rand() * 1.8;
        g.beginPath();
        g.moveTo(x, gy);
        g.bezierCurveTo(x + w * 0.3, gy + bend, x + w * 0.6, gy - bend, x + w, gy + bend * 0.4);
        g.stroke();
      }
      if (rand() > 0.72) {
        const kx = x + (0.2 + rand() * 0.6) * w;
        const ky = y + (0.3 + rand() * 0.4) * rowH;
        for (let r = 3; r > 0; r--) {
          g.fillStyle = `hsl(25 45% ${light - 26 + r * 4}% / 0.35)`;
          g.beginPath();
          g.ellipse(kx, ky, 4 + r * 4, 2 + r * 1.8, 0, 0, 7);
          g.fill();
        }
      }
      g.restore();
      g.fillStyle = 'hsl(27 45% 30% / 0.5)';
      g.fillRect(x, y, 1.6, rowH);
      g.fillRect(x, y, w, 1.6);
      g.fillStyle = 'hsl(40 80% 88% / 0.28)';
      g.fillRect(x + 1.6, y + 1.6, w, 1.4);
    };
    const rand = randomFrom(7);
    for (let r = 0; r < rows; r++) {
      const first = size * (0.3 + rand() * 0.4);
      const shift = rand() * size;
      [[0, first], [first, size - first]].forEach(([a, w], i) => {
        const x = (a + shift) % size;
        const seed = r * 2 + i + 100;
        plank(seed, x, r * rowH, w);
        // Sağdan taşan tahta soldan devam eder.
        if (x + w > size) plank(seed, x - size, r * rowH, w);
      });
    }
  });
  return repeating(t, 1.92);
}

/** Derzli fayans. Doku 1,2 metrelik bir kareyi kaplar. */
export function tileTexture() {
  const rand = randomFrom(21);
  const size = 512;
  const n = 4;
  const s = size / n;
  const t = draw(size, size, (g) => {
    g.fillStyle = '#c9c4b8';
    g.fillRect(0, 0, size, size);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const l = 93 + rand() * 4;
        const grad = g.createLinearGradient(x * s, y * s, (x + 1) * s, (y + 1) * s);
        grad.addColorStop(0, `hsl(40 14% ${l + 2}%)`);
        grad.addColorStop(1, `hsl(40 12% ${l - 3}%)`);
        g.fillStyle = grad;
        g.fillRect(x * s + 1.5, y * s + 1.5, s - 3, s - 3);
      }
    }
  });
  return repeating(t, 1.2);
}

/** Robotun kendi halı algılaması ya da eşya olarak konan halı için dokuma. */
export function rugTexture() {
  const rand = randomFrom(5);
  const t = draw(256, 256, (g) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 5200; i++) {
      g.fillStyle = `rgb(60 30 20 / ${rand() * 0.13})`;
      g.fillRect(rand() * 256, rand() * 256, 1.5, 4);
    }
  });
  return repeating(t, 0.5);
}

/** Kilim deseni: kenar suyu ve göbekte iç içe baklavalar. Tek parça olarak halıya oturur. */
export function kilimTexture() {
  const W = 720;
  const H = 1040;
  const t = draw(W, H, (g) => {
    const red = '#b32039';
    const cream = '#f1e2c4';
    const honey = '#dfa044';
    const teal = '#1f6f6b';
    const night = '#3b1a22';
    const rect = (inset, color) => {
      g.fillStyle = color;
      g.fillRect(inset, inset, W - 2 * inset, H - 2 * inset);
    };
    // Kilimde çapraz çizgi yoktur, basamak vardır: baklavalar kare kare işlenir.
    const diamond = (cx, cy, n, s, color) => {
      g.fillStyle = color;
      for (let i = -n; i <= n; i++) g.fillRect(cx + i * s - s / 2, cy - (n - Math.abs(i) + 0.5) * s, s, (2 * (n - Math.abs(i)) + 1) * s);
    };
    rect(0, night);
    rect(14, cream);
    const teeth = (inset, s, color) => {
      for (let x = inset + s; x < W - inset - s / 2; x += s * 2) {
        diamond(x, inset + s * 0.75, 2, s / 4, color);
        diamond(x, H - inset - s * 0.75, 2, s / 4, color);
      }
      for (let y = inset + s * 2; y < H - inset - s; y += s * 2) {
        diamond(inset + s * 0.75, y, 2, s / 4, color);
        diamond(W - inset - s * 0.75, y, 2, s / 4, color);
      }
    };
    teeth(14, 43, teal);
    rect(80, honey);
    rect(92, red);
    for (const cy of [H * 0.27, H * 0.5, H * 0.73]) {
      const cx = W / 2;
      const s = 14;
      diamond(cx, cy, 14, s, night);
      diamond(cx, cy, 13, s, cream);
      diamond(cx, cy, 10, s, teal);
      diamond(cx, cy, 7, s, honey);
      diamond(cx, cy, 4, s, red);
      diamond(cx, cy, 1, s, cream);
    }
    for (const x of [178, W - 178]) for (const y of [H * 0.155, H * 0.385, H * 0.615, H * 0.845]) {
      diamond(x, y, 5, 10, honey);
      diamond(x, y, 3, 10, night);
      diamond(x, y, 1, 10, cream);
    }
    const rand = randomFrom(11);
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = `rgb(${rand() > 0.5 ? '255 240 220' : '40 10 10'} / ${rand() * 0.09})`;
      g.fillRect(rand() * W, rand() * H, 7, 1.6);
    }
  });
  t.anisotropy = 8;
  return t;
}

/** İç içe halkalı hasır; yuvarlak halı için. */
export function braidTexture() {
  const S = 640;
  const t = draw(S, S, (g) => {
    const tones = ['#e0ad62', '#e8bd78', '#d79c4c', '#ecc98d'];
    for (let r = S / 2, i = 0; r > 0; r -= 11, i++) {
      g.fillStyle = i === 3 || i === 4 || i === 13 ? '#f6ead2' : tones[i % tones.length];
      g.beginPath();
      g.arc(S / 2, S / 2, r, 0, 7);
      g.fill();
      g.strokeStyle = 'rgb(110 66 20 / 0.28)';
      g.lineWidth = 1.5;
      g.stroke();
      g.strokeStyle = 'rgb(110 66 20 / 0.2)';
      const n = Math.max(6, Math.round((2 * Math.PI * r) / 15));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        g.beginPath();
        g.moveTo(S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r);
        g.lineTo(S / 2 + Math.cos(a + 5 / r) * (r - 11), S / 2 + Math.sin(a + 5 / r) * (r - 11));
        g.stroke();
      }
    }
  });
  t.anisotropy = 8;
  return t;
}

/** Zemine yazılan oda adı. Genişlik/yükseklik oranını da döndürür. */
export function labelTexture(title, detail) {
  const px = 128;
  const probe = document.createElement('canvas').getContext('2d');
  const big = `600 ${px}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  const small = `500 ${px * 0.42}px Barlow, Arial, sans-serif`;
  probe.font = big;
  const wide = probe.measureText(title).width;
  probe.font = small;
  const w = Math.ceil(Math.max(wide, probe.measureText(detail).width) + 24);
  const h = Math.ceil(px * 1.72);
  const texture = draw(w, h, (g) => {
    g.fillStyle = '#3a2413';
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.font = big;
    g.fillText(title, w / 2, px * 0.95);
    g.font = small;
    g.fillText(detail, w / 2, px * 1.5);
  });
  texture.anisotropy = 8;
  return { texture, ratio: w / h };
}

/** Robotun altındaki yumuşak gölge. */
export function blobTexture() {
  return draw(128, 128, (g) => {
    const grad = g.createRadialGradient(64, 64, 20, 64, 64, 64);
    grad.addColorStop(0, 'rgb(40 20 8 / 0.62)');
    grad.addColorStop(0.62, 'rgb(40 20 8 / 0.42)');
    grad.addColorStop(1, 'rgb(40 20 8 / 0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  });
}

/** Girilmez bölge için çapraz tarama. */
export function hatchTexture() {
  const t = draw(64, 64, (g) => {
    g.fillStyle = 'rgb(200 16 46 / 0.2)';
    g.fillRect(0, 0, 64, 64);
    g.strokeStyle = 'rgb(200 16 46 / 0.75)';
    g.lineWidth = 9;
    for (const o of [-64, 0, 64]) {
      g.beginPath();
      g.moveTo(o - 8, 72);
      g.lineTo(o + 72, -8);
      g.stroke();
    }
  });
  return repeating(t, 0.2);
}
