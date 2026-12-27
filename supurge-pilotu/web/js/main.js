// Uygulamanın akışı: ekranlar, robota giden komutlar, robottan gelen konum ve çizim döngüsü.

import { footprint } from './catalog.js';
import { Editor } from './editor.js';
import { buildHome, decodeBytes } from './geometry.js';
import { Controls, watchCanvas } from './input.js';
import { BridgeLink, DemoLink } from './link.js';
import { GEARS, PoseTracker, Throttle, wallLimit, wrap } from './motion.js';
import { Motor } from './sound.js';
import { Stage } from './stage.js';

const $ = (id) => document.getElementById(id);
const hasBridge = document.documentElement.dataset.bridge === 'local';

const STATES = {
  idle: 'Boşta',
  remote: 'Direksiyon sende',
  charging: 'Şarjda',
  charged: 'Şarjı dolu',
  cleaning: 'Temizlik yapıyor',
  returning: 'İstasyona dönüyor',
  goto: 'Hedefe gidiyor',
  busy: 'Meşgul',
  paused: 'Duraklatıldı',
  error: 'Hata verdi',
  offline: 'Çevrimdışı',
};
const SELF_MOVING = new Set(['cleaning', 'returning', 'goto']);
const DOCKED = new Set(['charging', 'charged']);
const SIGNED_IN = new Set(['connecting', 'choose', 'failed', 'ready']);

/** Bu tarayıcıda kalan tercihler. Depolama kapalıysa sessizce varsayılana döner. */
const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem(`sp.${key}`);
      return raw == null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`sp.${key}`, JSON.stringify(value));
    } catch {
      // Kaydedilemezse bu oturumda yine çalışır.
    }
  },
};

const settings = { assist: true, invert: false, sound: false, gear: 'normal', view: 'chase', ...store.get('settings', {}) };
const saveSettings = () => store.set('settings', settings);

const clock = () => performance.now() / 1000;
const decimal = (v, digits) => v.toLocaleString('tr-TR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const setText = (el, text) => {
  if (el.textContent !== text) el.textContent = text;
};

let stage;
let demo;
let bridge = null;
let link = null; // şu an ekranda olan bağlantı (demo ya da köprü)
let home = null;
let furniture = []; // dünya koordinatlarında
let status = { state: 'offline' };
let session = { phase: 'signed_out' };
let armed = false;
let arming = 0; // direksiyon isteğinin gönderildiği an
let wantRobot = false;
let pin = null;
let placing = false;
let locked = false; // DUR'dan sonra tuşlar bırakılana kadar sürüş kapalı
let docked = false; // kumanda kipinden önceki son durumda istasyondaydı
let lastSent = 0;
let quiet = true; // robota son giden komut "dur" mu
let frozenSince = 0;
let poseTimes = [];
const tracker = new PoseTracker();
const throttle = new Throttle();
const motor = new Motor();

// ---------------------------------------------------------------- ekranlar

function setScreen(screen) {
  document.body.dataset.screen = screen;
  $('hud').hidden = screen !== 'drive';
  if (screen === 'title') {
    closeEditor();
    hideBanner();
    clearPin();
    stage.rig.setMode('title');
  } else {
    setView(settings.view);
  }
  layout();
}

function openSheet(step) {
  $('sheet').hidden = false;
  document.body.classList.add('asking');
  for (const el of document.querySelectorAll('[data-step]')) el.hidden = el.dataset.step !== step;
  $('sheet').dataset.at = step;
  $('sheet').scrollTop = 0;
  if (step === 'email') $('email').focus();
  if (step === 'code') $('code').focus();
}

function closeSheet() {
  $('sheet').hidden = true;
  document.body.classList.remove('asking');
  $('sheet').dataset.at = '';
}

const sheetAt = () => $('sheet').dataset.at || '';

function busy(title, text, { retry = false, logout = false } = {}) {
  setText($('busy-title'), title);
  setText($('busy-text'), text);
  $('busy-retry').hidden = !retry;
  $('busy-logout').hidden = !logout;
  document.querySelector('.track').hidden = retry;
  openSheet('busy');
}

let bannerTimer = 0;
function banner(text, { bad = false, seconds = 6, action = null, key = '' } = {}) {
  const el = $('banner');
  clearTimeout(bannerTimer);
  setText($('banner-text'), text);
  el.classList.toggle('bad', bad);
  el.dataset.key = key;
  el.hidden = false;
  const button = $('banner-act');
  button.hidden = !action;
  if (action) {
    setText(button, action.label);
    button.onclick = action.run;
  }
  if (seconds) bannerTimer = setTimeout(hideBanner, seconds * 1000);
}

function hideBanner(key) {
  if (key && $('banner').dataset.key !== key) return;
  $('banner').hidden = true;
  $('banner').dataset.key = '';
}

/** 3D alanı panoların ve yazıların açıkta bıraktığı yere sığdırır. */
function layout() {
  const canvas = $('view');
  if (document.body.dataset.screen === 'title') {
    canvas.style.height = '';
    const text = $('title').getBoundingClientRect();
    const w = innerWidth;
    const h = innerHeight;
    if (text.width < w * 0.75) stage.frame({ x0: text.right + 8, y0: 0, x1: w, y1: h });
    else stage.frame({ x0: 0, x1: w, y0: $('lead').getBoundingClientRect().bottom, y1: $('actions').getBoundingClientRect().top });
    return;
  }
  const panel = $('tray').hidden ? $('cockpit') : $('tray');
  const covers = getComputedStyle(panel).backgroundColor !== 'rgba(0, 0, 0, 0)';
  canvas.style.height = covers ? `${innerHeight - panel.offsetHeight}px` : '';
  // Kuşbakışında ev, üstteki düğmelerin altında kalmasın.
  const above = settings.view === 'top' || editor.active;
  const top = Math.max(...['status', 'views'].map((id) => $(id).getBoundingClientRect().bottom));
  stage.frame({ x0: 0, x1: innerWidth, y0: above ? top : 0, y1: canvas.clientHeight });
}

function setView(view) {
  settings.view = view;
  saveSettings();
  for (const b of $('views').children) b.setAttribute('aria-checked', String(b.dataset.view === view));
  stage.rig.setMode(view);
  layout();
}

function setGear(gear) {
  settings.gear = gear;
  saveSettings();
  for (const b of $('gears').children) b.setAttribute('aria-checked', String(b.dataset.gear === gear));
}

// ---------------------------------------------------------------- ev ve eşyalar

/** İstasyonun önünün baktığı yön: bildirilmişse o, yoksa duvardan uzağa. */
function dockAngle(h) {
  if (!h.charger) return 0;
  if (h.charger.a != null) return h.charger.a;
  const [nx, ny] = h.grid.normal(h.charger.x, h.charger.y);
  return nx || ny ? Math.atan2(ny, nx) : 0;
}

const furnitureKey = () => `esya.${link.kind === 'demo' ? 'demo' : link.device?.id || 'robot'}`;

function loadFurniture() {
  const saved = store.get(furnitureKey(), null) || (link.kind === 'demo' ? link.furniture : []);
  furniture = saved.map((f) => ({ ...f, ...home.toWorld(f), a: f.a }));
  placeFurniture();
}

function placeFurniture() {
  const solid = home.grid.withObstacles(furniture.flatMap(footprint));
  // Örnek evde eşyalar gerçekten oradadır; gerçek evde elle kondukları için yalnızca görüntüdür.
  tracker.grid = link.kind === 'demo' ? solid : home.grid;
  stage.setFurniture(furniture, solid);
}

function saveFurniture(items) {
  furniture = items;
  placeFurniture();
  const kept = items.map((f) => ({ type: f.type, ...home.toRobot(f.x, f.y), a: f.a, scale: f.scale }));
  store.set(furnitureKey(), kept);
  if (link.kind === 'demo') link.setFurniture(kept);
}

/** Yeni haritada dikkate değer bir değişiklik var mı? */
function mapChanged(a, b) {
  if (!a || a.w !== b.w || a.h !== b.h || a.left !== b.left || a.top !== b.top) return true;
  const rest = (m) => JSON.stringify([m.rooms, m.walls, m.noGo, m.noMop, m.charger, m.obstacles]);
  if (rest(a) !== rest(b)) return true;
  const x = typeof a.cells === 'string' ? decodeBytes(a.cells) : a.cells;
  const y = typeof b.cells === 'string' ? decodeBytes(b.cells) : b.cells;
  let diff = 0;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i] && ++diff > 25) return true;
  return false;
}

let shownMap = null;
let lastBuild = 0;

function showMap(map) {
  const same = home && shownMap && link.key === home.key;
  if (same) {
    if (!mapChanged(shownMap, map)) return;
    if (clock() - lastBuild < 8) return; // sürerken sık sık yeniden kurup takılma
  }
  let next;
  try {
    next = buildHome(map, same ? home.origin : null);
  } catch (err) {
    console.error(err);
    banner('Robotun haritası boş görünüyor. Önce Roborock uygulamasından evin haritasını çıkar.', { bad: true, seconds: 0 });
    return;
  }
  next.key = link.key;
  next.dockAngle = dockAngle(next);
  home = next;
  shownMap = map;
  lastBuild = clock();
  stage.setHome(home, { keep: same });
  if (!same) {
    const start = home.toWorld(map.robot || map.charger || { x: home.origin.x, y: home.origin.y, a: 0 });
    tracker.reset({ ...start, a: start.a ?? 0 }, clock());
  }
  loadFurniture();
}

// ---------------------------------------------------------------- bağlantı olayları

/** Bağlantının olaylarını dinler. Ekranda olmayan bağlantının son verisi saklanır. */
function listen(l) {
  l.key = l.kind;
  l.on('map', ({ map }) => {
    l.map = map;
    if (link === l) showMap(map);
    else followSession();
  });
  l.on('pose', (p) => {
    if (link !== l || !home) return;
    const now = clock();
    poseTimes = [...poseTimes.filter((t) => now - t < 5), now];
    if (tracker.measure(home.toWorld(p), now - (p.age || 0) / 1000)) stage.trail.last = null;
  });
  l.on('status', (s) => {
    l.status = s;
    if (link === l) applyStatus(s);
  });
  l.on('armed', ({ on }) => {
    l.armed = on;
    if (link === l) applyArmed(on);
  });
  l.on('error', ({ msg }) => {
    if (link !== l) return;
    arming = 0;
    banner(msg, { bad: true, seconds: 8, key: 'error' });
    if (pin) $('goto').hidden = false;
    showCockpit();
  });
  l.on('notice', ({ msg }) => link === l && banner(msg, { seconds: 8 }));
  l.on('found', () => motor.chime());
}

function show(l) {
  link = l;
  home = null;
  shownMap = null;
  pin = null;
  applyArmed(!!l.armed);
  applyStatus(l.status || { state: 'offline' });
  if (l.map) showMap(l.map);
}

function applyStatus(s) {
  const before = status.state;
  status = s;
  if (s.state !== 'remote') docked = DOCKED.has(s.state);
  tracker.latency = s.link === 'demo' ? 0.08 : (s.rtt || 120) / 2000 + 0.04;
  if (SELF_MOVING.has(before) && !SELF_MOVING.has(s.state)) {
    if (before === 'goto' && s.state === 'idle') motor.chime();
    if (before === 'goto') clearPin();
  }
  if (s.state === 'error' && (before !== 'error' || !$('banner').dataset.key) && s.error) {
    banner(s.error, { bad: true, seconds: 0, key: 'robot-error' });
  }
  if (before === 'error' && s.state !== 'error') hideBanner('robot-error');
  showStatus();
  showCockpit();
}

function applyArmed(on) {
  armed = on;
  arming = 0;
  throttle.stop();
  quiet = true;
  locked = false;
  tracker.setMode(on ? 'drive' : 'follow');
  if (on) {
    clearPin();
    hintDock();
  } else {
    for (const key of ['how', 'dock', 'frozen']) hideBanner(key);
  }
  showStatus();
  showCockpit();
}

/** İstasyondaki robota hangi yöne çıkacağını söyler; haritadaki açıdan hesaplanır. */
function hintDock() {
  if (!docked || !home?.charger) return;
  const p = tracker.shown;
  if (Math.hypot(p.x - home.charger.x, p.y - home.charger.y) > 0.6) return;
  const back = Math.cos(wrap(p.a - home.dockAngle)) < 0;
  banner(`Robot istasyonda. Çıkmak için önce ${back ? 'geri' : 'ileri'} sür.`, { seconds: 9, key: 'dock' });
}

function showStatus() {
  setText($('name'), link.kind === 'demo' ? 'Örnek süpürge' : link.device?.name || 'Robot');
  const steering = status.state !== 'offline' && status.state !== 'error' && armed;
  setText($('state'), steering ? STATES.remote : status.state === 'remote' ? 'Uzaktan sürülüyor' : STATES[status.state] || '');
  const b = status.battery;
  $('battery').hidden = b == null;
  if (b != null) {
    setText($('percent'), `%${b}`);
    $('cell').setAttribute('width', String(Math.max(1, (17 * b) / 100)));
    $('battery').classList.toggle('low', b <= 20);
  }
  const net = { local: 'Ev ağı', cloud: 'İnternet', demo: 'Demo' }[status.link] || '';
  setText($('net'), net && status.rtt && status.link !== 'demo' ? `${net}, ${Math.round(status.rtt)} ms` : net);
}

function showCockpit() {
  const c = $('cockpit');
  const height = c.offsetHeight;
  c.classList.toggle('armed', armed);
  c.classList.toggle('moving', SELF_MOVING.has(status.state));
  const b = $('arm');
  b.disabled = !!arming || status.state === 'offline';
  setText(b, arming ? 'Robot hazırlanıyor…' : 'Direksiyona geç');
  if (c.offsetHeight !== height) layout();
}

/** Ekranda kumanda kolu mu, tuşlar mı dursun: en son hangisi kullanıldıysa o. */
function setTouch(on) {
  const c = $('cockpit');
  if (c.classList.contains('touch') === on) return;
  c.classList.toggle('touch', on);
  layout();
}

// ---------------------------------------------------------------- sürüş

function takeWheel(force = false) {
  if (link.kind === 'bridge' && !store.get('guvenlik', false)) return openSheet('safety');
  if (SELF_MOVING.has(status.state) && !force) {
    setText($('interrupt-title'), `Robot şu an ${STATES[status.state].toLocaleLowerCase('tr')}`);
    return openSheet('interrupt');
  }
  closeSheet();
  arming = clock();
  link.send('arm', { on: true, force });
  showCockpit();
  return undefined;
}

/** Acil dur: sürüşte de, robot kendi giderken de. */
function halt() {
  throttle.stop();
  tracker.command(0, 0);
  quiet = true;
  locked = true;
  link?.send('stop');
}

function drive(now, dt, input) {
  if (locked) {
    if (input.active) input = { forward: 0, turn: 0 };
    else locked = false;
  }
  const pose = tracker.shown;
  const fresh = tracker.confirmed && !tracker.frozen;
  const limit = settings.assist && fresh && input.forward && home ? wallLimit(pose, Math.sign(input.forward), tracker.grid) : Infinity;
  const { v, w } = throttle.step(dt, input, GEARS[settings.gear], limit);
  tracker.command(v, w);
  if (!v && !w) {
    if (!quiet) link.send('stop');
    quiet = true;
  } else if (now - lastSent >= 0.1) {
    link.send('drive', { v: Math.round(v * 1000) / 1000, w: Math.round(w * 1000) / 1000 });
    lastSent = now;
    quiet = false;
  }
  return Math.abs(v) + Math.abs(w) > 0;
}

/** Sürülen robotun bildirdiği yer değişmiyorsa söyler; hiç bildirmiyorsa elle düzeltme sunar. */
function watchFrozen(now) {
  if (!armed || !(tracker.frozen || tracker.stuck)) {
    if (frozenSince) hideBanner('frozen');
    frozenSince = 0;
    return;
  }
  if (!frozenSince) frozenSince = now;
  if (now - frozenSince < 2 || placing || $('banner').dataset.key === 'frozen') return;
  if (tracker.stuck) {
    banner('Robot ilerlemiyor; bir şeye dayanmış olabilir.', { seconds: 0, key: 'frozen' });
  } else {
    banner('Robotun bildirdiği yer değişmiyor. Takılmadıysa ekrandaki yer tahmindir.', {
      seconds: 0,
      key: 'frozen',
      action: { label: 'Yerini göster', run: startPlacing },
    });
  }
}

function startPlacing() {
  placing = true;
  banner('Robotun şu an gerçekten durduğu yere dokun.', { seconds: 0, key: 'place' });
}

function clearPin() {
  pin = null;
  $('goto').hidden = true;
  stage.setPin(null);
}

function tapFloor(x, y) {
  if (editor.active || !home || document.body.dataset.screen !== 'drive') return;
  const p = stage.pick(x, y);
  if (!p || !home.grid.isFloor(p.x, p.y)) return clearPin();
  if (placing) {
    placing = false;
    hideBanner('place');
    const confirmed = tracker.confirmed;
    tracker.reset({ x: p.x, y: p.y, a: tracker.shown.a }, clock());
    tracker.confirmed = confirmed;
    stage.trail.last = null;
    return undefined;
  }
  if (stage.rig.mode === 'eye') return undefined;
  pin = p;
  stage.setPin(p);
  $('goto').hidden = false;
  return undefined;
}

function sendGoto() {
  if (!pin) return;
  link.send('goto', home.toRobot(pin.x, pin.y));
  $('goto').hidden = true;
}

// ---------------------------------------------------------------- eşya düzenleme

const editor = new Editor({
  stage: {
    get canvas() {
      return $('view');
    },
    pick: (x, y) => stage.pick(x, y),
    select: (i) => stage.select(i),
    moveItem: (i, it) => stage.moveItem(i, it),
  },
  shelf: $('shelf'),
  hint: $('tray-hint'),
  buttons: { turn: $('t-turn'), smaller: $('t-smaller'), bigger: $('t-bigger'), remove: $('t-delete'), undo: $('t-undo') },
  onChange: saveFurniture,
});
let viewBeforeEdit = 'chase';

function openEditor() {
  if (armed) link.send('arm', { on: false });
  closeSheet();
  hideBanner();
  clearPin();
  viewBeforeEdit = settings.view;
  stage.rig.setMode('top');
  $('cockpit').hidden = true;
  $('views').hidden = true;
  $('tray').hidden = false;
  editor.open(furniture);
  layout();
}

function closeEditor() {
  if (!editor.active) return;
  editor.close();
  $('tray').hidden = true;
  $('views').hidden = false;
  $('cockpit').hidden = false;
  setView(viewBeforeEdit);
  layout();
}

// ---------------------------------------------------------------- gerçek robota geçiş

/** Köprünün oturum durumunu ekrana yansıtır. */
function followSession() {
  const ready = session.phase === 'ready' && bridge?.map;
  const mail = SIGNED_IN.has(session.phase) ? session.email || '' : '';
  for (const el of document.querySelectorAll('.mail')) setText(el, mail);
  $('account').hidden = !mail;
  if (document.body.dataset.screen === 'title') {
    setText($('go-main'), ready ? `${session.device.name} ile sür` : 'Robotuma bağlan');
  }
  if (!wantRobot) return;
  const { phase } = session;
  if (phase === 'signed_out') {
    openSheet('email');
    if (session.msg) showProblem(session.msg);
  } else if (phase === 'code_sent') {
    setText($('sent-to'), session.email || 'E-posta');
    if (sheetAt() !== 'code') openSheet('code');
  } else if (phase === 'signing_in') busy('Hesaba giriş yapılıyor', 'Birkaç saniye sürebilir.');
  else if (phase === 'choose') listDevices();
  else if (phase === 'connecting') busy('Robota bağlanılıyor', `${session.device?.name || 'Robot'} aranıyor.`, { logout: true });
  else if (phase === 'failed') busy('Bağlanamadık', session.msg, { retry: true, logout: true });
  else if (phase === 'ready' && !bridge.map) busy('Evin çiziliyor', 'Robottan harita alınıyor. İlk seferde yarım dakika sürebilir.', { logout: true });
  else if (ready) {
    wantRobot = false;
    closeSheet();
    enter(bridge);
  }
}

function listDevices() {
  const box = $('devices');
  box.replaceChildren();
  for (const d of session.devices || []) {
    const b = document.createElement('button');
    b.className = 'device';
    const name = document.createElement('b');
    name.textContent = d.name;
    const info = document.createElement('span');
    info.textContent = d.online ? d.product : `${d.product}, çevrimdışı görünüyor`;
    b.append(name, info);
    b.onclick = () => bridge.send('select', { id: d.id });
    box.append(b);
  }
  if (!session.devices?.length) {
    const p = document.createElement('p');
    p.textContent = 'Bu hesapta robot yok. Robotun başka bir e-postaya kayıtlıysa onunla bağlan. Mi Home uygulamasına ekliyse önce Roborock uygulamasına taşıman gerekir.';
    box.append(p);
  }
  openSheet('devices');
}

function enter(l) {
  if (link !== l) show(l);
  if (l.kind === 'demo') l.endTour();
  setScreen('drive');
  showStatus();
  showCockpit();
  if (l.kind === 'demo') {
    // Tur durur durmaz direksiyon kullanıcıya geçsin.
    link.send('arm', { on: true });
    const touch = $('cockpit').classList.contains('touch');
    banner(touch ? 'Kumanda kolunu sürükleyerek sür.' : 'W A S D ya da ok tuşlarıyla sür. Boşluk tuşu durdurur.', { seconds: 7, key: 'how' });
  }
}

function goHome() {
  closeSheet();
  if (armed) link.send('arm', { on: false });
  else link.send('stop');
  if (link !== demo) {
    show(demo);
  }
  demo.tour();
  setScreen('title');
  followSession();
}

function openBridge() {
  bridge = new BridgeLink();
  listen(bridge);
  bridge.on('session', (s) => {
    const changed = s.device?.id !== session.device?.id;
    session = s;
    if (changed) bridge.map = null;
    bridge.device = s.device || null;
    bridge.key = `bridge:${s.device?.id || ''}`;
    if (link === bridge && s.phase !== 'ready' && s.phase !== 'connecting') {
      // Sürerken kapanan oturumun nedeni söylensin, yalnızca açılış ekranına düşülmesin.
      if (s.msg) wantRobot = true;
      goHome();
    } else if (link === bridge) showStatus();
    followSession();
  });
  bridge.on('close', () => {
    if (link === bridge) {
      applyArmed(false);
      applyStatus({ state: 'offline' });
      banner('Bilgisayardaki program kapandı. Yeniden açılınca kendiliğinden bağlanır.', { bad: true, seconds: 0, key: 'bridge' });
    }
  });
  bridge.on('open', () => hideBanner('bridge'));
  bridge.on('problem', ({ msg }) => showProblem(msg));
}

/** connect.html'deki giriş, robot seçme ve uyarı pencerelerinin düğmeleri. */
function wireBridge() {
  for (const b of document.querySelectorAll('[data-logout]')) {
    b.onclick = () => {
      wantRobot = true; // çıkınca yeni hesabın e-posta penceresi açılsın
      bridge.send('logout');
    };
  }
  $('account-change').onclick = () => openSheet('account');
  $('m-account').onclick = () => openSheet('account');
  $('account-keep').onclick = closeSheet;

  const submit = (step, send) => {
    const form = document.querySelector(`form[data-step="${step}"]`);
    form.onsubmit = (e) => {
      e.preventDefault();
      form.querySelector('.problem')?.remove();
      form.querySelector('.strong').disabled = true;
      setTimeout(() => (form.querySelector('.strong').disabled = false), 4000);
      send();
    };
  };
  submit('email', () => bridge.send('code', { email: $('email').value.trim() }));
  submit('code', () => bridge.send('login', { code: $('code').value.replace(/\s/g, '') }));
  $('other-mail').onclick = () => bridge.send('logout');
  $('busy-retry').onclick = () => bridge.send('retry');
  $('safety-ok').onclick = () => {
    store.set('guvenlik', true);
    takeWheel();
  };
  $('m-switch').onclick = () => {
    wantRobot = true;
    bridge.send('switch');
  };
}

/** Giriş adımındaki hata (yanlış kod gibi) açık formun üstünde görünür. */
function showProblem(msg) {
  const form = document.querySelector(`[data-step="${sheetAt()}"]`);
  if (!form) return;
  let note = form.querySelector('.problem');
  if (!note) {
    note = document.createElement('p');
    note.className = 'problem';
    note.setAttribute('role', 'alert');
    form.querySelector('h2').after(note);
  }
  note.textContent = msg;
  for (const el of form.querySelectorAll('button')) el.disabled = false;
}

// ---------------------------------------------------------------- düğmeler

function wire() {
  $('go-main').onclick = () => {
    if (!hasBridge) return enter(demo);
    wantRobot = true;
    return followSession();
  };
  $('go-other').onclick = () => (hasBridge ? enter(demo) : openSheet('how'));
  $('sheet-close').onclick = () => {
    wantRobot = false;
    closeSheet();
  };
  for (const b of document.querySelectorAll('[data-close]')) b.onclick = closeSheet;

  $('arm').onclick = () => takeWheel();
  // Bir parmak direksiyondayken ikinci parmak "click" üretmez; o yüzden dokunulduğu anda dur.
  $('stop').addEventListener('pointerdown', halt);
  $('stop').onclick = halt; // klavye ve ekran okuyucu
  $('interrupt-ok').onclick = () => takeWheel(true);
  $('goto').onclick = sendGoto;

  $('views').onclick = (e) => {
    const b = e.target.closest('[data-view]');
    if (b) setView(b.dataset.view);
  };
  $('gears').onclick = (e) => {
    const b = e.target.closest('[data-gear]');
    if (b) setGear(b.dataset.gear);
  };
  $('menu').onclick = () => (sheetAt() === 'menu' ? closeSheet() : openMenu());
  $('m-dock').onclick = () => {
    closeSheet();
    link.send('dock');
  };
  $('m-find').onclick = () => link.send('find');
  $('m-furnish').onclick = openEditor;
  $('m-home').onclick = goHome;
  $('t-done').onclick = closeEditor;
  for (const key of ['assist', 'invert', 'sound']) {
    const box = $(`s-${key}`);
    box.checked = settings[key];
    box.onchange = () => {
      settings[key] = box.checked;
      saveSettings();
      if (key === 'invert') controls.invert = box.checked;
      if (key === 'sound') motor.enable(box.checked);
    };
  }
  setGear(settings.gear);
  $('cockpit').classList.toggle('touch', matchMedia('(pointer: coarse)').matches);
  document.addEventListener('pointerdown', (e) => {
    // Sürerken pano, parmağın altındaki düğmeyi kaydırmasın diye olduğu gibi kalır.
    if (!armed || !e.target.closest('#cockpit')) setTouch(e.pointerType !== 'mouse');
  });
}

function openMenu() {
  $('m-switch').hidden = link.kind !== 'bridge' || !(session.robots > 1);
  $('m-account').hidden = link.kind !== 'bridge';
  openSheet('menu');
  showFacts();
}

function showFacts() {
  if (sheetAt() !== 'menu') return;
  const now = clock();
  const rate = poseTimes.filter((t) => now - t < 5).length / 5;
  const lines = [];
  if (link.kind === 'bridge') {
    const where = { local: 'ev ağı üzerinden', cloud: 'internet üzerinden' }[status.link] || 'yok';
    lines.push(`Bağlantı: ${where}${status.rtt ? `, yanıt ${Math.round(status.rtt)} ms` : ''}`);
  }
  lines.push(`Konum: saniyede ${decimal(rate, 1)} kez${tracker.frozen ? ' (değişmiyor)' : ''}`);
  if (Math.abs(tracker.scaleV - 1) > 0.02) lines.push(`Robot, verilen hızın ${decimal(tracker.scaleV, 2)} katıyla gidiyor`);
  setText($('facts'), lines.join('\n'));
}

function onKey(code) {
  if (document.body.dataset.screen !== 'drive') return;
  if (code === 'Escape') {
    if (!$('sheet').hidden) closeSheet();
    else if (editor.active) closeEditor();
    else clearPin();
  } else if (editor.active) {
    if (code === 'KeyR') $('t-turn').click();
    if (code === 'Delete' || code === 'Backspace') $('t-delete').click();
  } else if (code === 'Digit1') setView('chase');
  else if (code === 'Digit2') setView('eye');
  else if (code === 'Digit3') setView('top');
  else if (code === 'KeyQ' || code === 'KeyE') {
    const order = Object.keys(GEARS);
    const i = order.indexOf(settings.gear) + (code === 'KeyE' ? 1 : -1);
    if (order[i]) setGear(order[i]);
  } else if (code === 'Enter' && !armed && $('sheet').hidden && document.activeElement === document.body) takeWheel();
}

const controls = new Controls({
  stick: $('stick'),
  knob: $('knob'),
  onKey,
  onStop: () => document.body.dataset.screen === 'drive' && halt(),
});

// ---------------------------------------------------------------- döngü

let lastFrame = 0;
let lastFacts = 0;

function frame() {
  requestAnimationFrame(frame);
  const now = clock();
  const passed = now - lastFrame;
  const dt = Math.min(0.1, passed);
  lastFrame = now;
  if (!link || !home) return;

  const input = controls.read();
  if (armed) drive(now, dt, input);
  else if (input.active && !arming && controls.used === 'keys' && status.state !== 'offline' && $('sheet').hidden && !editor.active && document.body.dataset.screen === 'drive' && $('banner').hidden) {
    banner('Önce “Direksiyona geç” düğmesine bas.', { seconds: 3 });
  }
  if (arming && now - arming > 20) {
    arming = 0;
    showCockpit();
  }
  if (input.active && controls.used === 'keys') setTouch(false);

  demo.step(passed);
  tracker.update(now);
  watchFrozen(now);

  const pose = tracker.shown;
  const { speed } = tracker;
  stage.render(dt, {
    pose,
    confirmed: tracker.confirmed,
    moving: speed > 0.02,
    speed,
    state: status.state,
    drawing: document.body.dataset.screen === 'drive',
  });

  motor.update(document.body.dataset.screen === 'drive' ? speed : 0, armed ? Math.abs(throttle.w) : 0);
  if (document.body.dataset.screen !== 'drive') return;
  const room = home.rooms.find((r) => r.id === home.grid.roomAt(pose.x, pose.y));
  setText($('room'), room?.name || (home.rooms.length === 1 ? 'Ev' : 'Koridor'));
  setText($('speed'), decimal(speed < 0.005 ? 0 : speed, 2));
  for (const k of $('keys').children) k.classList.toggle('on', controls.held.has(k.dataset.key));
  if (pin && !$('goto').hidden) {
    const p = stage.project(pin.x, pin.y, 0.34);
    const b = $('goto');
    const half = b.offsetWidth / 2 + 8;
    const x = Math.min(innerWidth - half, Math.max(half, p.x));
    b.style.transform = `translate(${x - b.offsetWidth / 2}px, ${Math.max(70, p.y - 60)}px)`;
    b.style.visibility = p.visible ? '' : 'hidden';
  }
  if (now - lastFacts > 0.5) {
    lastFacts = now;
    showFacts();
  }
}

async function start() {
  // Zemindeki oda adları bu yazı tipiyle çizilir; gelmezse 1,5 saniye sonra onsuz devam edilir.
  const fonts = ['600 40px "Barlow Condensed"', '500 20px Barlow'].flatMap((f) => [document.fonts.load(f, 'Abc'), document.fonts.load(f, 'Şğı')]);
  await Promise.race([Promise.all(fonts), new Promise((r) => setTimeout(r, 1500))]).catch(() => {});
  try {
    stage = new Stage($('view'));
  } catch (err) {
    console.error(err);
    setText($('lead'), 'Bu tarayıcı 3D çizim yapamıyor. Güncel bir Chrome, Edge, Safari ya da Firefox ile dene.');
    $('go-main').hidden = true;
    return;
  }

  demo = new DemoLink();
  listen(demo);
  link = demo;
  demo.start();
  demo.tour();
  wire();
  watchCanvas($('view'), {
    onDrag: (dx, dy) => document.body.dataset.screen === 'drive' && stage.rig.drag(dx, dy, innerHeight),
    onZoom: (f) => document.body.dataset.screen === 'drive' && stage.rig.zoomBy(f),
    onTap: tapFloor,
    onGrab: (phase, x, y) => editor.active && editor.grab(phase, x, y),
  });
  addEventListener('resize', layout);
  document.addEventListener('visibilitychange', () => {
    // Sekme arkaya geçince sürüş durur; robot gözetimsiz ilerlemesin.
    if (document.hidden) {
      controls.release();
      if (armed) halt();
    }
  });
  addEventListener('pagehide', () => armed && link.send('stop'));
  addEventListener('pointerdown', () => settings.sound && motor.enable(true), { once: true });

  setText($('go-main'), hasBridge ? 'Robotuma bağlan' : 'Örnek evi sür');
  setText($('go-other'), hasBridge ? 'Örnek evde dene' : 'Kendi robotumla sür');
  $('go-main').disabled = false;
  $('go-other').hidden = false;
  controls.invert = settings.invert;
  setScreen('title');
  if (hasBridge) {
    wireBridge();
    openBridge();
  }
  lastFrame = clock();
  requestAnimationFrame(frame);
  // Testler ve sorun ayıklama için
  window.pilot = { stage, tracker, demo, settings, controls, get link() { return link; }, get home() { return home; }, get status() { return status; }, get armed() { return armed; } };
}

start();
