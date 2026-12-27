// Süpürge sesi: tarayıcıda üretilir, ses dosyası yoktur.

export class Motor {
  constructor() {
    this.enabled = false;
  }

  /** Yalnızca bir dokunuşun içinden çağrılmalı; tarayıcılar aksi halde sesi açmaz. */
  enable(on) {
    this.enabled = on;
    if (on && !this.ctx) this.build();
    this.ctx?.[on ? 'resume' : 'suspend']?.().catch(() => {});
  }

  build() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(ctx.destination);

    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      last = last * 0.86 + (Math.random() * 2 - 1) * 0.14;
      data[i] = last * 3;
    }
    const air = ctx.createBufferSource();
    air.buffer = noise;
    air.loop = true;
    this.band = ctx.createBiquadFilter();
    this.band.type = 'bandpass';
    this.band.frequency.value = 900;
    this.band.Q.value = 0.7;
    air.connect(this.band).connect(this.out);
    air.start();

    this.whine = ctx.createOscillator();
    this.whine.type = 'triangle';
    this.whine.frequency.value = 180;
    const soft = ctx.createGain();
    soft.gain.value = 0.12;
    this.whine.connect(soft).connect(this.out);
    this.whine.start();
  }

  update(speed, turning) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const load = Math.min(1, speed / 0.3 + turning * 0.25);
    this.out.gain.setTargetAtTime(load > 0.02 ? 0.05 + load * 0.09 : 0, now, 0.09);
    this.whine.frequency.setTargetAtTime(150 + load * 190, now, 0.12);
    this.band.frequency.setTargetAtTime(700 + load * 900, now, 0.12);
  }

  /** Kısa iki notalı bip: robot bulundu, hedefe varıldı. */
  chime() {
    if (!this.enabled || !this.ctx) return;
    [660, 880].forEach((f, i) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      const t = this.ctx.currentTime + i * 0.14;
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.16, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      o.connect(g).connect(this.ctx.destination);
      o.start(t);
      o.stop(t + 0.32);
    });
  }
}
