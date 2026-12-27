// 3D sahne: ışık, ev, süpürge, iz, işaretler ve çizim döngüsünün görsel tarafı.

import * as THREE from '../vendor/three/three.module.min.js';
import { Rig } from './cameras.js';
import { CATALOG } from './catalog.js';
import { furnitureGeometry, isRug, rugGeometry } from './furniture.js';
import { House, at, cut, patch, rugMap } from './house.js';
import { RobotModel, dockModel } from './robot-model.js';

export const BACKDROP = '#2aa79f';
const TRAIL = 2400;

/** Süpürgenin geçtiği yerlerde bıraktığı şerit. */
class Trail {
  constructor(scene) {
    this.count = 0;
    this.last = null;
    this.position = new THREE.BufferAttribute(new Float32Array(TRAIL * 2 * 3), 3);
    const color = new Float32Array(TRAIL * 2 * 4).fill(1);
    this.color = new THREE.BufferAttribute(color, 4);
    const index = [];
    for (let i = 0; i < TRAIL - 1; i++) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.position);
    g.setAttribute('color', this.color);
    g.setIndex(index);
    g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(
      g,
      new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);
  }

  clear() {
    this.count = 0;
    this.last = null;
    this.mesh.geometry.setDrawRange(0, 0);
  }

  add(p) {
    if (this.last) {
      const d = Math.hypot(p.x - this.last.x, p.y - this.last.y);
      if (d < 0.03) return;
      if (d > 0.6) this.last = null; // konum sıçradıysa çizgiyi kopar
    }
    if (this.count >= TRAIL) {
      const half = TRAIL / 2;
      this.position.array.copyWithin(0, half * 6);
      this.color.array.copyWithin(0, half * 8);
      this.count = half;
    }
    const joined = !!this.last;
    const i = this.count++;
    const nx = -Math.sin(p.a) * 0.14;
    const ny = Math.cos(p.a) * 0.14;
    this.position.array.set([p.x + nx, 0.0055, -(p.y + ny), p.x - nx, 0.0055, -(p.y - ny)], i * 6);
    const alpha = joined ? 1 : 0;
    this.color.array.set([1, 1, 1, alpha, 1, 1, 1, alpha], i * 8);
    this.position.needsUpdate = true;
    this.color.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, Math.max(0, this.count - 1) * 6);
    this.last = { x: p.x, y: p.y };
  }
}

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    // Tuval saydam değildir: kesilen eşyaların alfası sayfanın zeminine karışmasın.
    const context = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' });
    if (!context) throw new Error('WebGL2 yok');
    cut.uSmooth.value = context.getContextAttributes().antialias ? 1 : 0;
    const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true });
    this.renderer = renderer;
    this.maxRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.ratio = this.maxRatio;
    this.adaptive = true;
    renderer.setPixelRatio(this.ratio);
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(BACKDROP);
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.02, 90);
    this.rig = new Rig(this.camera);

    this.scene.add(new THREE.HemisphereLight('#ffffff', '#e2c39a', 1.55));
    this.sun = new THREE.DirectionalLight('#fff0d2', 2.5);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(Math.min(this.maxRatio > 1.5 ? 2048 : 4096, renderer.capabilities.maxTextureSize));
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.012;
    this.sun.shadow.radius = 3;
    this.scene.add(this.sun, this.sun.target);
    this.buildEnvironment();

    // Evin altındaki turkuaz zemin yalnızca gölge alır.
    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2),
      new THREE.ShadowMaterial({ color: '#04403d', opacity: 0.38 }),
    );
    this.ground.position.y = -0.127;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);

    this.trail = new Trail(this.scene);
    this.robot = new RobotModel();
    this.scene.add(this.robot.group);

    const line = (color, opacity) =>
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
    this.ring = new THREE.Group();
    this.ring.add(
      new THREE.Mesh(new THREE.RingGeometry(0.196, 0.212, 56).rotateX(-Math.PI / 2), line('#0b6f69', 0.9)),
      new THREE.Mesh(new THREE.CircleGeometry(0.03, 3).rotateX(-Math.PI / 2).translate(0.238, 0, 0), line('#0b6f69', 0.9)),
    );
    this.ring.position.y = 0.009;
    this.ring.visible = false;
    this.ring.renderOrder = 4;
    this.scene.add(this.ring);

    this.pin = this.buildPin();
    this.scene.add(this.pin);
    this.furniture = new THREE.Group();
    this.scene.add(this.furniture);
    this.furnitureMaterial = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }));
    this.selection = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({ color: '#c41e3a', transparent: true, opacity: 0.85, depthWrite: false }),
    );
    this.selection.visible = false;
    this.selection.renderOrder = 5;
    this.scene.add(this.selection);

    this.ray = new THREE.Raycaster();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.house = null;
    this.dock = null;
    this.time = 0;
    this.pace = { sum: 0, count: 0 };
    this.tried = null;
    // Yazıların açıkta bıraktığı alana ortalamak için görüntü kaydırması (tuvale oranla).
    this.aim = { x: 0, y: 0 };
    this.shift = { x: 0, y: 0 };
  }

  /** Görüntüyü tuvalin verilen dikdörtgenine (CSS pikseli) ortalar; boşsa tamamına. */
  frame(area = null) {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    const { x0, y0, x1, y1 } = area || { x0: 0, y0: 0, x1: w, y1: h };
    this.aim = { x: 0.5 - (x0 + x1) / 2 / w, y: 0.5 - (y0 + y1) / 2 / h };
    this.rig.frame = { w: (x1 - x0) / w, h: (y1 - y0) / h };
  }

  /** Parlak yüzeylere yansıyacak, elle kurulmuş küçük bir stüdyo. */
  buildEnvironment() {
    const room = new THREE.Scene();
    room.background = new THREE.Color('#b9cfca');
    const panel = (w, h, x, y, z, power) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(power, power, power * 0.95), side: THREE.DoubleSide }),
      );
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      room.add(m);
    };
    panel(7, 7, 0, 8, 0, 3.4);
    panel(4, 6, -7, 3, 3, 2.2);
    panel(3, 5, 6, 3, -4, 1.4);
    const gen = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = gen.fromScene(room, 0.03).texture;
    this.scene.environmentIntensity = 0.32;
    gen.dispose();
  }

  buildPin() {
    const g = new THREE.Group();
    const red = new THREE.MeshStandardMaterial({ color: '#c41e3a', roughness: 0.35 });
    this.needle = new THREE.Group();
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.2, 28).rotateX(Math.PI), red);
    cone.position.y = 0.1;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.084, 28, 20), red);
    head.position.y = 0.235;
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.04, 20, 14), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    dot.position.y = 0.285;
    this.needle.add(cone, head, dot);
    this.pulse = new THREE.Mesh(
      new THREE.RingGeometry(0.1, 0.125, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#c41e3a', transparent: true, depthWrite: false }),
    );
    this.pulse.position.y = 0.011;
    g.add(this.needle, this.pulse);
    g.visible = false;
    return g;
  }

  /** keep: aynı evin yenilenen haritası; iz ve işaretler yerinde kalır. */
  setHome(home, { keep = false } = {}) {
    if (this.house) this.house.dispose();
    this.house = new House(home);
    this.scene.add(this.house.group);
    this.rig.bounds = home.bounds;
    const { x0, y0, x1, y1 } = home.bounds;
    const r = Math.hypot(x1 - x0, y1 - y0) / 2 + 0.6;
    const c = at((x0 + x1) / 2, (y0 + y1) / 2);
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).add(new THREE.Vector3(-0.42, 1, 0.34).normalize().multiplyScalar(r + 6));
    const cam = this.sun.shadow.camera;
    Object.assign(cam, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 2 * r + 12 });
    cam.updateProjectionMatrix();
    if (this.dock) this.dock.removeFromParent();
    this.dock = null;
    if (home.charger) {
      this.dock = dockModel();
      this.dock.position.copy(at(home.charger.x, home.charger.y));
      this.dock.rotation.y = home.dockAngle || 0;
      this.scene.add(this.dock);
    }
    this.renderer.shadowMap.needsUpdate = true;
    if (keep) return;
    this.trail.clear();
    this.setPin(null);
    this.setFurniture([]);
  }

  /** Harita noktasının ekrandaki yeri (CSS pikseli). */
  project(x, y, height = 0) {
    const v = at(x, y, height).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.w, y: ((1 - v.y) / 2) * this.h, visible: v.z < 1 };
  }

  /** items: [{type, x, y, a (derece), scale}] dünya koordinatlarında. */
  setFurniture(items, solidGrid = null) {
    this.furniture.clear();
    this.items = items;
    for (const item of items) {
      let mesh;
      if (isRug(item.type)) {
        mesh = new THREE.Mesh(
          rugGeometry(item.type),
          new THREE.MeshStandardMaterial({ map: rugMap(item.type), roughness: 1 }),
        );
        mesh.position.y = 0.0045;
      } else {
        mesh = new THREE.Mesh(furnitureGeometry(item.type), this.furnitureMaterial);
        mesh.castShadow = true;
      }
      mesh.receiveShadow = true;
      this.placeItem(mesh, item);
      this.furniture.add(mesh);
    }
    if (this.house) {
      if (solidGrid) this.house.updateShade(solidGrid);
      this.house.placeLabels(items);
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  placeItem(mesh, item) {
    mesh.position.x = item.x;
    mesh.position.z = -item.y;
    mesh.rotation.y = ((item.a || 0) * Math.PI) / 180;
    const s = item.scale || 1;
    mesh.scale.set(s, CATALOG[item.type].flat ? 1 : 0.35 + 0.65 * s, s);
  }

  moveItem(index, item) {
    this.placeItem(this.furniture.children[index], item);
    this.renderer.shadowMap.needsUpdate = true;
    this.select(index);
  }

  /** Düzenlenen eşyanın çevresine çerçeve çizer. */
  select(index) {
    const item = index == null ? null : this.items[index];
    this.selection.visible = !!item;
    if (!item) return;
    const def = CATALOG[item.type];
    const s = item.scale || 1;
    const x = (def.d * s) / 2 + 0.05;
    const y = (def.w * s) / 2 + 0.05;
    const t = 0.03;
    const box = (a, b) => [new THREE.Vector2(-a, -b), new THREE.Vector2(a, -b), new THREE.Vector2(a, b), new THREE.Vector2(-a, b)];
    const shape = new THREE.Shape(box(x + t, y + t));
    shape.holes.push(new THREE.Path(box(x, y).reverse()));
    const nose = new THREE.Shape([new THREE.Vector2(x + t, -0.09), new THREE.Vector2(x + 0.17, 0), new THREE.Vector2(x + t, 0.09)]);
    this.selection.geometry.dispose();
    this.selection.geometry = new THREE.ShapeGeometry([shape, nose]).rotateX(-Math.PI / 2);
    this.selection.position.set(item.x, 0.014, -item.y);
    this.selection.rotation.y = ((item.a || 0) * Math.PI) / 180;
  }

  setPin(point) {
    this.pin.visible = !!point;
    if (point) this.pin.position.copy(at(point.x, point.y));
  }

  /** Ekran noktasının zemindeki karşılığı. */
  pick(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const p = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, 1 - ((clientY - r.top) / r.height) * 2);
    this.ray.setFromCamera(p, this.camera);
    const hit = this.ray.ray.intersectPlane(this.plane, new THREE.Vector3());
    return hit && hit.distanceTo(this.camera.position) < 60 ? { x: hit.x, y: -hit.z } : null;
  }

  resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    if (this.w === w && this.h === h && this.sized === this.ratio) return;
    this.w = w;
    this.h = h;
    this.sized = this.ratio;
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(w, h, false);
  }

  /** frame: {pose, confirmed, moving, speed, state, drawing} */
  render(dt, { pose, confirmed, moving, speed, state, drawing }) {
    this.time += dt;
    this.resize();
    if (!this.w) return;

    const g = this.robot.group;
    g.position.copy(at(pose.x, pose.y));
    g.rotation.y = pose.a;
    this.robot.update(dt, speed, state, this.time);
    if (drawing) this.trail.add(pose);

    const eye = this.rig.mode === 'eye' && this.rig.blend > 0.7;
    g.visible = !eye;
    const off = confirmed ? Math.hypot(confirmed.x - pose.x, confirmed.y - pose.y) : 0;
    this.ring.visible = !!confirmed && !eye && off > 0.05;
    if (this.ring.visible) {
      this.ring.position.set(confirmed.x, 0.009, -confirmed.y);
      this.ring.rotation.y = confirmed.a ?? pose.a;
      this.ring.children[1].visible = confirmed.a != null;
    }
    if (this.pin.visible) {
      const t = (this.time * 0.9) % 1;
      this.needle.position.y = this.rig.still ? 0 : Math.abs(Math.sin(this.time * 3)) * 0.05;
      this.pulse.scale.setScalar(1 + t * 1.6);
      this.pulse.material.opacity = 1 - t;
    }

    this.rig.update(dt, pose, moving, this.w / this.h);
    const k = this.rig.still ? 1 : 1 - Math.exp(-dt / 0.25);
    this.shift.x += (this.aim.x - this.shift.x) * k;
    this.shift.y += (this.aim.y - this.shift.y) * k;
    const { cx, cy } = this.rig.pose;
    this.camera.setViewOffset(this.w, this.h, (this.shift.x + cx / 2) * this.w, (this.shift.y - cy / 2) * this.h, this.w, this.h);
    cut.uEye.value.copy(this.camera.position);
    cut.uFocus.value.copy(at(pose.x, pose.y, 0.05));
    cut.uCut.value = this.rig.cut;
    if (this.house) {
      if (Math.abs(this.house.walls.scale.y - this.rig.wall) > 0.004) {
        this.house.setWallHeight(this.rig.wall);
        this.renderer.shadowMap.needsUpdate = true;
      }
      this.house.labels.visible = !eye;
      this.house.turnLabels(this.rig.facing, k);
    }
    this.renderer.render(this.scene, this.camera);
    this.adapt(dt);
  }

  /**
   * Telefon zorlanıyorsa çözünürlüğü düşürür. İşe yaramadıysa geri alır: düşük güç kipindeki
   * telefonlar kareyi kendileri sınırlar, onlarda görüntüyü bozmanın faydası yoktur.
   */
  adapt(dt) {
    if (!this.adaptive || dt > 0.25) return;
    this.pace.sum += dt;
    if (++this.pace.count < 50) return;
    const now = this.pace.sum / this.pace.count;
    this.pace = { sum: 0, count: 0 };
    if (this.tried) {
      if (now > this.tried.pace * 0.9) {
        this.ratio = this.tried.ratio;
        this.adaptive = false;
        return;
      }
      this.tried = null;
    }
    if (now > 0.042 && this.ratio > 1) {
      this.tried = { ratio: this.ratio, pace: now };
      this.ratio = Math.max(1, this.ratio * 0.75);
    }
  }
}
