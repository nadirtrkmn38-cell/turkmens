// Süpürgenin hareket modeli ve ekrandaki robotu gerçek robotla eşitleyen izleyici.
//
// Komut robota giderken ve konum geri gelirken gecikme olur. Ekran bu gecikmeyi beklerse
// sürüş "lastik gibi" hissettirir. Bu yüzden ekrandaki robot komuta anında uyar (tahmin),
// robottan gerçek konum geldikçe de sessizce yerine çekilir (düzeltme).
//
// Birimler: metre, radyan, saniye. Artı dönüş sola (saat yönünün tersine).

export const ROBOT_RADIUS = 0.175;
export const MAX_SPEED = 0.3; // robotun uzaktan kumandada kabul ettiği üst sınır

const LAG = 0.24; // motorların komuta yetişme süresi
const HISTORY = 6; // saniye

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Konumu sabit hızla dt kadar ilerletir. */
function advance(p, v, w, dt) {
  const mid = p.a + (w * dt) / 2;
  p.x += v * Math.cos(mid) * dt;
  p.y += v * Math.sin(mid) * dt;
  p.a += w * dt;
}

/** Robotu duvarın içinden dışarı iter; duvara sürtünerek kaymayı sağlar. Değdiyse true. */
export function pushOut(p, grid, radius = ROBOT_RADIUS - 0.03) {
  let hit = false;
  for (let i = 0; i < 4; i++) {
    const c = grid.clearance(p.x, p.y);
    if (c >= radius) break;
    const [nx, ny] = grid.normal(p.x, p.y);
    if (!nx && !ny) break;
    p.x += nx * (radius - c);
    p.y += ny * (radius - c);
    hit = true;
  }
  return hit;
}

/** Komuta gecikmeyle uyan süpürge gövdesi. */
export class Body {
  constructor(pose = {}, lag = LAG) {
    this.x = pose.x || 0;
    this.y = pose.y || 0;
    this.a = pose.a || 0;
    this.v = 0;
    this.w = 0;
    this.lag = lag;
    this.touching = false;
  }

  step(dt, v, w, grid) {
    const k = 1 - Math.exp(-dt / this.lag);
    this.v += (v - this.v) * k;
    this.w += (w - this.w) * k;
    advance(this, this.v, this.w, dt);
    this.touching = grid ? pushOut(this, grid) : false;
  }
}

/**
 * Ekranda gösterilecek konumu tutar.
 *
 * `drive` kipinde komutlardan tahmin yürütür ve ölçümlerle düzeltir. `follow` kipinde
 * (robot kendi başına giderken) ölçümler arasında yumuşakça kayar.
 */
export class PoseTracker {
  constructor({ grid = null, latency = 0.12 } = {}) {
    this.grid = grid;
    this.latency = latency; // komutun robota ulaşma süresi (tahmini)
    this.mode = 'follow';
    this.reset({ x: 0, y: 0, a: 0 }, 0);
  }

  reset(pose, t) {
    this.time = t;
    this.body = new Body(pose);
    this.cmd = { v: 0, w: 0 };
    this.offset = { x: 0, y: 0, a: 0 };
    this.scaleV = 1;
    this.scaleW = 1;
    this.odo = 0; // tahmini toplam yol
    this.turn = 0; // tahmini toplam dönüş
    this.history = [];
    this.confirmed = null; // robotun bildirdiği son konum
    this.mark = { odo: 0, turn: 0 }; // o konum ilk geldiğinde tahminin sayaçları
    this.live = false; // sürerken konumun değiştiği en az bir kez görüldü mü
    this.doubt = null; // konumun değişmesi gerekirken aynısının ilk geldiği an
    this.stale = 1; // robotun haritayı yenilemeden aynı konumu yolladığı süre (öğrenilir)
    this.frozen = false; // robot gidiyor olmalı ama bildirdiği konum hiç değişmedi
    this.stuck = false; // konum bildiren robot sürüldüğü halde yerinde duruyor
    this.base = null; // hız öğrenmenin başladığı ölçüm
    this.glide = null;
    this.lastArrival = null;
    this.interval = 1;
    this.record();
  }

  setMode(mode) {
    if (mode === this.mode) return;
    const s = this.shown;
    this.mode = mode;
    this.glide = null;
    this.cmd = { v: 0, w: 0 };
    Object.assign(this.body, { x: s.x, y: s.y, a: s.a, v: 0, w: 0 });
    this.offset = { x: 0, y: 0, a: 0 };
    this.history = [];
    this.base = null;
    this.mark = { odo: this.odo, turn: this.turn };
    this.doubt = null;
    this.frozen = false;
    this.stuck = false;
    this.record();
  }

  command(v, w) {
    this.cmd = { v, w };
  }

  record() {
    const { x, y, a, touching } = this.body;
    this.history.push({ t: this.time, x, y, a, odo: this.odo, turn: this.turn, touching });
    while (this.history.length > 2 && this.history[0].t < this.time - HISTORY) this.history.shift();
  }

  /** Tahmini `t` anına kadar ilerletir. */
  update(t) {
    let left = clamp(t - this.time, 0, 0.5);
    const fade = Math.exp(-left / 0.28);
    this.offset.x *= fade;
    this.offset.y *= fade;
    this.offset.a *= fade;
    if (this.mode === 'drive') {
      while (left > 1e-6) {
        const dt = Math.min(left, 1 / 60);
        this.body.step(dt, this.cmd.v * this.scaleV, this.cmd.w * this.scaleW, this.grid);
        this.odo += Math.abs(this.body.v) * dt;
        this.turn += Math.abs(this.body.w) * dt;
        left -= dt;
      }
    }
    this.time = t;
    this.record();
  }

  /** Tahminin geçmişteki hali (ara değerli). */
  at(t) {
    const h = this.history;
    if (t <= h[0].t) return h[0];
    if (t >= h[h.length - 1].t) return h[h.length - 1];
    let i = h.length - 1;
    while (h[i - 1].t > t) i--;
    const p = h[i - 1];
    const q = h[i];
    const u = q.t > p.t ? (t - p.t) / (q.t - p.t) : 0;
    const mix = (k) => p[k] + (q[k] - p[k]) * u;
    return { t, x: mix('x'), y: mix('y'), a: mix('a'), odo: mix('odo'), turn: mix('turn'), touching: q.touching };
  }

  /**
   * Robotun `t` anındaki gerçek konumunu işler. `pose.a` null olabilir (eski robotlar).
   * Ekrandaki konum birden zıpladıysa true döner.
   */
  measure(pose, t) {
    const last = this.confirmed;
    const same =
      last &&
      Math.hypot(pose.x - last.x, pose.y - last.y) < 0.004 &&
      (pose.a == null || last.a == null || Math.abs(wrap(pose.a - last.a)) < 0.012);
    if (this.mode === 'follow') return this.follow(pose, t);

    const pred = this.at(t - this.latency);
    const drove = Math.max((pred.odo - this.mark.odo) / 0.1, (pred.turn - this.mark.turn) / 0.25);
    const late = same && drove > 0.3;
    if (late) {
      // Konum değişmeliydi ama aynısı geldi. Robot haritasını daha yenilememiş ya da sürülürken
      // hiç bildirmiyor olabilir: eski yere geri çekme, tahminle devam et. Konum bildirdiği
      // bilinen robotta bekleme uzarsa robot gerçekten yerinde duruyordur.
      this.doubt ??= t;
      this.frozen = !this.live && drove > 1;
      if (!this.live || t - this.doubt < clamp(this.stale * 2, 0.8, 4)) return false;
    } else if (!same) {
      if (last && drove > 0.3) {
        const wait = this.doubt == null ? 0 : t - this.doubt;
        this.stale = Math.min(2, Math.max(wait, this.stale * 0.85));
        this.live = true;
      }
      this.mark = { odo: pred.odo, turn: pred.turn };
    }
    if (!late) this.doubt = null;
    this.frozen = false;
    this.stuck = late;
    this.confirmed = { ...pose, t };
    this.calibrate(pose, t, pred);

    const moving = Math.abs(this.body.v) > 0.02 || Math.abs(this.body.w) > 0.1;
    const gain = moving ? 0.55 : 1;
    const da = pose.a == null ? 0 : wrap(pose.a - pred.a) * gain;
    const cos = Math.cos(da);
    const sin = Math.sin(da);
    const shiftX = pred.x + (pose.x - pred.x) * gain;
    const shiftY = pred.y + (pose.y - pred.y) * gain;
    const move = (p) => {
      const dx = p.x - pred.x;
      const dy = p.y - pred.y;
      p.x = shiftX + cos * dx - sin * dy;
      p.y = shiftY + sin * dx + cos * dy;
      p.a += da;
    };
    const shown = this.shown;
    const anchor = { ...pred };
    for (const p of this.history) if (p !== pred) move(p);
    if (this.history.includes(pred)) Object.assign(pred, { x: shiftX, y: shiftY, a: anchor.a + da });
    move(this.body);
    return this.settle(shown);
  }

  /** Düzeltmeyi ekranda yumuşatır: fark önce korunur, sonra sönümlenir. */
  settle(shown) {
    this.offset = { x: shown.x - this.body.x, y: shown.y - this.body.y, a: wrap(shown.a - this.body.a) };
    const jumped = Math.hypot(this.offset.x, this.offset.y) > 1.2;
    if (jumped) this.offset = { x: 0, y: 0, a: 0 };
    return jumped;
  }

  /**
   * Tahmin ile gerçek arasındaki sistemli hız farkını öğrenir (halı, pil, model farkı).
   * Tek ölçüm arası çok kısa olduğundan yeterince yol birikene kadar bekler.
   */
  calibrate(pose, t, pred) {
    const base = this.base;
    if (!base || pred.touching || t - base.t > HISTORY - 1.5) {
      this.base = { pose, t };
      return;
    }
    const from = this.at(base.t - this.latency);
    const predicted = Math.hypot(pred.x - from.x, pred.y - from.y);
    const straight = pred.odo - from.odo < predicted * 1.1;
    const turned = pred.a - from.a;
    const learn = (scale, ratio) =>
      ratio > 0.5 && ratio < 1.8 ? clamp(scale * (1 + 0.35 * (ratio - 1)), 0.6, 1.5) : scale;
    if (predicted > 0.3 && straight) {
      this.scaleV = learn(this.scaleV, Math.hypot(pose.x - base.pose.x, pose.y - base.pose.y) / predicted);
      this.base = null;
    }
    if (pose.a != null && base.pose.a != null && Math.abs(turned) > 0.5 && Math.abs(turned) < 2.4) {
      this.scaleW = learn(this.scaleW, wrap(pose.a - base.pose.a) / turned);
      this.base = null;
    }
    if (!this.base) this.base = { pose, t };
  }

  follow(pose, t) {
    const shown = this.shown;
    if (this.lastArrival != null) this.interval = clamp(this.time - this.lastArrival, 0.2, 2.5);
    this.lastArrival = this.time;
    this.confirmed = { ...pose, t };
    let a = pose.a;
    const dist = Math.hypot(pose.x - shown.x, pose.y - shown.y);
    if (a == null) a = dist > 0.05 ? Math.atan2(pose.y - shown.y, pose.x - shown.x) : shown.a;
    const jumped = dist > 1.5;
    this.glide = {
      from: jumped ? { ...pose, a } : shown,
      to: { x: pose.x, y: pose.y, a: shown.a + wrap(a - shown.a) },
      t0: this.time,
      dt: this.interval * 1.1,
    };
    Object.assign(this.body, this.glide.to);
    this.offset = { x: 0, y: 0, a: 0 };
    return jumped;
  }

  /** Ekranda çizilecek konum. */
  get shown() {
    if (this.mode === 'follow' && this.glide) {
      const { from, to, t0, dt } = this.glide;
      const u = clamp((this.time - t0) / dt, 0, 1);
      return { x: from.x + (to.x - from.x) * u, y: from.y + (to.y - from.y) * u, a: from.a + (to.a - from.a) * u };
    }
    const { x, y, a } = this.body;
    return { x: x + this.offset.x, y: y + this.offset.y, a: a + this.offset.a };
  }

  /** Ekrandaki anlık hız (gösterge ve ses için). */
  get speed() {
    if (this.mode === 'follow' && this.glide) {
      const { from, to, t0, dt } = this.glide;
      return this.time - t0 < dt ? Math.hypot(to.x - from.x, to.y - from.y) / dt : 0;
    }
    return this.body.touching ? 0 : Math.abs(this.body.v);
  }
}

export const GEARS = {
  slow: { v: 0.12, w: 0.9 },
  normal: { v: 0.2, w: 1.3 },
  fast: { v: 0.3, w: 1.6 },
};

/** Gaz ve direksiyonu (−1…1) robotun hız komutuna çevirir; ani sıçramaları yumuşatır. */
export class Throttle {
  constructor() {
    this.v = 0;
    this.w = 0;
  }

  stop() {
    this.v = 0;
    this.w = 0;
  }

  step(dt, { forward, turn }, gear, limit = Infinity) {
    // Sert dönerken biraz yavaşla: tekerlerin üst hızını aşmamak için.
    let v = clamp(forward, -1, 1) * gear.v * (1 - 0.35 * Math.abs(turn));
    v = clamp(v, -limit, limit);
    const w = clamp(turn, -1, 1) * gear.w;
    const braking = Math.abs(v) < Math.abs(this.v) || v * this.v < 0;
    const dv = (braking ? 1.6 : 0.8) * dt;
    const dw = 9 * dt;
    this.v += clamp(v - this.v, -dv, dv);
    this.w += clamp(w - this.w, -dw, dw);
    if (Math.abs(this.v) < 1e-4) this.v = 0;
    if (Math.abs(this.w) < 1e-3) this.w = 0;
    return { v: this.v, w: this.w };
  }
}

/** Önünde duvar varken izin verilen üst hız. Robotu hiçbir zaman tamamen durdurmaz. */
export function wallLimit(pose, direction, grid) {
  const dx = Math.cos(pose.a) * direction;
  const dy = Math.sin(pose.a) * direction;
  for (let s = 0; s <= 0.6; s += 0.05) {
    if (grid.clearance(pose.x + dx * s, pose.y + dy * s) < ROBOT_RADIUS - 0.02) {
      return clamp(0.07 + (s - 0.05) * 0.5, 0.07, MAX_SPEED);
    }
  }
  return MAX_SPEED;
}
