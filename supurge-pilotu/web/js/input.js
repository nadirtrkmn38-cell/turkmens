// Klavye, oyun kolu ve dokunmatik kumandayı tek bir "gaz + direksiyon" değerine indirger.

import { clamp } from './motion.js';

const KEYS = {
  KeyW: 'up',
  ArrowUp: 'up',
  KeyS: 'down',
  ArrowDown: 'down',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
};

const dead = (v) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);
const typing = (el) => el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);

export class Controls {
  /** onKey(code): sürüş dışındaki tuşlar. stick: dokunmatik kumandanın kök öğesi. */
  constructor({ stick, knob, onKey, onStop }) {
    this.held = new Set();
    this.stick = { x: 0, y: 0, id: null };
    this.invert = false;
    this.padStop = false;
    this.used = null; // son kullanılan girdi türü: 'keys' | 'pad' | 'touch'

    addEventListener('keydown', (e) => {
      if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Space') {
        // Düğme odaktayken bile boşluk her zaman acil durdur demektir.
        e.preventDefault();
        if (!e.repeat) onStop();
        return;
      }
      const dir = KEYS[e.code];
      if (dir) {
        e.preventDefault();
        this.held.add(dir);
        this.used = 'keys';
      } else if (!e.repeat) {
        onKey(e.code, e);
      }
    });
    addEventListener('keyup', (e) => {
      if (e.code === 'Space' && !typing(e.target)) e.preventDefault();
      const dir = KEYS[e.code];
      if (dir) this.held.delete(dir);
    });
    addEventListener('blur', () => this.release());

    const move = (e) => {
      const r = stick.getBoundingClientRect();
      const max = r.width / 2 - 26;
      let x = e.clientX - (r.left + r.width / 2);
      let y = e.clientY - (r.top + r.height / 2);
      const len = Math.hypot(x, y);
      if (len > max) {
        x *= max / len;
        y *= max / len;
      }
      this.stick.x = x / max;
      this.stick.y = -y / max;
      knob.style.transform = `translate(${x}px, ${y}px)`;
    };
    const end = (e) => {
      if (e.pointerId !== this.stick.id) return;
      Object.assign(this.stick, { x: 0, y: 0, id: null });
      knob.style.transform = '';
      stick.classList.remove('held');
    };
    stick.addEventListener('pointerdown', (e) => {
      if (this.stick.id != null) return;
      this.stick.id = e.pointerId;
      stick.setPointerCapture(e.pointerId);
      stick.classList.add('held');
      this.used = 'touch';
      move(e);
      e.preventDefault();
    });
    stick.addEventListener('pointermove', (e) => e.pointerId === this.stick.id && move(e));
    stick.addEventListener('pointerup', end);
    stick.addEventListener('pointercancel', end);
    stick.addEventListener('lostpointercapture', end);
    this.onStop = onStop;
  }

  release() {
    this.held.clear();
  }

  read() {
    const h = this.held;
    let forward = (h.has('up') ? 1 : 0) - (h.has('down') ? 1 : 0);
    let turn = (h.has('left') ? 1 : 0) - (h.has('right') ? 1 : 0);

    if (this.stick.id != null) {
      forward += dead(this.stick.y);
      turn -= dead(this.stick.x);
    }
    const pad = [...(navigator.getGamepads?.() || [])].find((p) => p && p.connected && p.axes.length >= 2);
    if (pad) {
      const pull = (i) => pad.buttons[i]?.value || 0;
      const pf = dead(-pad.axes[1]) + pull(7) - pull(6);
      const pt = dead(pad.axes[0]);
      if (pf || pt) this.used = 'pad';
      forward += pf;
      turn -= pt;
      const stop = !!(pad.buttons[1]?.pressed || pad.buttons[0]?.pressed);
      if (stop && !this.padStop) this.onStop();
      this.padStop = stop;
    }
    forward = clamp(forward, -1, 1);
    turn = clamp(turn, -1, 1);
    // Geri giderken direksiyon arabadaki gibi davransın: sola basınca arka sola gitsin.
    // Geçiş kademelidir ki kumanda kolu yataya yakınken yön aniden ters dönmesin.
    if (forward < 0) turn *= clamp(1 + forward / 0.175, -1, 1);
    if (this.invert) turn = -turn;
    return { forward, turn, active: Math.abs(forward) > 0.02 || Math.abs(turn) > 0.02 };
  }
}

/** Tuval üzerinde sürükleme, yakınlaştırma ve dokunma. */
export function watchCanvas(canvas, { onDrag, onZoom, onTap, onGrab }) {
  const active = new Map();
  let moved = 0;
  let grabbed = false;
  let spread = 0;
  const gap = () => {
    const [a, b] = [...active.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    active.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (active.size === 1) {
      moved = 0;
      grabbed = onGrab ? onGrab('start', e.clientX, e.clientY) : false;
    } else if (active.size === 2) {
      spread = gap();
      moved = 99;
      if (grabbed) onGrab('end', e.clientX, e.clientY);
      grabbed = false;
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = active.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    active.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (active.size === 2) {
      const now = gap();
      if (spread > 0 && now > 0) onZoom(now / spread);
      spread = now;
      return;
    }
    moved += Math.hypot(dx, dy);
    if (grabbed) onGrab('move', e.clientX, e.clientY);
    else if (moved > 5) onDrag(dx, dy);
  });
  const end = (e) => {
    if (!active.delete(e.pointerId)) return;
    if (active.size) return;
    if (grabbed) onGrab('end', e.clientX, e.clientY, moved);
    else if (e.type === 'pointerup' && moved <= 5) onTap(e.clientX, e.clientY);
    grabbed = false;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      onZoom(Math.exp(-clamp(e.deltaY, -120, 120) * 0.0016));
    },
    { passive: false },
  );
}
