// Eşya yerleştirme: raftan ekle, parmakla taşı, döndür, büyüt, sil, geri al.

import * as THREE from '../vendor/three/three.module.min.js';
import { CATALOG, hits } from './catalog.js';
import { furnitureGeometry, isRug, rugGeometry } from './furniture.js';
import { rugMap } from './house.js';
import { clamp } from './motion.js';

/** Raftaki küçük resimler; eşyanın kendi 3D şeklinden çekilir. */
function thumbnails(types) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(180, 100, false);
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#ffffff', '#cfb594', 2));
  const sun = new THREE.DirectionalLight('#fff3dc', 2.4);
  sun.position.set(2, 4, 3);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(24, 1.8, 0.1, 40);
  const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
  const out = {};
  for (const type of types) {
    const def = CATALOG[type];
    const mesh = isRug(type)
      ? new THREE.Mesh(rugGeometry(type), new THREE.MeshStandardMaterial({ map: rugMap(type).clone(), roughness: 1 }))
      : new THREE.Mesh(furnitureGeometry(type), solid);
    mesh.rotation.y = -0.65;
    scene.add(mesh);
    const reach = Math.max(def.h, Math.hypot(def.w, def.d) * 0.62, 0.3);
    const target = new THREE.Vector3(0, def.h * 0.46, 0);
    camera.position.set(0, reach * (isRug(type) ? 2.4 : 1.5), reach * 2.7).add(target);
    camera.lookAt(target);
    renderer.render(scene, camera);
    out[type] = renderer.domElement.toDataURL('image/png');
    scene.remove(mesh);
  }
  renderer.dispose();
  renderer.forceContextLoss();
  return out;
}

export class Editor {
  /** onChange(items): her kalıcı değişiklikten sonra çağrılır. Konumlar dünya koordinatlarındadır. */
  constructor({ stage, shelf, hint, buttons, onChange }) {
    this.stage = stage;
    this.hint = hint;
    this.buttons = buttons;
    this.onChange = onChange;
    this.shelf = shelf;
    this.active = false;
    this.items = [];
    this.history = [];
    this.selected = null;
    this.drag = null;
    buttons.turn.onclick = () => this.change((it) => (it.a = (it.a + 45) % 360));
    buttons.smaller.onclick = () => this.change((it) => (it.scale = clamp((it.scale || 1) * 0.9, 0.5, 1.6)));
    buttons.bigger.onclick = () => this.change((it) => (it.scale = clamp((it.scale || 1) * 1.1, 0.5, 1.6)));
    buttons.remove.onclick = () => this.remove();
    buttons.undo.onclick = () => this.undo();
  }

  open(items) {
    this.active = true;
    this.items = items.map((it) => ({ ...it }));
    this.history = [];
    if (!this.shelf.children.length) {
      const pictures = thumbnails(Object.keys(CATALOG));
      for (const [type, def] of Object.entries(CATALOG)) {
        const b = document.createElement('button');
        const img = document.createElement('img');
        img.src = pictures[type];
        img.alt = '';
        b.append(img, def.name);
        b.onclick = () => this.add(type);
        this.shelf.append(b);
      }
    }
    this.select(null);
  }

  close() {
    this.active = false;
    this.select(null);
  }

  snapshot() {
    this.history.push(JSON.stringify(this.items));
    if (this.history.length > 60) this.history.shift();
  }

  commit(selected = this.selected) {
    this.onChange(this.items.map((it) => ({ ...it })));
    this.select(selected);
  }

  select(index) {
    this.selected = index;
    this.stage.select(index);
    const on = index != null;
    for (const key of ['turn', 'smaller', 'bigger', 'remove']) this.buttons[key].disabled = !on;
    this.buttons.undo.disabled = !this.history.length;
    this.hint.textContent = on
      ? `${CATALOG[this.items[index].type].name} seçili. Sürükleyerek taşı.`
      : this.items.length
        ? 'Raftan eşya ekle ya da taşımak için bir eşyaya dokun.'
        : 'Raftan bir eşya seç; ekranın ortasına konur.';
  }

  add(type) {
    const r = this.stage.canvas.getBoundingClientRect();
    const p = this.stage.pick(r.left + r.width * 0.5, r.top + r.height * 0.42) || { x: 0, y: 0 };
    this.snapshot();
    this.items.push({ type, x: p.x, y: p.y, a: 0, scale: 1 });
    this.commit(this.items.length - 1);
  }

  change(fn) {
    if (this.selected == null) return;
    this.snapshot();
    fn(this.items[this.selected]);
    this.commit();
  }

  remove() {
    if (this.selected == null) return;
    this.snapshot();
    this.items.splice(this.selected, 1);
    this.commit(null);
  }

  undo() {
    if (!this.history.length) return;
    this.items = JSON.parse(this.history.pop());
    this.commit(null);
  }

  /** Tuvaldeki dokunuş bir eşyayı yakaladıysa true döner. */
  grab(phase, x, y) {
    const p = this.stage.pick(x, y);
    if (phase === 'start') {
      if (!p) return false;
      // Önce seçili olan, sonra halının üstündeki, en son halılar denenir.
      const order = this.items.map((_, i) => i).reverse();
      order.sort((a, b) => (b === this.selected) - (a === this.selected) || !!CATALOG[this.items[a].type].flat - !!CATALOG[this.items[b].type].flat);
      const index = order.find((i) => hits(this.items[i], p.x, p.y));
      if (index == null) {
        this.select(null);
        return false;
      }
      this.select(index);
      const it = this.items[index];
      this.drag = { dx: it.x - p.x, dy: it.y - p.y, before: JSON.stringify(this.items), moved: false };
      return true;
    }
    if (!this.drag) return false;
    const it = this.items[this.selected];
    if (phase === 'move' && p) {
      it.x = p.x + this.drag.dx;
      it.y = p.y + this.drag.dy;
      this.drag.moved = true;
      this.stage.moveItem(this.selected, it);
    } else if (phase === 'end') {
      if (this.drag.moved) {
        this.history.push(this.drag.before);
        this.commit();
      }
      this.drag = null;
    }
    return true;
  }
}
