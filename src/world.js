import * as THREE from 'three';
import { ROAD } from './config.js';

const mat = (color, extra) => new THREE.MeshLambertMaterial({ color, ...extra });
const unitBox = new THREE.BoxGeometry(1, 1, 1);

// Builds the scenery along the street. Only the line, the slopes and the side
// street positions are real; buildings and trees are placeholders.
export function buildWorld(scene, street, junctions) {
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

  const start = -60;
  const end = street.length + 60;
  const nearJunction = (s, side, gap) => junctions.some(([at, on]) => on === side && Math.abs(at - s) < gap);

  // Flat ribbons that follow the street, merged into one mesh per colour.
  const ribbons = new Map();
  const quad = (color, a, b, c, d) => {
    if (!ribbons.has(color)) ribbons.set(color, []);
    for (const [p, lift] of [a, b, c, c, b, d]) ribbons.get(color).push(p.x, p.y + lift, p.z);
  };
  const ribbon = (color, from, to, left, right, lift, skip) => {
    for (let s = from; s < to; s += street.step) {
      const next = Math.min(to, s + street.step);
      if (skip?.(s)) continue;
      quad(color, [street.at(s, left), lift], [street.at(s, right), lift], [street.at(next, left), lift], [street.at(next, right), lift]);
    }
  };

  // Boxes placed by distance along the street and sideways offset, turned to face it.
  const solid = [];
  const box = (s, offset, y, width, height, depth, color) => {
    const p = street.at(s, offset);
    solid.push([p.x, p.y + y, p.z, width, height, depth, color, Math.atan2(-p.tx, -p.tz)]);
  };

  ribbon('#b8a57e', start, end, -40, 40, -0.15); // ground
  ribbon('#44464a', start, end, -ROAD.halfWidth, ROAD.halfWidth, 0.01);
  for (let s = start; s < end; s += 6) ribbon('#f2d64b', s, s + 3, -0.08, 0.08, 0.03);

  for (const side of [-1, 1]) {
    const gap = (s) => nearJunction(s, side, 5);
    ribbon('#c9c3b5', start, end, side * 4, side * 7, 0.06, gap);   // pavement
    ribbon('#e8e4d8', start, end, side * 4, side * 4.15, 0.1, gap); // kerb

    for (let s = start; s < end; ) {
      const depth = rand(6, 14);
      const height = rand(4, 12);
      const width = rand(6, 10);
      const mid = s + depth / 2;
      if (junctions.some(([at, on]) => on === side && Math.abs(at - mid) < depth / 2 + 5)) { s += 2; continue; }
      const sink = 2; // foundations, so slopes leave no gap under a wall
      box(mid, side * (7 + width / 2), (height - sink) / 2, width, height + sink, depth, pick(['#e6d3ae', '#d9b38c', '#f0e6d2', '#c98f6b', '#b9c4c9', '#dcc07a']));
      box(mid, side * 6.98, 1.2, 0.1, 2.4, depth * 0.7, pick(['#3b5d73', '#6b3b32', '#2f5b45', '#555a60'])); // shopfront
      for (let y = 3.6; y < height - 0.8; y += 2.6)
        for (let d = 1.5; d < depth - 1; d += 2.4) box(s + d, side * 6.98, y, 0.1, 1.3, 1, '#34495a'); // window
      s += depth + rand(0.3, 2);
    }
    for (let s = 10; s < street.length; s += 18) {
      if (nearJunction(s, side, 7)) continue;
      box(s, side * 6, 1.3, 0.25, 2.6, 0.25, '#6b4a2f'); // tree trunk
      box(s, side * 6, 3.1, 1.6, 1.4, 1.6, '#4f7d3a');   // tree top
    }
  }

  // Side streets: a short stub of road where each one really joins.
  for (const [s, side] of junctions) {
    const corner = (d, off) => [street.at(s + d, side * off), 0.04];
    quad('#4d4f53', corner(-4, 4), corner(-4, 30), corner(4, 4), corner(4, 30));
  }

  for (const s of [0, street.length])
    for (let off = -3.5; off <= 3.5; off += 1) box(s, off, 0.5, 1, 1, 0.4, (off + 3.5) % 2 ? '#ffffff' : '#c0392b'); // barriers

  for (const [color, vertices] of ribbons) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.computeVertexNormals();
    scene.add(new THREE.Mesh(geometry, mat(color, { side: THREE.DoubleSide })));
  }

  const mesh = new THREE.InstancedMesh(unitBox, mat(0xffffff), solid.length);
  const o = new THREE.Object3D();
  const c = new THREE.Color();
  solid.forEach(([x, y, z, w, h, d, color, yaw], i) => {
    o.position.set(x, y, z);
    o.rotation.set(0, yaw, 0);
    o.scale.set(w, h, d);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    mesh.setColorAt(i, c.set(color));
  });
  scene.add(mesh);

  // A ring of mountains around the street, and land far below to meet them.
  const middle = street.at(street.length / 2);
  const low = -20;
  const land = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000), mat('#b0a078'));
  land.rotation.x = -Math.PI / 2;
  land.position.set(middle.x, low, middle.z);
  scene.add(land);
  const rock = mat(0x8792a0, { fog: false }); // visible past the fog
  for (let i = 0; i < 20; i++) {
    const angle = (i / 20) * Math.PI * 2;
    const h = rand(80, 140);
    const m = new THREE.Mesh(new THREE.ConeGeometry(rand(90, 140), h, 7), rock);
    m.position.set(middle.x + Math.cos(angle) * 520, low + h / 2, middle.z + Math.sin(angle) * 520);
    scene.add(m);
  }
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
