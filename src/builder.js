// Collects many small shapes into one mesh per material, which keeps draw calls low. Given a
// cell size it also keeps each patch of ground apart, so that patches out of view are skipped.
import * as THREE from 'three';

export function createBuilder({ cell = 0 } = {}) {
  const batches = new Map();
  const color = new THREE.Color();
  let ground = null; // the ground's height at (x, z), once it is known
  const batch = (key, x, z) => {
    const id = cell ? `${key} ${Math.floor(x / cell)} ${Math.floor(z / cell)}` : key;
    let b = batches.get(id);
    if (!b) batches.set(id, (b = { key, position: [], normal: [], uv: [], color: [], lift: [] }));
    return b;
  };
  // How high a point stands above the ground, for soft shading at the foot of walls.
  const lift = (x, y, z) => (ground ? y - ground(x, z) : 100);

  // Any geometry, painted one colour.
  function add(key, geometry, tint = '#ffffff') {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    const { position, normal, uv, color: own } = g.attributes; // own colours get tinted
    color.set(tint);
    let b;
    for (let i = 0; i < position.count; i++) {
      if (i % 3 === 0) // a whole triangle goes in one patch
        b = batch(key, (position.getX(i) + position.getX(i + 1) + position.getX(i + 2)) / 3,
          (position.getZ(i) + position.getZ(i + 1) + position.getZ(i + 2)) / 3);
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      b.position.push(x, y, z);
      b.lift.push(lift(x, y, z));
      b.normal.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      b.uv.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
      if (own) b.color.push(own.getX(i) * color.r, own.getY(i) * color.g, own.getZ(i) * color.b);
      else b.color.push(color.r, color.g, color.b);
    }
  }

  // A flat face. Corners go bottom-left, bottom-right, top-right, top-left, as seen from the front.
  const u = new THREE.Vector3(), v = new THREE.Vector3(), n = new THREE.Vector3();
  function quad(key, p0, p1, p2, p3, tint = '#ffffff', [u0, v0, u1, v1] = [0, 0, 1, 1]) {
    const b = batch(key, (p0[0] + p2[0]) / 2, (p0[2] + p2[2]) / 2);
    color.set(tint);
    u.set(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
    v.set(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]);
    n.crossVectors(u, v).normalize();
    for (const [p, s, t] of [[p0, u0, v0], [p1, u1, v0], [p2, u1, v1], [p0, u0, v0], [p2, u1, v1], [p3, u0, v1]]) {
      b.position.push(p[0], p[1], p[2]);
      b.lift.push(lift(p[0], p[1], p[2]));
      b.normal.push(n.x, n.y, n.z);
      b.uv.push(s, t);
      b.color.push(color.r, color.g, color.b);
    }
  }

  function toGeometry(b) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(b.normal, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(b.color, 3));
    g.setAttribute('lift', new THREE.Float32BufferAttribute(b.lift, 1));
    return g;
  }

  // Every mesh to draw, as [key, geometry]. A material whose patches are small is drawn in one
  // go, as skipping some of them would save less than the extra draws cost.
  function meshes() {
    const keys = new Map();
    for (const b of batches.values()) keys.set(b.key, [...(keys.get(b.key) ?? []), b]);
    return [...keys].flatMap(([key, parts]) => {
      const corners = parts.reduce((sum, b) => sum + b.lift.length, 0);
      if (corners > 4500 * parts.length) return parts.map((b) => [key, toGeometry(b)]);
      const all = Object.fromEntries(['position', 'normal', 'uv', 'color', 'lift'].map((name) => [name, parts.flatMap((b) => b[name])]));
      return [[key, toGeometry(all)]];
    });
  }

  return {
    add,
    quad,
    geometry: (key) => toGeometry(batches.get(key)), // for builders without cells
    meshes,
    keys: () => [...new Set([...batches.values()].map((b) => b.key))],
    setGround: (at) => { ground = at; },
  };
}
