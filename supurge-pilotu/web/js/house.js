// geometry.js'in çıkardığı çokgenlerden evin 3D ağlarını kurar.

import * as THREE from '../vendor/three/three.module.min.js';
import { coverage, labelSpot } from './labels.js';
import { wrap } from './motion.js';
import {
  braidTexture,
  hatchTexture,
  kilimTexture,
  labelTexture,
  rugTexture,
  tileTexture,
  woodTexture,
} from './textures.js';

/** Harita noktası -> sahne noktası (harita y'si sahnede -z olur). */
export const at = (x, y, h = 0) => new THREE.Vector3(x, h, -y);

const LABEL_OPACITY = 0.62;

// Odalar sırayla bu duvar renklerini alır; ada göre bilinenler sabittir.
const PAINT = ['#f4dfb8', '#f0c3b8', '#bcdcd6', '#f5d878', '#bdd0ea', '#d8c9e6', '#cfe0b4', '#f3cfa0'];
const KNOWN = [
  [/salon|oturma|living/i, '#f4dfb8'],
  [/mutfak|kitchen/i, '#cfe3c0'],
  [/koridor|antre|hol|hall|corridor/i, '#f3efe6'],
  [/çocuk|cocuk|bebek|kid|child/i, '#f7d874'],
  [/yatak|bed/i, '#f1c2b7'],
  [/banyo|tuvalet|wc|bath|toilet/i, '#a9dbd7'],
  [/çalışma|calisma|ofis|study|office/i, '#bccfea'],
  [/balkon|teras|balcony/i, '#ecb795'],
];

export function paintFor(room, order) {
  const known = KNOWN.find(([re]) => re.test(room.name));
  return known ? known[1] : PAINT[order % PAINT.length];
}

function shapeOf({ outer, holes }) {
  const s = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(x, y)));
  s.holes = holes.map((l) => new THREE.Path(l.map(([x, y]) => new THREE.Vector2(x, y))));
  return s;
}

/** Düz çokgeni yere yatırır. */
const flat = (shapes) => new THREE.ShapeGeometry(shapes.map(shapeOf), 1).rotateX(-Math.PI / 2);

/** Çokgeni yukarı doğru uzatır (taban y=0). */
const tall = (shapes, height) =>
  new THREE.ExtrudeGeometry(shapes.map(shapeOf), { depth: height, bevelEnabled: false, curveSegments: 1 }).rotateX(
    -Math.PI / 2,
  );

// Kamera ile süpürge arasına giren her şeyi saydamlaştıran ortak ayarlar. uSmooth: ekran kartı
// kenar yumuşatma yapabiliyorsa geçiş onun örnekleriyle (alfa kapsama), yoksa noktalarla çizilir.
export const cut = {
  uEye: { value: new THREE.Vector3(0, 5, 5) },
  uFocus: { value: new THREE.Vector3() },
  uCut: { value: 0 },
  uSmooth: { value: 1 },
};

const CUT_HEAD = `
uniform vec3 uEye; uniform vec3 uFocus; uniform float uCut; uniform float uSmooth; varying vec3 vWorld;
float bayer2(vec2 a) { a = floor(a); return fract(a.x * 0.5 + a.y * a.y * 0.75); }
float bayer(vec2 a) { return bayer2(a * 0.5) * 0.25 + bayer2(a); }
float cutaway() {
  if (uCut < 0.01 || vWorld.y < 0.03) return 1.0;
  vec3 ray = uFocus - uEye; float len = length(ray); vec3 dir = ray / len;
  float t = dot(vWorld - uEye, dir);
  float r = length(vWorld - uEye - dir * t) * len / max(t, 0.05);
  float around = smoothstep(0.78, 0.5, r) * smoothstep(len - 0.12, len - 0.3, t);
  float close = smoothstep(len * 0.72, len * 0.52, t);
  float hole = max(around, close) * uCut;
  if (hole < 0.004) return 1.0;
  float grain = bayer(gl_FragCoord.xy) - 0.47;
  return uSmooth > 0.5 ? clamp(1.0 - hole + grain * 0.24, 0.0, 1.0) : step(hole, grain + 0.5);
}
`;

/** Malzemeye dünya konumunu ve kesme davranışını ekler; `extra` renge karışır. */
export function patch(material, { uniforms = {}, head = '', color = '', cutaway = true } = {}) {
  material.alphaToCoverage = cutaway;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, cut, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorld; varying vec3 vWorldNormal;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 wp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
        #endif
        vWorld = (modelMatrix * wp).xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${CUT_HEAD}\nvarying vec3 vWorldNormal;\n${head}`)
      .replace('void main() {', `void main() {\n${cutaway ? 'float seen = cutaway(); if (seen <= 0.0) discard;' : ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${color}`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>\n${cutaway ? 'gl_FragColor.a = seen;' : ''}`);
  };
  material.customProgramCacheKey = () => head + color + cutaway;
  return material;
}

const shared = {};
function textures() {
  if (!shared.wood) {
    shared.wood = woodTexture();
    shared.tile = tileTexture();
    shared.rug = rugTexture();
    shared.hatch = hatchTexture();
    shared.kilim = kilimTexture();
    shared.braid = braidTexture();
  }
  return shared;
}
export const rugMap = (type) => textures()[type === 'rug' ? 'kilim' : 'braid'];

export class House {
  constructor(home) {
    this.home = home;
    this.group = new THREE.Group();
    this.walls = new THREE.Group(); // yalnızca bunun yüksekliği değişir
    this.labels = new THREE.Group();
    this.quarter = 0; // yazıların kaç çeyrek tur döndüğü
    this.shown = 1;
    this.group.add(this.walls, this.labels);
    this.disposables = [];

    const { grid } = home;
    this.shade = this.track(
      new THREE.DataTexture(new Uint8Array(grid.w * grid.h * 4), grid.w, grid.h, THREE.RGBAFormat),
    );
    this.shade.minFilter = this.shade.magFilter = THREE.LinearFilter;
    this.shade.colorSpace = THREE.NoColorSpace;
    this.paint = this.track(
      new THREE.DataTexture(new Uint8Array(grid.w * grid.h * 4), grid.w, grid.h, THREE.RGBAFormat),
    );
    this.paint.colorSpace = THREE.SRGBColorSpace;
    this.gridUniforms = {
      uShade: { value: this.shade },
      uPaint: { value: this.paint },
      uGrid: { value: new THREE.Vector4(grid.res * grid.w, grid.res * grid.h, grid.ox / grid.w, grid.oy / grid.h) },
    };

    this.updateShade(grid);
    this.fillPaint();
    this.buildFloors();
    this.buildWalls();
    this.buildDetails();
  }

  track(d) {
    this.disposables.push(d);
    return d;
  }

  mesh(geometry, material, { cast = false, receive = true, parent = this.group } = {}) {
    this.track(geometry);
    this.track(material);
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = cast;
    m.receiveShadow = receive;
    parent.add(m);
    return m;
  }

  /** Duvar ve eşya diplerindeki yumuşak kararma; ızgaranın uzaklık alanından gelir. */
  updateShade(grid) {
    const data = this.shade.image.data;
    for (let i = 0; i < grid.dist.length; i++) {
      const metres = Math.max(0, grid.dist[i] - 0.5) * grid.res;
      data[i * 4] = Math.min(255, (metres / 0.6) * 255);
      data[i * 4 + 3] = 255;
    }
    this.shade.needsUpdate = true;
  }

  fillPaint() {
    const { grid, rooms } = this.home;
    const data = this.paint.image.data;
    const colors = {};
    rooms.forEach((room, i) => {
      room.paint = paintFor(room, i);
      const c = new THREE.Color(room.paint).convertLinearToSRGB();
      colors[room.id] = [c.r * 255, c.g * 255, c.b * 255];
    });
    for (let i = 0; i < grid.owner.length; i++) {
      const c = grid.floor[i] ? colors[grid.owner[i]] : null;
      if (c) {
        data.set(c, i * 4);
        data[i * 4 + 3] = 255;
      }
    }
    this.paint.needsUpdate = true;
  }

  buildFloors() {
    const { rooms, walls } = this.home;
    const t = textures();
    const ao = {
      uniforms: this.gridUniforms,
      cutaway: false,
      head: 'uniform sampler2D uShade; uniform vec4 uGrid;',
      color: `float near = texture2D(uShade, vec2(vWorld.x, -vWorld.z) / uGrid.xy + uGrid.zw).r * 0.6;
        diffuseColor.rgb *= mix(0.6, 1.0, smoothstep(0.0, 0.3, near));`,
    };
    const rank = ranks(this.home.grid, rooms);
    rooms.forEach((room, i) => {
      const map = (room.kind === 'tile' ? t.tile : t.wood).clone();
      const { x0, x1, y0, y1 } = extent(room.shapes);
      // Parke odanın uzun kenarı boyunca döşenir.
      if (room.kind !== 'tile' && y1 - y0 > x1 - x0) map.rotation = Math.PI / 2;
      this.track(map);
      const tint = new THREE.Color(room.kind === 'tile' ? room.paint : '#ffffff');
      if (room.kind === 'tile') tint.lerp(new THREE.Color('#ffffff'), 0.62);
      else tint.offsetHSL(((i * 7) % 5) * 0.004 - 0.008, 0, 0);
      const material = patch(new THREE.MeshStandardMaterial({ map, color: tint, roughness: 0.62 }), ao);
      // Komşu odalar kapı eşiğinde bir kare üst üste biner; biri kıl payı geriye itilir.
      const back = rank.get(room.id);
      Object.assign(material, { polygonOffset: true, polygonOffsetFactor: back * 0.012, polygonOffsetUnits: back * 2 });
      this.mesh(flat(room.shapes), material);
    });
    // Döşeme: üstü parke ki kapı eşiklerindeki ince aralıklar göze batmasın, yanı ahşap kesit
    const top = this.track(patch(new THREE.MeshStandardMaterial({ map: t.wood, roughness: 0.62 }), ao));
    const slab = new THREE.MeshStandardMaterial({ color: '#a8713f', roughness: 0.8 });
    const base = this.mesh(tall([...rooms.flatMap((r) => r.shapes), ...walls], 0.12), slab, { cast: true });
    base.material = [top, slab];
    base.position.y = -0.1245;
  }

  buildWalls() {
    const { walls, low, posts } = this.home;
    const side = patch(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.92 }), {
      uniforms: this.gridUniforms,
      head: 'uniform sampler2D uPaint; uniform vec4 uGrid;',
      color: `vec3 probe = vWorld + vWorldNormal * 0.09;
        vec4 paint = texture2D(uPaint, vec2(probe.x, -probe.z) / uGrid.xy + uGrid.zw);
        vec3 wallColor = paint.a > 0.5 ? paint.rgb : vec3(0.93, 0.9, 0.84);
        if (paint.a > 0.5) {
          float soft = fwidth(vWorld.y) + 0.001;
          float skirting = 1.0 - smoothstep(0.075 - soft, 0.075 + soft, vWorld.y);
          wallColor = mix(wallColor, vec3(0.95, 0.94, 0.91), skirting);
        }
        diffuseColor.rgb *= wallColor * mix(0.8, 1.0, smoothstep(0.0, 0.5, vWorld.y));`,
    });
    const cap = patch(new THREE.MeshStandardMaterial({ color: '#fffdf8', roughness: 0.9 }));
    if (walls.length) {
      const g = this.track(tall(walls, 1));
      this.track(side);
      this.track(cap);
      const m = new THREE.Mesh(g, [cap, side]);
      m.castShadow = true;
      m.receiveShadow = true;
      this.walls.add(m);
      // Duvar saydamlaşınca da yeri belli olsun diye tabandaki iz
      this.mesh(flat(walls), new THREE.MeshStandardMaterial({ color: '#e6d9c2', roughness: 1 })).position.y = 0.004;
    }
    const wood = patch(new THREE.MeshStandardMaterial({ color: '#c98f58', roughness: 0.7 }));
    if (low.length) this.mesh(tall(low, 0.26), wood, { cast: true });
    if (posts.length) {
      const g = this.track(new THREE.CylinderGeometry(1, 1, 0.34, 10).translate(0, 0.17, 0));
      const mesh = new THREE.InstancedMesh(g, this.track(wood), posts.length);
      const m = new THREE.Matrix4();
      posts.forEach((p, i) => mesh.setMatrixAt(i, m.makeScale(p.r, 1, p.r).setPosition(p.x, 0, -p.y)));
      mesh.castShadow = true;
      this.group.add(mesh);
      this.track(mesh);
    }
  }

  buildDetails() {
    const { rooms, carpets, noGo, noMop, virtualWalls, obstacles } = this.home;
    const t = textures();
    if (carpets.length) {
      const m = this.mesh(flat(carpets), new THREE.MeshStandardMaterial({ map: t.rug, color: '#b8434f', roughness: 1 }));
      m.position.y = 0.005;
    }
    const overlay = (points, material, y) => {
      const m = this.mesh(flat([{ outer: points, holes: [] }]), material, { receive: false });
      m.position.y = y;
      m.renderOrder = 2;
    };
    const red = new THREE.MeshBasicMaterial({ map: t.hatch, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const blue = new THREE.MeshBasicMaterial({ color: '#1b7fbf', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
    for (const zone of noGo) overlay(zone, red, 0.008);
    for (const zone of noMop) overlay(zone, blue, 0.007);
    for (const [[ax, ay], [bx, by]] of virtualWalls) {
      const len = Math.hypot(bx - ax, by - ay);
      const m = this.mesh(
        new THREE.PlaneGeometry(len, 0.14),
        new THREE.MeshBasicMaterial({ color: '#c8102e', transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }),
        { receive: false },
      );
      m.position.copy(at((ax + bx) / 2, (ay + by) / 2, 0.07));
      m.rotation.y = Math.atan2(by - ay, bx - ax);
    }
    if (obstacles.length) {
      // Robotun yerde gördüğü engeller: türü ne olursa olsun küçük bir uyarı konisi
      const cone = new THREE.MeshStandardMaterial({ color: '#c41e3a', roughness: 0.5 });
      const white = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5 });
      for (const o of obstacles) {
        const body = this.mesh(new THREE.CylinderGeometry(0.008, 0.045, 0.13, 18), cone, { cast: true });
        body.position.copy(at(o.x, o.y, 0.065));
        const band = this.mesh(new THREE.CylinderGeometry(0.02, 0.0285, 0.03, 18), white);
        band.position.copy(at(o.x, o.y, 0.075));
      }
    }
    for (const room of rooms) {
      if (!room.name || room.area < 0.8) continue;
      const area = `${room.area.toLocaleString('tr-TR', { maximumFractionDigits: room.area < 10 ? 1 : 0 })} m²`;
      const { texture, ratio } = labelTexture(room.name, area);
      this.track(texture);
      const m = this.mesh(
        new THREE.PlaneGeometry(ratio, 1).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: LABEL_OPACITY, depthWrite: false }),
        { receive: false, parent: this.labels },
      );
      m.renderOrder = 2;
      m.userData = { room, ratio };
    }
    this.placeLabels([]);
  }

  /** Oda adları için eşyaların ve halıların altında kalmayan yerleri bulur: biri düz, biri çeyrek dönük yazıya. */
  placeLabels(items) {
    const covered = coverage(this.home.grid, items);
    for (const m of this.labels.children) {
      const { room, ratio } = m.userData;
      m.userData.spots = [false, true].map((tall) => labelSpot(this.home.grid, room, ratio, covered, tall));
    }
    this.layLabels();
  }

  /** Yazıları seçili yöne göre yerlerine koyar. */
  layLabels() {
    for (const m of this.labels.children) {
      const spot = m.userData.spots[this.quarter % 2];
      m.position.copy(at(spot.x, spot.y, 0.012));
      m.scale.setScalar(spot.size);
      m.rotation.y = (this.quarter * Math.PI) / 2;
    }
  }

  /**
   * Yazılar bakan kişiye göre düz dursun. Kamera döndükçe çeyrek tur dönerler; eşikte
   * gidip gelmesinler diye bir sonraki yöne ancak iyice yaklaşınca geçilir.
   * @param look  kameranın haritada baktığı yön (radyan)
   */
  turnLabels(look, k) {
    const off = wrap(look - Math.PI / 2 - (this.quarter * Math.PI) / 2);
    const turn = Math.abs(off) > 0.98 ? Math.round(off / (Math.PI / 2)) || Math.sign(off) : 0;
    this.shown += ((turn ? 0 : 1) - this.shown) * Math.min(1, k * 2);
    if (turn && this.shown < 0.06) {
      this.quarter = (this.quarter + turn + 4) % 4;
      this.layLabels();
    }
    for (const m of this.labels.children) m.material.opacity = LABEL_OPACITY * this.shown;
  }

  setWallHeight(h) {
    this.walls.scale.y = h;
  }

  dispose() {
    this.group.removeFromParent();
    for (const d of this.disposables) d.dispose();
  }
}

/** Komşu odalara farklı, olabildiğince küçük sıra numaraları verir. */
function ranks(grid, rooms) {
  const { w, owner } = grid;
  const beside = new Map(rooms.map((r) => [r.id, new Set()]));
  for (let i = 0; i < owner.length - w; i++) {
    for (const q of [i + 1, i + w]) {
      if (owner[i] === owner[q]) continue;
      beside.get(owner[i])?.add(owner[q]);
      beside.get(owner[q])?.add(owner[i]);
    }
  }
  const rank = new Map();
  for (const { id } of rooms) {
    const used = new Set([...beside.get(id)].map((o) => rank.get(o)));
    let n = 0;
    while (used.has(n)) n++;
    rank.set(id, n);
  }
  return rank;
}

function extent(shapes) {
  const e = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const { outer } of shapes) {
    for (const [x, y] of outer) {
      e.x0 = Math.min(e.x0, x);
      e.y0 = Math.min(e.y0, y);
      e.x1 = Math.max(e.x1, x);
      e.y1 = Math.max(e.y1, y);
    }
  }
  return e;
}
