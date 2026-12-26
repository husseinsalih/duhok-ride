import * as THREE from 'three';
import { ROAD } from './config.js';

const mat = (color) => new THREE.MeshLambertMaterial({ color });
const unitBox = new THREE.BoxGeometry(1, 1, 1);

// Draws many boxes in one call. Each item: [x, y, z, width, height, depth, color]
function boxes(scene, items) {
  const mesh = new THREE.InstancedMesh(unitBox, mat(0xffffff), items.length);
  const o = new THREE.Object3D();
  const c = new THREE.Color();
  items.forEach(([x, y, z, w, h, d, color], i) => {
    o.position.set(x, y, z);
    o.scale.set(w, h, d);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    mesh.setColorAt(i, c.set(color));
  });
  scene.add(mesh);
}

export function buildWorld(scene) {
  scene.background = new THREE.Color(0x9ecbf0);
  scene.fog = new THREE.Fog(0x9ecbf0, 80, 420);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a60, 2));
  const sun = new THREE.DirectionalLight(0xfff0d0, 1.2);
  sun.position.set(30, 60, 20);
  scene.add(sun);

  // Seeded random, so the street looks the same on every visit.
  let seed = 7;
  const rand = (lo, hi) => lo + ((seed = (seed * 16807) % 2147483647) / 2147483647) * (hi - lo);
  const pick = (list) => list[Math.floor(rand(0, list.length))];

  const start = 40;
  const end = -ROAD.length - 40;
  const mid = (start + end) / 2;
  const len = start - end;
  const flat = [
    [0, -0.55, mid, 600, 1, len + 400, '#b8a57e'],          // ground
    [0, -0.04, mid, ROAD.halfWidth * 2, 0.1, len, '#44464a'], // road
  ];
  const solid = [];
  for (const side of [-1, 1]) {
    flat.push([side * 5.5, 0.05, mid, 3, 0.1, len, '#c9c3b5']);     // pavement
    flat.push([side * 4.05, 0.09, mid, 0.15, 0.18, len, '#e8e4d8']); // kerb
    for (let z = start; z > end; ) {
      const depth = rand(6, 14);
      const height = rand(4, 12);
      const front = 7;
      const width = rand(6, 10);
      const x = side * (front + width / 2);
      solid.push([x, height / 2, z - depth / 2, width, height, depth, pick(['#e6d3ae', '#d9b38c', '#f0e6d2', '#c98f6b', '#b9c4c9', '#dcc07a'])]);
      solid.push([side * (front - 0.02), 1.2, z - depth / 2, 0.1, 2.4, depth * 0.7, pick(['#3b5d73', '#6b3b32', '#2f5b45', '#555a60'])]); // shopfront
      for (let y = 3.6; y < height - 0.8; y += 2.6)
        for (let dz = 1.5; dz < depth - 1; dz += 2.4)
          solid.push([side * (front - 0.02), y, z - dz, 0.1, 1.3, 1, '#34495a']); // window
      z -= depth + rand(0.3, 2);
    }
    for (let z = 20; z > -ROAD.length; z -= 18) {
      solid.push([side * 6, 1.3, z, 0.25, 2.6, 0.25, '#6b4a2f']); // tree trunk
      solid.push([side * 6, 3.1, z, 1.6, 1.4, 1.6, '#4f7d3a']);   // tree top
    }
  }
  for (let z = 30; z > end; z -= 6) flat.push([0, 0.015, z, 0.15, 0.01, 3, '#f2d64b']); // centre dashes
  for (const z of [7, -ROAD.length - 2])
    for (let x = -3.5; x <= 3.5; x += 1) solid.push([x, 0.5, z, 1, 1, 0.4, (x + 3.5) % 2 ? '#ffffff' : '#c0392b']); // barriers
  boxes(scene, flat);
  boxes(scene, solid);

  // Mountains on both sides and beyond the far end.
  const rock = new THREE.MeshLambertMaterial({ color: 0x8792a0, fog: false }); // visible past the fog
  const peak = (x, z) => {
    const h = rand(50, 110);
    const m = new THREE.Mesh(new THREE.ConeGeometry(rand(60, 110), h, 7), rock);
    m.position.set(x, h / 2 - 2, z);
    scene.add(m);
  };
  for (let z = 80; z > end - 100; z -= 90) { peak(-200, z); peak(200, z); }
  for (let x = -150; x <= 150; x += 75) peak(x, end - 180);
}

// Handlebars, stem and front wheel. The returned group turns with the steering.
export function buildHandlebars() {
  const bars = new THREE.Group();
  const add = (geometry, color, [x, y, z], [rx, ry, rz] = [0, 0, 0]) => {
    const m = new THREE.Mesh(geometry, mat(color));
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    bars.add(m);
  };
  const side = [0, 0, Math.PI / 2];
  add(new THREE.CylinderGeometry(0.014, 0.014, 0.56, 10), 0xb8bcc2, [0, 0, 0], side);       // bar
  for (const x of [-0.25, 0.25]) add(new THREE.CylinderGeometry(0.022, 0.022, 0.11, 10), 0x1b1b1b, [x, 0, 0], side); // grips
  add(new THREE.CylinderGeometry(0.02, 0.02, 0.55, 10), 0xb03a2e, [0, -0.27, -0.14], [0.47, 0, 0]); // stem and fork
  add(new THREE.TorusGeometry(0.32, 0.028, 8, 40), 0x151515, [0, -0.64, -0.36], [0, Math.PI / 2, 0]); // wheel
  return bars;
}
