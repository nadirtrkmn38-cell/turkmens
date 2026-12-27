// Demo için sanal süpürge. Gerçek robot gibi davranır: komutları gecikmeyle alır, verilen
// hıza tam uymaz, konumunu ara ara ve gecikmeli bildirir, duvara çarpınca kayar.

import { Body, clamp, wrap } from './motion.js';

const PASSABLE = 0.165; // robot merkezinin duvara en az uzaklığı

/** Izgara üzerinde A* ile duvarlardan uzak duran yol. Bulunamazsa null. */
export function planPath(grid, from, to) {
  const { w, h, res, dist } = grid;
  const n = w * h;
  const clear = (k) => (dist[k] - 0.5) * res;
  const index = (p) => {
    const [cx, cy] = grid.cell(p.x, p.y);
    return clamp(Math.floor(cy), 0, h - 1) * w + clamp(Math.floor(cx), 0, w - 1);
  };
  const open = (k) => grid.floor[k] === 1 && clear(k) >= PASSABLE;
  const nearest = (start) => {
    const seen = new Set([start]);
    const queue = [start];
    for (let i = 0; i < queue.length && i < 4000; i++) {
      const k = queue[i];
      if (open(k)) return k;
      for (const d of [1, -1, w, -w]) {
        const q = k + d;
        if (q >= 0 && q < n && !seen.has(q)) {
          seen.add(q);
          queue.push(q);
        }
      }
    }
    return -1;
  };
  const start = nearest(index(from));
  const goal = nearest(index(to));
  if (start < 0 || goal < 0) return null;

  const cost = new Float32Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const gx = goal % w;
  const gy = Math.floor(goal / w);
  const guess = (k) => {
    const dx = Math.abs((k % w) - gx);
    const dy = Math.abs(Math.floor(k / w) - gy);
    return Math.max(dx, dy) + 0.414 * Math.min(dx, dy);
  };
  const heap = [];
  const push = (f, k) => {
    let i = heap.length;
    heap.push([f, k]);
    while (i) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  cost[start] = 0;
  push(guess(start), start);
  const closed = new Uint8Array(n);
  while (heap.length) {
    const [, k] = pop();
    if (closed[k]) continue;
    closed[k] = 1;
    if (k === goal) break;
    for (const [d, len] of [[1, 1], [-1, 1], [w, 1], [-w, 1], [w + 1, 1.414], [w - 1, 1.414], [1 - w, 1.414], [-w - 1, 1.414]]) {
      const q = k + d;
      if (q < 0 || q >= n || closed[q] || !open(q)) continue;
      const c = cost[k] + len * (1 + 5 * Math.max(0, 0.32 - clear(q)));
      if (c < cost[q]) {
        cost[q] = c;
        prev[q] = k;
        push(c + guess(q), q);
      }
    }
  }
  if (!closed[goal]) return null;

  const points = [];
  for (let k = goal; k >= 0; k = prev[k]) {
    points.push({ x: ((k % w) + 0.5 - grid.ox) * res, y: (Math.floor(k / w) + 0.5 - grid.oy) * res });
  }
  points.reverse();
  const visible = (a, b) => {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (res * 0.7));
    for (let i = 1; i < steps; i++) {
      const u = i / steps;
      if (grid.clearance(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u) < PASSABLE + 0.02) return false;
    }
    return true;
  };
  const path = [points[0]];
  let at = 0;
  while (at < points.length - 1) {
    let next = at + 1;
    for (let i = points.length - 1; i > at + 1; i--) {
      if (visible(points[at], points[i])) {
        next = i;
        break;
      }
    }
    path.push(points[next]);
    at = next;
  }
  return path;
}

export class VirtualRobot {
  /** emit(tür, veri): 'pose' ve 'status' olaylarını bildirir. Konumlar dünya koordinatlarıdır. */
  constructor({ grid, pose, dock, emit, random = Math.random, latency = 0.08, report = 0.3 }) {
    this.grid = grid;
    this.body = new Body(pose, 0.26);
    this.dock = dock; // {x, y, a}: istasyonun yeri ve önünün baktığı yön
    this.emit = emit;
    this.random = random;
    this.latency = latency;
    this.reportEvery = report;
    this.time = 0;
    this.nextReport = 0;
    this.nextStatus = 0;
    this.inbox = [];
    this.outbox = [];
    this.cmd = { v: 0, w: 0, until: 0 };
    this.path = null;
    this.state = 'idle';
    this.battery = 92;
  }

  /** Komut gecikmeyle işlenir. */
  send(type, data = {}) {
    this.inbox.push({ due: this.time + this.latency, type, data });
  }

  handle({ type, data }) {
    if (type === 'rc') {
      this.path = null;
      this.cmd = { v: 0, w: 0, until: 0 };
      this.setState(data.on ? 'remote' : 'idle');
    } else if (type === 'drive' && this.state === 'remote') {
      this.cmd = { v: data.v, w: data.w, until: this.time + 0.6 };
    } else if (type === 'stop') {
      this.cmd = { v: 0, w: 0, until: 0 };
      if (this.path) {
        this.path = null;
        this.setState('idle');
      }
    } else if (type === 'goto') {
      this.travel([data], 'goto');
    } else if (type === 'dock' && this.dock) {
      const { x, y, a } = this.dock;
      const front = { x: x + Math.cos(a) * 0.62, y: y + Math.sin(a) * 0.62 };
      const parked = { x: x + Math.cos(a) * 0.17, y: y + Math.sin(a) * 0.17, exact: true };
      this.travel([front, parked], 'returning');
    } else if (type === 'find') {
      this.emit('found', {});
    }
  }

  travel(stops, state) {
    const path = planPath(this.grid, this.body, stops[0]);
    if (!path) {
      this.emit('error', { code: 'no_path' });
      return;
    }
    this.path = [...path.slice(1), ...stops.slice(1)];
    this.setState(state);
  }

  setState(state) {
    this.state = state;
    this.nextStatus = 0;
  }

  step(dt) {
    this.time += dt;
    while (this.inbox.length && this.inbox[0].due <= this.time) this.handle(this.inbox.shift());

    let v = 0;
    let w = 0;
    if (this.state === 'remote' && this.time < this.cmd.until) {
      ({ v, w } = this.cmd);
    } else if (this.path) {
      ({ v, w } = this.steer());
    }
    // Gerçek robot da verilen hıza tam uymaz.
    const docking = this.path && this.path[0].exact;
    this.body.step(dt, v * 0.95, w * 1.04, docking || this.state === 'charging' ? null : this.grid);
    if (v || w) this.battery = Math.max(5, this.battery - dt / 45);
    if (this.state === 'charging') this.battery = Math.min(100, this.battery + dt / 6);

    if (this.time >= this.nextReport) {
      this.nextReport = this.time + this.reportEvery;
      const noise = () => (this.random() - 0.5) * 0.008;
      this.outbox.push({
        due: this.time + this.latency,
        at: this.time,
        x: this.body.x + noise(),
        y: this.body.y + noise(),
        a: wrap(this.body.a + noise()),
      });
    }
    while (this.outbox.length && this.outbox[0].due <= this.time) {
      const { at, x, y, a } = this.outbox.shift();
      this.emit('pose', { x, y, a, age: this.time - at });
    }
    if (this.time >= this.nextStatus) {
      this.nextStatus = this.time + 2;
      this.emit('status', { state: this.state, battery: Math.round(this.battery) });
    }
  }

  steer() {
    const target = this.path[0];
    const dx = target.x - this.body.x;
    const dy = target.y - this.body.y;
    const dist = Math.hypot(dx, dy);
    if (dist < (this.path.length > 1 ? 0.06 : 0.03)) {
      this.path.shift();
      if (!this.path.length) {
        const docked = this.state === 'returning';
        this.path = null;
        this.setState(docked ? 'charging' : 'idle');
        return { v: 0, w: 0 };
      }
      return this.steer();
    }
    const turn = wrap(Math.atan2(dy, dx) - this.body.a);
    const w = clamp(turn * 3, -1.6, 1.6);
    const v = Math.abs(turn) > 0.35 ? 0 : clamp(dist * 1.4, 0.05, 0.28);
    return { v, w };
  }
}
