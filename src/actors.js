// Draws the cars and the people walking on the pavements.
import * as THREE from 'three';

const box = new THREE.BoxGeometry(1, 1, 1);

function instances(scene, count, colorOf) {
  const mesh = new THREE.InstancedMesh(box, new THREE.MeshLambertMaterial(), count);
  mesh.frustumCulled = false; // they move, so cached bounds would be wrong
  const color = new THREE.Color();
  for (let i = 0; i < count; i++) mesh.setColorAt(i, color.set(colorOf(i)));
  scene.add(mesh);
  return mesh;
}

const part = (x, y, z, w, h, d) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(w, h, d));

const CAR_PARTS = [
  part(0, 0.65, 0, 1.7, 0.6, 4.2),    // body
  part(0, 1.2, 0.2, 1.55, 0.55, 2.2), // cabin
  ...[-0.8, 0.8].flatMap((x) => [-1.35, 1.35].map((z) => part(x, 0.34, z, 0.25, 0.66, 0.66))), // wheels
];
const PERSON_PARTS = [part(0, 0.42, 0, 0.3, 0.84, 0.22), part(0, 1.13, 0, 0.46, 0.6, 0.26), part(0, 1.6, 0, 0.24, 0.28, 0.24)];

export function createActors(scene, street, carCount, peopleCount = 28) {
  const paint = ['#f2f2ee', '#b9bec4', '#a93a32', '#2f5f8f', '#2b2d31'];
  const clothes = ['#3d5a80', '#7b4b3a', '#2f2f35', '#5f7a4f', '#8a3b52'];
  const cars = instances(scene, carCount * CAR_PARTS.length, (i) => {
    const p = i % CAR_PARTS.length;
    return p === 0 ? paint[Math.floor(i / CAR_PARTS.length) % paint.length] : p === 1 ? '#39444f' : '#141414';
  });
  const people = instances(scene, peopleCount * PERSON_PARTS.length, (i) => {
    const p = i % PERSON_PARTS.length;
    return p === 0 ? '#33343a' : p === 1 ? clothes[Math.floor(i / 3) % clothes.length] : '#c99a75';
  });
  const walkers = Array.from({ length: peopleCount }, (_, i) => ({
    s: ((i + 0.5) * street.length) / peopleCount,
    offset: (i % 2 ? 1 : -1) * (4.7 + (i % 3) * 0.25),
    direction: i % 4 < 2 ? 1 : -1,
    speed: 0.8 + (i % 5) * 0.12,
  }));

  const base = new THREE.Object3D();
  base.rotation.order = 'YXZ';
  const matrix = new THREE.Matrix4();
  const place = (mesh, index, parts, { s, offset, direction }, lift) => {
    const p = street.at(s, offset);
    const grade = (street.at(s + 1).y - street.at(s - 1).y) / 2;
    base.position.set(p.x, p.y + lift, p.z);
    base.rotation.set(Math.atan(grade * direction), Math.atan2(-p.tx * direction, -p.tz * direction), 0);
    base.updateMatrix();
    parts.forEach((local, i) => mesh.setMatrixAt(index * parts.length + i, matrix.multiplyMatrices(base.matrix, local)));
  };

  return (list, dt) => {
    list.forEach((car, i) => place(cars, i, CAR_PARTS, car, 0.01));
    walkers.forEach((w, i) => {
      w.s += w.direction * w.speed * dt;
      if (w.s < 0 || w.s > street.length) w.direction = w.s < 0 ? 1 : -1;
      place(people, i, PERSON_PARTS, w, 0.06);
    });
    cars.instanceMatrix.needsUpdate = people.instanceMatrix.needsUpdate = true;
  };
}

// Marks the next customer: a tall light, a painted patch by the kerb and a waiting neighbour.
export function createMarker(scene, street) {
  const group = new THREE.Group();
  const glow = new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.45, fog: false, depthWrite: false });
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 14, 12, 1, true), glow);
  const patch = new THREE.Mesh(box, glow);
  const person = new THREE.Group();
  PERSON_PARTS.forEach((local, i) => {
    const mesh = new THREE.Mesh(box, new THREE.MeshLambertMaterial({ color: ['#33343a', '#e8e4d8', '#c99a75'][i] }));
    local.decompose(mesh.position, mesh.quaternion, mesh.scale);
    person.add(mesh);
  });
  group.add(beacon, patch, person);
  scene.add(group);

  return (customer) => {
    group.visible = !!customer;
    if (!customer) return;
    const { s, side } = customer;
    const at = (offset, lift) => { const p = street.at(s, offset); return [p.x, p.y + lift, p.z]; };
    const p = street.at(s);
    beacon.position.set(...at(side * 4.6, 7));
    patch.position.set(...at(side * 3.1, 0.04));
    patch.rotation.y = Math.atan2(-p.tx, -p.tz);
    patch.scale.set(1.6, 0.02, 6);
    person.position.set(...at(side * 4.5, 0.06));
  };
}
