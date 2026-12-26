// Draws the cars and the people walking on the pavements (moved in traffic.js).
import * as THREE from 'three';
import { carModels, personModel, PAINT } from './models.js';
import { blob } from './textures.js';
import { carMaterials } from './materials.js';
import { ROAD_LIFT } from './area.js';

const CLOTHES = ['#3d5a80', '#7b4b3a', '#e8e4da', '#5f7a4f', '#8a3b52', '#2f3138', '#b79b6c'];
const lambert = () => new THREE.MeshLambertMaterial({ vertexColors: true });

function instances(scene, geometry, count, colorOf, material = lambert()) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.frustumCulled = false; // they move, so cached bounds would be wrong
  mesh.castShadow = mesh.receiveShadow = true;
  if (colorOf) {
    const color = new THREE.Color();
    for (let i = 0; i < count; i++) mesh.setColorAt(i, color.set(colorOf(i)));
  }
  scene.add(mesh);
  return mesh;
}

// `casts` is off on phones, where the sun's shadows are not redrawn often enough for moving things.
export function createActors(scene, area, carCount, peopleCount, { casts = true } = {}) {
  // Every third car is an SUV.
  const car = carMaterials();
  const fleets = carModels().map(({ paint, glass, details }, kind) => {
    const ids = [...Array(carCount).keys()].filter((i) => (i % 3 === 2 ? 1 : 0) === kind);
    const colorOf = (k) => PAINT[ids[k] % PAINT.length];
    return { ids, parts: [
      instances(scene, paint, ids.length, colorOf, car.paint),
      instances(scene, glass, ids.length, null, car.glass),
      instances(scene, details, ids.length, null, car.details),
    ] };
  });

  const person = personModel();
  const shirt = (i) => CLOTHES[i % CLOTHES.length];
  const shirts = instances(scene, person.shirt, peopleCount, shirt);
  const bodies = instances(scene, person.body, peopleCount);
  const legs = instances(scene, person.leg, peopleCount * 2);
  const arms = instances(scene, person.arm, peopleCount * 2, (i) => shirt(i >> 1));
  const hands = instances(scene, person.hand, peopleCount * 2);

  for (const mesh of [...fleets.flatMap((f) => f.parts), shirts, bodies, legs, arms, hands]) mesh.castShadow = casts;

  // Soft contact shadows, which phones rely on for cars and people.
  const shade = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: blob(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    carCount + peopleCount,
  );
  shade.frustumCulled = false;
  scene.add(shade);

  const base = new THREE.Object3D();
  base.rotation.order = 'YXZ';
  const matrix = new THREE.Matrix4();
  const joint = new THREE.Matrix4();
  const flat = new THREE.Matrix4();
  const none = new THREE.Matrix4().makeScale(0, 0, 0);
  // Standing at (x, z) on the ground, facing (fx, fz), tipped with the slope.
  const frame = ({ x, z, fx, fz }, lift) => {
    const grade = (area.groundAt(x + fx, z + fz) - area.groundAt(x - fx, z - fz)) / 2;
    base.position.set(x, area.groundAt(x, z) + lift, z);
    base.rotation.set(Math.atan(grade), Math.atan2(-fx, -fz), 0);
    base.updateMatrix();
    return base.matrix;
  };
  const limb = (mesh, index, parent, x, y, swing) =>
    mesh.setMatrixAt(index, matrix.multiplyMatrices(parent, joint.makeRotationX(swing).setPosition(x, y, 0)));
  const shadow = (index, parent, width, length) =>
    shade.setMatrixAt(index, matrix.multiplyMatrices(parent, flat.makeScale(width, 1, length).setPosition(0, 0.02, 0)));

  return (cars, walkers) => {
    for (const { ids, parts } of fleets)
      ids.forEach((id, k) => {
        const at = cars[id].hidden ? none : frame(cars[id], ROAD_LIFT + 0.03);
        for (const part of parts) part.setMatrixAt(k, at);
        shadow(id, at, 2.5, 5);
      });
    walkers.forEach((w, i) => {
      const swing = Math.sin(w.step) * 0.42;
      // On the pavement, except where a side street cuts through it.
      const at = frame(w, ROAD_LIFT + (area.net.clear(w.x, w.z) ? 0.15 : 0.02));
      shirts.setMatrixAt(i, at);
      bodies.setMatrixAt(i, at);
      for (const side of [-1, 1]) {
        const n = i * 2 + (side > 0 ? 1 : 0);
        limb(legs, n, at, side * 0.1, 0.85, side * swing);
        limb(arms, n, at, side * 0.245, 1.4, -side * swing * 0.7);
        limb(hands, n, at, side * 0.245, 1.4, -side * swing * 0.7);
      }
      shadow(carCount + i, at, 0.8, 0.8);
    });
    for (const mesh of [...fleets.flatMap((f) => f.parts), shirts, bodies, legs, arms, hands, shade])
      mesh.instanceMatrix.needsUpdate = true;
  };
}
