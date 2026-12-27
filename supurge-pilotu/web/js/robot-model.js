// Beyaz S8 ve şarj istasyonu. Robotun önü +x yönüne bakar.

import * as THREE from '../vendor/three/three.module.min.js';
import { blobTexture } from './textures.js';

const V = (r, y) => new THREE.Vector2(r, y);

export class RobotModel {
  constructor() {
    this.group = new THREE.Group();
    const white = new THREE.MeshPhysicalMaterial({
      color: '#f8f8f5',
      roughness: 0.32,
      clearcoat: 0.6,
      clearcoatRoughness: 0.25,
    });
    const dark = new THREE.MeshStandardMaterial({ color: '#23292a', roughness: 0.35 });
    const grey = new THREE.MeshStandardMaterial({ color: '#dcdedb', roughness: 0.5 });
    const red = new THREE.MeshStandardMaterial({ color: '#c41e3a', roughness: 0.35, emissive: '#5a0010' });
    this.light = new THREE.MeshBasicMaterial({ color: '#ffffff' });

    const add = (geometry, material, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(geometry, material);
      m.position.set(x, y, z);
      m.receiveShadow = true;
      this.group.add(m);
      return m;
    };

    // Gövde ve üst kapak
    add(new THREE.LatheGeometry([V(0, 0.013), V(0.16, 0.013), V(0.169, 0.02), V(0.169, 0.066)], 72), dark);
    add(
      new THREE.LatheGeometry(
        [V(0.1695, 0.067), V(0.1735, 0.069), V(0.1735, 0.073), V(0.171, 0.0775), V(0.164, 0.0805), V(0.12, 0.0818), V(0, 0.0822)],
        72,
      ),
      white,
    );
    // Arka kenar ve öndeki hareketli tampon
    const side = [V(0.171, 0.018), V(0.1735, 0.022), V(0.1735, 0.0635), V(0.172, 0.066)];
    const front = [V(0.1725, 0.017), V(0.1765, 0.021), V(0.1765, 0.063), V(0.1745, 0.066)];
    const span = 1.16 * Math.PI;
    add(new THREE.LatheGeometry(front, 56, Math.PI / 2 - span / 2, span), white);
    add(new THREE.LatheGeometry(side, 40, Math.PI / 2 + span / 2 + 0.02, 2 * Math.PI - span - 0.04), grey);
    // Tampondaki 3D sensör penceresi
    const lens = 0.9;
    add(new THREE.LatheGeometry([V(0.1772, 0.034), V(0.1772, 0.054)], 24, Math.PI / 2 - lens / 2, lens), dark);

    // Lazer kulesi, altında kırmızı halka
    const tx = -0.042;
    add(new THREE.CylinderGeometry(0.046, 0.049, 0.003, 44), red, tx, 0.0832);
    add(new THREE.CylinderGeometry(0.043, 0.043, 0.012, 44), dark, tx, 0.0895);
    this.turret = add(
      new THREE.LatheGeometry([V(0.047, 0.0935), V(0.0482, 0.0945), V(0.047, 0.0965), V(0.03, 0.0972), V(0, 0.0973)], 44),
      white,
      tx,
    );
    // Düğmeler
    add(new THREE.CylinderGeometry(0.0125, 0.0125, 0.0016, 30), grey, 0.072, 0.0826);
    this.lamp = add(new THREE.TorusGeometry(0.0125, 0.0013, 8, 34).rotateX(Math.PI / 2), this.light, 0.072, 0.0833);
    for (const z of [-0.031, 0.031]) add(new THREE.CylinderGeometry(0.006, 0.006, 0.0014, 20), grey, 0.068, 0.0828, z);
    // Kapak ayrım çizgisi
    add(new THREE.TorusGeometry(0.128, 0.0006, 4, 64, 2.2).rotateX(Math.PI / 2).rotateY(1.1), grey, 0, 0.0819);

    // Yan fırça
    this.brush = new THREE.Group();
    this.brush.position.set(0.112, 0.008, 0.118);
    for (let i = 0; i < 5; i++) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.002, 0.005).translate(0.042, 0, 0), dark);
      arm.rotation.y = (i * Math.PI * 2) / 5;
      this.brush.add(arm);
    }
    this.group.add(this.brush);

    const blob = new THREE.Mesh(
      new THREE.PlaneGeometry(0.5, 0.5).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false }),
    );
    blob.position.y = 0.0065;
    blob.renderOrder = 3;
    this.group.add(blob);
  }

  /** Işık rengi: sürüşte turkuaz, hatada kırmızı, şarjda nefes alır. */
  update(dt, speed, state, time) {
    this.brush.rotation.y -= dt * (speed > 0.01 ? 14 : 0);
    const color = { remote: '#19c7bb', error: '#ff2b3f', charging: '#ffffff' }[state] || '#ffffff';
    const glow = state === 'charging' ? 0.55 + 0.45 * Math.sin(time * 2.2) : 1;
    this.light.color.set(color).multiplyScalar(glow);
  }
}

/** Şarj istasyonu; önü +x yönüne bakar, arkası duvardadır. */
export function dockModel() {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: '#f4f4f0', roughness: 0.4 });
  const dark = new THREE.MeshStandardMaterial({ color: '#2a3132', roughness: 0.5 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.15), white);
  body.position.set(-0.03, 0.05, 0);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.012, 0.15), dark);
  plate.position.set(0.05, 0.007, 0);
  const lamp = new THREE.Mesh(
    new THREE.BoxGeometry(0.003, 0.006, 0.05),
    new THREE.MeshBasicMaterial({ color: '#19c7bb' }),
  );
  lamp.position.set(0.001, 0.078, 0);
  for (const m of [body, plate]) {
    m.castShadow = true;
    m.receiveShadow = true;
  }
  g.add(body, plate, lamp);
  return g;
}
