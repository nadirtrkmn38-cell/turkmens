// Arayüzün robotla konuştuğu iki yol: bilgisayardaki köprü (gerçek robot) ve demo.
// İkisi de aynı mesajları kullanır; arayüz hangisine bağlı olduğunu bilmek zorunda değildir.
//
// Konumlar robot koordinatlarındadır: milimetre ve derece.

import { footprint } from './catalog.js';
import { demoHome } from './demo-home.js';
import { buildHome } from './geometry.js';
import { VirtualRobot } from './virtual.js';

class Emitter {
  constructor() {
    this.handlers = {};
  }

  on(type, fn) {
    (this.handlers[type] ||= []).push(fn);
    return this;
  }

  emit(type, data = {}) {
    for (const fn of this.handlers[type] || []) fn(data);
  }
}

/** Bilgisayarda çalışan köprüye WebSocket bağlantısı. Koparsa kendisi yeniden bağlanır. */
export class BridgeLink extends Emitter {
  constructor() {
    super();
    this.kind = 'bridge';
    this.retry = 500;
    this.closed = false;
    this.connect();
  }

  connect() {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${scheme}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 500;
      this.emit('open');
    };
    ws.onmessage = (e) => {
      const { t, ...data } = JSON.parse(e.data);
      this.emit(t, data);
    };
    ws.onclose = () => {
      if (this.closed) return;
      this.emit('close');
      setTimeout(() => !this.closed && this.connect(), this.retry);
      this.retry = Math.min(5000, this.retry * 1.7);
    };
  }

  send(type, data = {}) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: type, ...data }));
  }

  step() {}

  close() {
    this.closed = true;
    this.ws.close();
  }
}

/** Robotsuz deneme: örnek ev ve sanal süpürge. */
export class DemoLink extends Emitter {
  constructor() {
    super();
    this.kind = 'demo';
    const { map, furniture } = demoHome();
    this.map = map;
    this.furniture = furniture;
    this.home = buildHome(map);
    this.touring = false;
    this.armed = false;
    this.robot = new VirtualRobot({
      grid: this.home.grid,
      pose: this.home.toWorld(map.robot),
      dock: this.home.charger,
      emit: (type, data) => this.relay(type, data),
    });
    this.setFurniture(furniture);
  }

  /** Sanal süpürge eşyalara da çarpar. Eşyalar robot koordinatlarındadır. */
  setFurniture(items) {
    this.furniture = items;
    const placed = items.map((f) => ({ ...f, ...this.home.toWorld(f), a: f.a }));
    this.robot.grid = this.home.grid.withObstacles(placed.flatMap(footprint));
  }

  relay(type, data) {
    if (type === 'pose') {
      const { x, y } = this.home.toRobot(data.x, data.y);
      this.emit('pose', { x, y, a: Math.round((data.a * 180) / Math.PI), age: data.age * 1000 });
    } else if (type === 'status') {
      const armed = data.state === 'remote';
      if (armed !== this.armed) {
        this.armed = armed;
        this.emit('armed', { on: armed });
      }
      this.emit('status', { ...data, link: 'demo', rtt: 160, armed });
      if (this.touring && data.state === 'idle') this.tour();
    } else if (type === 'error') {
      this.emit('error', { msg: 'Oraya giden açık bir yol yok.' });
    } else {
      this.emit(type, data);
    }
  }

  start() {
    this.emit('map', { map: this.map });
  }

  /** Açılış ekranında süpürge evde kendi kendine dolaşır. */
  tour() {
    this.touring = true;
    const { rooms } = this.home;
    const room = rooms[Math.floor(Math.random() * rooms.length)];
    this.robot.send('goto', { x: room.label.x, y: room.label.y });
  }

  endTour() {
    this.touring = false;
    this.robot.send('stop');
  }

  send(type, data = {}) {
    if (type === 'arm') this.robot.send('rc', { on: data.on });
    else if (type === 'goto') this.robot.send('goto', this.home.toWorld(data));
    else if (['drive', 'stop', 'dock', 'find'].includes(type)) this.robot.send(type, data);
  }

  step(dt) {
    let left = Math.min(dt, 0.5);
    while (left > 1e-6) {
      const h = Math.min(left, 1 / 60);
      this.robot.step(h);
      left -= h;
    }
  }

  close() {}
}
