// Üç kamera: takip, süpürge gözü, kuşbakışı. Bir de açılış ekranındaki yavaş dönüş.

import * as THREE from '../vendor/three/three.module.min.js';
import { at } from './house.js';
import { clamp, wrap } from './motion.js';

export const VIEWS = {
  chase: { wall: 0.5, cut: 1, fov: 46 },
  eye: { wall: 2.5, cut: 0, fov: 74 },
  top: { wall: 0.75, cut: 0, fov: 34 },
  title: { wall: 0.95, cut: 0, fov: 32 },
};

const ease = (t) => t * t * (3 - 2 * t);

/** Dikey ekranda yatay açı çok daralmasın diye görüş açısını genişletir. */
const widen = (fov, aspect) => (aspect < 1 ? Math.min(fov * (1 + (1 - aspect) * 0.45), 96) : fov);

export class Rig {
  constructor(camera) {
    this.camera = camera;
    this.mode = 'title';
    this.bounds = { x0: -4, y0: -4, x1: 4, y1: 4 };
    this.heading = 0;
    this.focus = new THREE.Vector3();
    this.look = { yaw: 0, pitch: 0.6, zoom: 1 };
    this.pan = { x: 0, y: 0, zoom: 1 };
    this.time = 0;
    this.frame = { w: 1, h: 1 }; // görüntünün sığması gereken alan (tuvale oranla)
    this.facing = Math.PI / 2; // kameranın haritada baktığı yön (radyan)
    this.idle = 10;
    this.blend = 1;
    this.pose = { pos: new THREE.Vector3(0, 8, 8), target: new THREE.Vector3(), fov: 34, cx: 0, cy: 0 };
    this.from = null;
    this.wall = VIEWS.title.wall;
    this.cut = 0;
    this.still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.look.yaw = 0;
    this.pan = { x: 0, y: 0, zoom: 1 };
    this.from = { ...this.pose, pos: this.pose.pos.clone(), target: this.pose.target.clone() };
    this.blend = this.still ? 1 : 0;
  }

  /** Parmak ya da fare sürüklemesi (piksel). */
  drag(dx, dy, viewHeight) {
    this.idle = 0;
    if (this.mode === 'top') {
      const metres = (2 * this.distance * Math.tan((VIEWS.top.fov * Math.PI) / 360)) / viewHeight;
      this.pan.x -= dx * metres;
      this.pan.y += dy * metres * 1.1;
      const w = (this.bounds.x1 - this.bounds.x0) / 2;
      const h = (this.bounds.y1 - this.bounds.y0) / 2;
      this.pan.x = clamp(this.pan.x, -w, w);
      this.pan.y = clamp(this.pan.y, -h, h);
    } else {
      this.look.yaw = wrap(this.look.yaw - dx * 0.006);
      this.look.pitch = clamp(this.look.pitch + dy * 0.004, 0.22, 1.35);
    }
  }

  zoomBy(factor) {
    this.idle = 0;
    if (this.mode === 'top') this.pan.zoom = clamp(this.pan.zoom * factor, 0.8, 6);
    else this.look.zoom = clamp(this.look.zoom / factor, 0.55, 3.2);
  }

  /** robot: {x, y, a} harita koordinatlarında. moving: sürülüyor mu. */
  update(dt, robot, moving, aspect) {
    this.idle += dt;
    this.time += dt;
    const turn = wrap(robot.a - this.heading);
    this.heading += turn * (1 - Math.exp(-dt / 0.28));
    if (this.mode === 'chase' && moving && this.idle > 1.2) this.look.yaw *= Math.exp(-dt / 0.6);
    if (this.mode === 'eye' && this.idle > 1) this.look.yaw *= Math.exp(-dt / 0.35);

    const goal = { cx: 0, cy: 0, ...this[this.mode](robot, aspect) };
    const view = VIEWS[this.mode];
    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt / 0.9);
      const t = ease(this.blend);
      this.pose.pos.lerpVectors(this.from.pos, goal.pos, t);
      // Düz çizgi yerine yay çiz: kamera duvarların içinden geçmesin.
      this.pose.pos.y += Math.sin(t * Math.PI) * 0.8;
      this.pose.target.lerpVectors(this.from.target, goal.target, t);
      this.pose.fov = this.from.fov + (view.fov - this.from.fov) * t;
      this.pose.cx = this.from.cx + (goal.cx - this.from.cx) * t;
      this.pose.cy = this.from.cy + (goal.cy - this.from.cy) * t;
    } else {
      Object.assign(this.pose, goal, { fov: view.fov });
    }
    const k = this.still ? 1 : 1 - Math.exp(-dt / 0.22);
    this.wall += (view.wall - this.wall) * k;
    this.cut += (view.cut - this.cut) * k;

    const c = this.camera;
    c.position.copy(this.pose.pos);
    c.lookAt(this.pose.target);
    const lx = this.pose.target.x - this.pose.pos.x;
    const lz = this.pose.target.z - this.pose.pos.z;
    this.facing = Math.atan2(-lz, lx);
    const fov = widen(this.pose.fov, aspect);
    // Uzaktan bakarken yakın düzlem ileri alınır ki üst üste yüzeyler titreşmesin.
    const near = clamp(this.pose.pos.y * 0.08, 0.02, 0.6);
    if (Math.abs(c.fov - fov) > 0.01 || c.aspect !== aspect || Math.abs(c.near - near) > 0.005) {
      c.fov = fov;
      c.aspect = aspect;
      c.near = near;
      c.updateProjectionMatrix();
    }
  }

  chase(robot, aspect) {
    const a = this.heading + this.look.yaw;
    const d = (aspect < 1 ? 2.3 : 2.15) * this.look.zoom;
    const dir = [Math.cos(a), Math.sin(a)];
    const flat = Math.cos(this.look.pitch) * d;
    const pos = at(robot.x - dir[0] * flat, robot.y - dir[1] * flat, Math.sin(this.look.pitch) * d);
    const ahead = 0.32;
    return {
      pos,
      target: at(robot.x + dir[0] * ahead, robot.y + dir[1] * ahead, 0.06),
    };
  }

  eye(robot) {
    const a = robot.a + this.look.yaw;
    const x = robot.x + Math.cos(robot.a) * 0.09;
    const y = robot.y + Math.sin(robot.a) * 0.09;
    return {
      pos: at(x, y, 0.125),
      target: at(x + Math.cos(a), y + Math.sin(a), 0.2),
    };
  }

  /**
   * Evin tamamının ekrandaki alana sığdığı en yakın uzaklık ve o uzaklıkta görüntünün merkezi.
   * Kamera eve `angle` yönünden ve dikeyden `tilt` kadar yatık bakar.
   */
  fit(baseFov, aspect, tilt, angle) {
    const { x0, y0, x1, y1 } = this.bounds;
    const key = [baseFov, aspect, tilt, angle, x0, y0, x1, y1, this.frame.w, this.frame.h].join();
    if (this.fitted?.key === key) return this.fitted;
    const tan = Math.tan((widen(baseFov, aspect) * Math.PI) / 360);
    const back = [Math.sin(angle) * Math.sin(tilt), Math.cos(tilt), Math.cos(angle) * Math.sin(tilt)];
    const right = [Math.cos(angle), 0, -Math.sin(angle)];
    const up = [-Math.sin(angle) * Math.cos(tilt), Math.sin(tilt), -Math.cos(angle) * Math.cos(tilt)];
    const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    const corners = [];
    for (const x of [(x0 - x1) / 2, (x1 - x0) / 2]) {
      for (const z of [(y0 - y1) / 2, (y1 - y0) / 2]) for (const h of [-0.1, 1.05]) corners.push([x, h, z]);
    }
    const box = (d) => {
      let [l, r, b, t] = [Infinity, -Infinity, Infinity, -Infinity];
      for (const p of corners) {
        const depth = d - dot(p, back);
        const u = dot(p, right) / (depth * tan * aspect);
        const v = dot(p, up) / (depth * tan);
        l = Math.min(l, u);
        r = Math.max(r, u);
        b = Math.min(b, v);
        t = Math.max(t, v);
      }
      return { l, r, b, t };
    };
    let lo = Math.max(...corners.map((p) => dot(p, back))) + 0.5;
    let hi = lo + 400;
    for (let i = 0; i < 26; i++) {
      const mid = (lo + hi) / 2;
      const { l, r, b, t } = box(mid);
      if ((r - l) / 2 > this.frame.w * 0.92 || (t - b) / 2 > this.frame.h * 0.88) lo = mid;
      else hi = mid;
    }
    const { l, r, b, t } = box(hi);
    this.fitted = { key, distance: hi, cx: (l + r) / 2, cy: (b + t) / 2 };
    return this.fitted;
  }

  /** target noktasına verilen yönden ve uzaklıktan bakan kamera yeri. */
  orbit(target, tilt, angle, d) {
    const side = Math.sin(tilt) * d;
    return new THREE.Vector3(
      target.x + Math.sin(angle) * side,
      target.y + Math.cos(tilt) * d,
      target.z + Math.cos(angle) * side,
    );
  }

  centre() {
    return [(this.bounds.x0 + this.bounds.x1) / 2, (this.bounds.y0 + this.bounds.y1) / 2];
  }

  top(robot, aspect) {
    const { zoom } = this.pan;
    const tilt = 0.42;
    const { distance, cx, cy } = this.fit(VIEWS.top.fov, aspect, tilt, 0);
    this.distance = distance / zoom;
    const [mx, my] = this.centre();
    // Yakınlaştıkça görüntü süpürgeyi izler.
    const u = clamp((zoom - 1) / 0.8, 0, 1);
    const target = at(mx + (robot.x - mx) * u + this.pan.x, my + (robot.y - my) * u + this.pan.y, 0);
    return { pos: this.orbit(target, tilt, 0, this.distance), target, cx: cx * (1 - u), cy: cy * (1 - u) };
  }

  title(robot, aspect) {
    // Ev iki güzel açı arasında ağır ağır salınır.
    const angle = 0.5 + (this.still ? 0 : 0.26 * Math.sin(this.time * 0.11));
    const tilt = 0.9;
    const { distance, cx, cy } = this.fit(VIEWS.title.fov, aspect, tilt, 0.6);
    const target = at(...this.centre(), 0);
    return { pos: this.orbit(target, tilt, angle, distance), target, cx, cy };
  }
}
