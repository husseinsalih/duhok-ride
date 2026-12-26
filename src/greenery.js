// Where the trees and grass grow: along the main roads, in the parks and lawns, and in yards
// between the houses. From afar a tree is a plain blob; near the rider it gets its leaves.
import * as THREE from 'three';
import { seeded, inside, createGrid, MAIN, PAVEMENT } from './area.js';
import { outline, marks } from './streets.js';
import { createBuilder } from './builder.js';

const TINTS = ['#ffffff', '#e2f0c8', '#cfe8d0'];

export function placeTrees(area, town) {
  const { groundAt, net } = area;
  const rand = seeded(77);
  const trees = [];
  const near = createGrid(8);
  const room = (x, z, apart) => near.at(x, z).every((t) => Math.hypot(t.x - x, t.z - z) > apart);
  const add = (x, z, cypress, up = -0.05) => {
    const tree = { x, z, y: groundAt(x, z) + up, cypress, k: rand(0.85, 1.15), turn: rand(0, 6), seed: trees.length };
    trees.push(tree);
    near.add(tree, x - 4, z - 4, x + 4, z + 4);
    return tree;
  };

  // Along the pavements.
  for (const road of area.roads) {
    if (road.rank < MAIN) continue;
    const line = marks(road.points, 2);
    for (const side of [-1, 1])
      for (let i = 5; i < line.length; i += 9) { // every 18 m
        const m = line[i], out = side * (road.half + 2);
        const x = m.x + m.rx * out, z = m.z + m.rz * out;
        if (town.taken(x, z, 0.8) || !net.clear(x, z, 0.8) || !net.clear(x, z, PAVEMENT, (s) => s.road === road || s.road.rank < MAIN) || !room(x, z, 4)) continue;
        add(x, z, side > 0 && rand() < 0.35, 0.18).pit = true;
      }
  }

  // Scattered on a jittered grid over a shape.
  const scatter = (ring, step, chance, cypresses) => {
    const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
    for (let x = Math.min(...xs); x < Math.max(...xs); x += step)
      for (let z = Math.min(...zs); z < Math.max(...zs); z += step) {
        const at = [x + rand(-step, step) * 0.35, z + rand(-step, step) * 0.35];
        if (rand() > chance || !inside(ring, ...at)) continue;
        if (!town.taken(at[0], at[1], 1.2) && net.clear(at[0], at[1], 1.5) && room(at[0], at[1], 3.5)) add(at[0], at[1], rand() < cypresses);
      }
  };
  const open = area.open.map((o) => ({ kind: o.kind, ring: outline(o) }));
  for (const { kind, ring } of open) {
    if (kind === 'park' || kind === 'lawn') scatter(ring, 6, 0.6, 0.3);
    if (kind === 'trees') scatter(ring, 4, 0.6, 0.25);
  }

  // In the yards and gaps between the houses.
  const [x0, z0, x1, z1] = area.square;
  for (let x = x0; x < x1; x += 13)
    for (let z = z0; z < z1; z += 13) {
      const px = x + rand(0, 13), pz = z + rand(0, 13);
      if (rand() > 0.35 || town.taken(px, pz, 1.2) || !net.clear(px, pz, 1.5) || !room(px, pz, 4)) continue;
      if (!net.clear(px, pz, PAVEMENT + 1, (s) => s.road.rank < MAIN) || open.some((o) => inside(o.ring, px, pz))) continue;
      add(px, pz, rand() < 0.3);
    }
  return trees;
}

// The plain shapes trees take from afar.
export function blobShapes(lite) {
  const shade = (geometry, color, low, high) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    const tint = new THREE.Color(color);
    const colors = [];
    const { position } = g.attributes;
    for (let i = 0; i < position.count; i++) {
      const t = THREE.MathUtils.clamp((position.getY(i) - low) / (high - low), 0, 1);
      const c = tint.clone().multiplyScalar(0.6 + 0.6 * t); // darker underneath
      colors.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return g;
  };
  const merge = (parts) => {
    const build = createBuilder();
    for (const g of parts) build.add('tree', g);
    return build.geometry('tree');
  };
  const crown = new THREE.IcosahedronGeometry(1.35, lite ? 0 : 1).scale(1, 0.85, 1).translate(0, 3, 0);
  const cone = new THREE.ConeGeometry(0.62, 4.8, lite ? 6 : 8, 1, true).translate(0, 3, 0);
  return {
    round: merge([shade(crown, '#4a6b2c', 1.8, 4.2), shade(new THREE.CylinderGeometry(0.1, 0.15, 2.2, 5).translate(0, 1.1, 0), '#6b4c33', 0, 2)]),
    cypress: merge([shade(cone, '#35502a', 0.6, 5.4), shade(new THREE.CylinderGeometry(0.08, 0.11, 0.9, 5).translate(0, 0.45, 0), '#5d4632', 0, 1)]),
  };
}

// A tree with its leaves, in a patch of foliage.
export function plant(patch, tree) {
  const { x, y, z, cypress, k, turn } = tree;
  if (cypress) {
    patch.cypress(x, y, z, k, turn);
    return;
  }
  const rand = seeded(tree.seed + 2000);
  patch.round(x, y, z, [[0, 3.15, 0, 1.1], [0.45, 2.75, 0.35, 0.75], [-0.4, 2.85, -0.4, 0.72]]
    .map(([dx, dy, dz, r]) => ({ x: x + dx, y: y + dy, z: z + dz, r, turn: rand(0, 6), tint: TINTS[Math.floor(rand(0, 3))] })));
}

// Every tuft of grass, on the parks and lawns, and dry on the empty lots.
export function placeGrass(area, town, lite) {
  const rand = seeded(78);
  const tufts = [];
  for (const { kind, inner, outer } of area.open) {
    const lush = kind === 'park' || kind === 'lawn';
    if (!lush && kind !== 'lot') continue;
    const per = (lush ? 3 : 0.4) * (lite ? 0.35 : 1); // on each square metre
    for (let i = 0; i + 1 < inner.length; i++) {
      const [ax, az] = inner[i], [bx, bz] = inner[i + 1], [cx, cz] = outer[i + 1], [dx, dz] = outer[i];
      const size = Math.hypot(bx - ax, bz - az) * Math.hypot(dx - ax, dz - az);
      for (let n = Math.round(size * per); n > 0; n--) {
        const u = rand(), v = rand();
        if (kind === 'park' && v > 0.41 && v < 0.58) continue; // the path
        const x = (ax + (bx - ax) * u) * (1 - v) + (dx + (cx - dx) * u) * v;
        const z = (az + (bz - az) * u) * (1 - v) + (dz + (cz - dz) * u) * v;
        if (town.taken(x, z, 0.15) || !area.net.clear(x, z, 0.3)) continue;
        tufts.push({ x, y: area.groundAt(x, z) - 0.02, z, scale: lush ? 1.25 : 0.85, tint: lush ? '#ffffff' : '#f4d79b' });
      }
    }
  }
  return tufts;
}
