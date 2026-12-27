import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Body, GEARS, MAX_SPEED, PoseTracker, Throttle, wrap } from '../../web/js/motion.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} ≈ ${b} (±${tol})`);

/** Gerçek robotu taklit eder: komut gecikmeli ulaşır, konum gecikmeli ve seyrek döner. */
function simulate({ seconds, command, period = 0.4, delay = 0.15, latency = 0.1, scaleV = 1, scaleW = 1, report }) {
  const real = new Body({ x: 0, y: 0, a: 0 });
  const tracker = new PoseTracker({ latency });
  tracker.reset({ x: 0, y: 0, a: 0 }, 0);
  tracker.setMode('drive');
  tracker.measure({ x: 0, y: 0, a: 0 }, 0);
  const dt = 1 / 60;
  const sent = [];
  const inbox = [];
  let next = period;
  let largestStep = 0;
  let furthest = 0;
  let retreat = 0;
  let previous = tracker.shown;
  for (let t = 0; t < seconds; t += dt) {
    const c = command(t);
    sent.push({ t: t + latency, ...c });
    while (sent.length > 1 && sent[1].t <= t) sent.shift();
    const active = sent[0].t <= t ? sent[0] : { v: 0, w: 0 };
    real.step(dt, active.v * scaleV, active.w * scaleW);
    if (t >= next) {
      const pose = report ? report(real) : { x: real.x, y: real.y, a: wrap(real.a) };
      inbox.push({ due: t + delay, t, pose });
      next += period;
    }
    tracker.command(c.v, c.w);
    tracker.update(t);
    while (inbox.length && inbox[0].due <= t) {
      const m = inbox.shift();
      tracker.measure(m.pose, m.t);
    }
    const s = tracker.shown;
    largestStep = Math.max(largestStep, Math.hypot(s.x - previous.x, s.y - previous.y));
    furthest = Math.max(furthest, s.x);
    retreat = Math.max(retreat, furthest - s.x);
    previous = s;
  }
  return { real, tracker, largestStep, retreat };
}

test('artı dönüş sola, ileri komut +x yönünde', () => {
  const b = new Body({ x: 0, y: 0, a: 0 });
  for (let i = 0; i < 120; i++) b.step(1 / 60, 0.2, 0.5);
  assert.ok(b.x > 0.2 && b.y > 0.05 && b.a > 0.7);
});

test('ekrandaki robot komuta aynı karede tepki verir', () => {
  const tracker = new PoseTracker({ latency: 0.3 });
  tracker.reset({ x: 0, y: 0, a: 0 }, 0);
  tracker.setMode('drive');
  tracker.command(0.3, 0);
  tracker.update(1 / 60);
  assert.ok(tracker.shown.x > 0);
});

test('kavisli sürüşte tahmin gerçek konumda buluşur', () => {
  const command = (t) => (t < 7 ? { v: 0.2, w: Math.sin(t) * 0.8 } : { v: 0, w: 0 });
  const { real, tracker } = simulate({ seconds: 9, command });
  near(tracker.shown.x, real.x, 0.02, 'x');
  near(tracker.shown.y, real.y, 0.02, 'y');
  near(wrap(tracker.shown.a - real.a), 0, 0.03, 'açı');
});

test('robot %20 yavaş gidiyorsa ölçek öğrenilir ve sonuç yine doğru olur', () => {
  const command = (t) => (t < 14 ? { v: 0.25, w: 0.15 } : { v: 0, w: 0 });
  const { real, tracker } = simulate({ seconds: 16, command, scaleV: 0.8, scaleW: 0.9 });
  near(tracker.scaleV, 0.8, 0.08, 'hız ölçeği');
  near(tracker.shown.x, real.x, 0.03, 'x');
  near(tracker.shown.y, real.y, 0.03, 'y');
});

test('düzeltmeler ekranda sıçrama yapmaz', () => {
  const command = () => ({ v: 0.3, w: 0.3 });
  const { largestStep } = simulate({ seconds: 10, command, scaleV: 0.75, scaleW: 0.8, period: 1.2, delay: 0.5 });
  assert.ok(largestStep < 0.03, `en büyük adım ${largestStep}`);
});

test('sürerken konum bildirmeyen robotta ekran başa sarmaz, tahminle sürer', () => {
  const command = () => ({ v: 0.2, w: 0 });
  const { tracker } = simulate({ seconds: 6, command, report: () => ({ x: 0, y: 0, a: 0 }) });
  assert.equal(tracker.frozen, true);
  assert.ok(tracker.shown.x > 1);
});

test('konum bildirmeyen robot durunca da ekran eski yere dönmez', () => {
  const command = (t) => ({ v: t < 4 ? 0.2 : 0, w: 0 });
  const { tracker } = simulate({ seconds: 16, command, report: () => ({ x: 0, y: 0, a: 0 }) });
  assert.ok(tracker.shown.x > 0.7, `x ${tracker.shown.x}`);
});

test('konumu daha önce güncellenen robot takılırsa ekran da geri gelir', () => {
  const command = () => ({ v: 0.2, w: 0 });
  let stuck = null;
  const report = (r) => {
    if (r.x > 0.6 && !stuck) stuck = { x: 0.6, y: 0, a: 0 };
    return stuck || { x: r.x, y: r.y, a: r.a };
  };
  const { tracker } = simulate({ seconds: 8, command, report });
  assert.equal(tracker.frozen, false);
  assert.equal(tracker.stuck, true);
  assert.ok(tracker.shown.x < 0.8, `x ${tracker.shown.x}`);
});

test('robot haritasını seyrek yenilerse ekran geri zıplamaz', () => {
  const command = (t) => ({ v: t < 14 ? 0.2 : 0, w: 0 });
  let held = { x: 0, y: 0, a: 0 };
  let polls = 0;
  const report = (r) => {
    if (polls++ % 5 === 4) held = { x: r.x, y: r.y, a: r.a }; // 0,3 sn'de bir sorulur, 1,5 sn'de bir yenilenir
    return held;
  };
  const { real, tracker, retreat } = simulate({ seconds: 18, command, period: 0.3, report });
  assert.ok(retreat < 0.03, `en çok ${retreat} geri gitti`);
  near(tracker.shown.x, real.x, 0.02, 'x');
});

test('robot kendi giderken ölçümler arasında akıcı kayar', () => {
  const tracker = new PoseTracker();
  tracker.reset({ x: 0, y: 0, a: 0 }, 0);
  let previous = 0;
  let largest = 0;
  for (let i = 1; i <= 600; i++) {
    const t = i / 60;
    tracker.update(t);
    if (i % 60 === 0) tracker.measure({ x: t * 0.25, y: 0, a: null }, t - 0.2);
    largest = Math.max(largest, tracker.shown.x - previous);
    assert.ok(tracker.shown.x >= previous - 1e-9);
    previous = tracker.shown.x;
  }
  assert.ok(largest < 0.012, `en büyük adım ${largest}`);
  near(tracker.shown.x, 2.25, 0.3);
});

test('gaz yumuşak artar, vites sınırını ve robot sınırını aşmaz', () => {
  const th = new Throttle();
  const first = th.step(1 / 60, { forward: 1, turn: 0 }, GEARS.fast);
  assert.ok(first.v > 0 && first.v < 0.05);
  let c;
  for (let i = 0; i < 120; i++) c = th.step(1 / 60, { forward: 5, turn: 0 }, GEARS.fast);
  assert.ok(c.v <= MAX_SPEED + 1e-9);
  near(c.v, 0.3, 1e-6);
  for (let i = 0; i < 60; i++) c = th.step(1 / 60, { forward: 0, turn: 0 }, GEARS.fast);
  assert.deepEqual(c, { v: 0, w: 0 });
});
