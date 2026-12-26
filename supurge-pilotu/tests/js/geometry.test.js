import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FILL, FLOOR, ROOM_BASE, WALL, buildHome, pointInLoop, signedArea } from '../../web/js/geometry.js';

/** Metin haritayı hücrelere çevirir. '#': duvar, '.': zemin, rakam: oda, 'x': dolgu. İlk satır en üst. */
function draw(rows, extra = {}) {
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  const cells = new Uint8Array(w * h);
  rows.forEach((row, i) => {
    [...row].forEach((c, x) => {
      const v = c === '#' ? WALL : c === '.' ? FLOOR : c === 'x' ? FILL : /\d/.test(c) ? ROOM_BASE + Number(c) : 0;
      cells[(h - 1 - i) * w + x] = v;
    });
  });
  return { w, h, left: 500, top: 500, res: 50, cells, rooms: {}, ...extra };
}

const line = (c, n) => c.repeat(n);
const room = (n, m, fill = '.') => [
  line('#', n + 2),
  ...Array.from({ length: m }, () => `#${line(fill, n)}#`),
  line('#', n + 2),
];

test('dikdörtgen oda: tek duvar halkası, dik köşeler, doğru alan', () => {
  const home = buildHome(draw(room(80, 60)));
  assert.equal(home.walls.length, 1);
  assert.equal(home.walls[0].holes.length, 1);
  assert.equal(home.walls[0].holes[0].length, 4, 'iç yüz dört köşe olmalı');
  assert.equal(home.walls[0].outer.length, 4, 'dış yüz dört köşe olmalı');
  assert.ok(Math.abs(-signedArea(home.walls[0].holes[0]) - 4 * 3) < 0.35);
  assert.ok(Math.abs(home.rooms[0].area - 12) < 1e-9);
});

test('merdivenli duvar düz çizgiye iner', () => {
  const rows = room(80, 60);
  // Sağ duvarın yarısı bir kare içeride başlasın.
  for (let i = 1; i <= 30; i++) rows[i] = `#${line('.', 79)}##`;
  const home = buildHome(draw(rows));
  assert.ok(home.walls[0].holes[0].length <= 5, `${home.walls[0].holes[0].length} köşe`);
});

test('pencereden kaçan lazer ışını zemine ve duvara dahil edilmez', () => {
  const rows = room(80, 60).map((r) => r + line(' ', 60));
  for (const i of [30, 31]) rows[i] = `#${line('.', 80)}${line('.', 50)}`;
  const home = buildHome(draw(rows));
  assert.ok(home.bounds.x1 - home.bounds.x0 < 4.7, `genişlik ${home.bounds.x1 - home.bounds.x0}`);
});

test('iki odanın arasındaki dolgu tek kalın duvar olur, kapı açık kalır', () => {
  const rows = [];
  rows.push(`${line('#', 62)}  ${line('#', 62)}`);
  for (let i = 0; i < 60; i++) {
    const door = i >= 25 && i < 43;
    rows.push(door ? `#${line('1', 62)}${line('2', 62)}#` : `#${line('1', 60)}#xx#${line('2', 60)}#`);
  }
  rows.push(`${line('#', 62)}  ${line('#', 62)}`);
  const home = buildHome(draw(rows, { rooms: { 1: 'Salon', 2: 'Mutfak' } }));
  assert.deepEqual(home.rooms.map((r) => [r.id, r.name, r.kind]), [[1, 'Salon', 'wood'], [2, 'Mutfak', 'tile']]);
  const mid = (home.bounds.x0 + home.bounds.x1) / 2;
  const inWall = (x, y) => home.walls.some((s) => pointInLoop([x, y], s.outer) && !s.holes.some((l) => pointInLoop([x, y], l)));
  assert.ok(inWall(mid, home.bounds.y1 - 0.6), 'duvarın içi dolu');
  assert.ok(!inWall(mid, home.bounds.y1 - 0.15 - 34 * 0.05), 'kapı açık');
  assert.ok(home.grid.clearance(mid, home.bounds.y1 - 0.15 - 34 * 0.05) > 0.3, 'robot kapıdan geçer');
});

test('zeminin ortasındaki tek kareler ayak, uzun parçalar alçak eşya sayılır', () => {
  const rows = room(80, 60);
  const put = (y, x, text) => {
    rows[y] = rows[y].slice(0, x) + text + rows[y].slice(x + text.length);
  };
  put(20, 20, '#');
  put(20, 30, '##');
  put(40, 20, line('#', 20));
  const home = buildHome(draw(rows));
  assert.equal(home.posts.length, 2);
  assert.equal(home.low.length, 1);
  assert.equal(home.walls.length, 1);
});

test('robot koordinatları gidiş dönüşte aynı kalır', () => {
  const home = buildHome(draw(room(80, 60), { robot: { x: 26500, y: 26400, a: 90 } }));
  const p = home.toWorld({ x: 26500, y: 26400, a: 90 });
  assert.deepEqual(home.toRobot(p.x, p.y), { x: 26500, y: 26400 });
  assert.ok(Math.abs(p.a - Math.PI / 2) < 1e-9);
  assert.ok(home.grid.isFloor(p.x, p.y));
});

test('duvara uzaklık metre cinsinden doğrudur', () => {
  const home = buildHome(draw(room(80, 60)));
  const { x1 } = home.bounds;
  const inner = x1 - 0.15; // duvar 3 kare
  assert.ok(Math.abs(home.grid.clearance(inner - 0.5, 0) - 0.5) < 0.03);
  const [nx, ny] = home.grid.normal(inner - 0.2, 0);
  assert.ok(nx < -0.99 && Math.abs(ny) < 0.1);
});

test('boş harita anlaşılır hata verir', () => {
  assert.throws(() => buildHome(draw([line(' ', 20), line(' ', 20)])), /zemin/);
});
