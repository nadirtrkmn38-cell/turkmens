import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATALOG, footprint } from '../../web/js/catalog.js';
import { demoHome } from '../../web/js/demo-home.js';
import { buildHome } from '../../web/js/geometry.js';
import { ROBOT_RADIUS } from '../../web/js/motion.js';
import { VirtualRobot, planPath } from '../../web/js/virtual.js';

function setup() {
  const { map, furniture } = demoHome();
  const home = buildHome(map);
  const items = furniture.map((f) => ({ ...f, ...home.toWorld(f), a: f.a }));
  home.grid.block(items.flatMap(footprint));
  const events = [];
  const robot = new VirtualRobot({
    grid: home.grid,
    pose: home.toWorld(map.robot),
    dock: home.charger,
    emit: (type, data) => events.push({ type, ...data }),
    random: () => 0.5,
  });
  return { home, items, robot, events };
}

const run = (robot, seconds, each) => {
  for (let t = 0; t < seconds; t += 1 / 60) {
    if (each) each(t);
    robot.step(1 / 60);
  }
};

test('örnek evde sekiz oda var ve hepsine süpürge ulaşabiliyor', () => {
  const { home, robot } = setup();
  assert.equal(home.rooms.length, 8);
  for (const room of home.rooms) {
    const path = planPath(home.grid, robot.body, room.label);
    assert.ok(path, `${room.name} odasına yol yok`);
    const end = path[path.length - 1];
    assert.ok(Math.hypot(end.x - room.label.x, end.y - room.label.y) < 0.9, `${room.name} odasının ortası kapalı`);
    for (const p of path) assert.ok(home.grid.clearance(p.x, p.y) > ROBOT_RADIUS - 0.03);
  }
});

test('eşyalar evin içinde ve başlangıç noktası boş', () => {
  const { home, items, robot } = setup();
  for (const item of items) {
    assert.ok(CATALOG[item.type], item.type);
    assert.ok(home.grid.roomAt(item.x, item.y) >= 0, `${item.type} evin dışında`);
  }
  assert.ok(home.grid.clearance(robot.body.x, robot.body.y) > ROBOT_RADIUS);
});

test('uzaktan kumanda açılmadan sürüş komutu işlenmez', () => {
  const { robot } = setup();
  const x = robot.body.x;
  run(robot, 1, () => robot.send('drive', { v: 0.3, w: 0 }));
  assert.equal(robot.body.x, x);
});

test('komut kesilince robot kendiliğinden durur', () => {
  const { robot } = setup();
  robot.send('rc', { on: true });
  run(robot, 1.5, () => robot.send('drive', { v: 0.2, w: 0 }));
  const x = robot.body.x;
  run(robot, 3);
  assert.ok(robot.body.x - x < 0.25);
  assert.ok(Math.abs(robot.body.v) < 1e-3);
});

test('duvarın içinden geçemez', () => {
  const { robot, home } = setup();
  robot.send('rc', { on: true });
  run(robot, 40, (t) => robot.send('drive', { v: 0.3, w: Math.sin(t / 3) }));
  assert.ok(home.grid.clearance(robot.body.x, robot.body.y) > ROBOT_RADIUS - 0.06);
});

test('istasyona kendi döner ve şarj olur', () => {
  const { robot, events } = setup();
  robot.send('goto', { x: 2, y: 1 });
  run(robot, 60);
  assert.equal(robot.state, 'idle');
  robot.send('dock');
  run(robot, 90);
  assert.equal(robot.state, 'charging');
  assert.ok(Math.hypot(robot.body.x - robot.dock.x, robot.body.y - robot.dock.y) < 0.25);
  assert.ok(events.some((e) => e.type === 'status' && e.state === 'returning'));
});
