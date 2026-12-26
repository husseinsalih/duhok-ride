import * as THREE from 'three';
import { createBuilder } from './builder.js';
import { sceneryMaterials } from './materials.js';
import { createSky, SUN_DIRECTION, SUN_COLOR, SUN_STRENGTH } from './sky.js';
import { createTown } from './town.js';
import { createFoliage } from './foliage.js';
import { drawGround, drawStreets } from './streets.js';
import { placeTrees, blobShapes, plant, placeGrass } from './greenery.js';
import { addMountains } from './mountains.js';

const SUN = SUN_DIRECTION.clone().multiplyScalar(170); // where the shadow camera sits
const CELL = 96; // metres: the rider's surroundings are filled in square by square
const BLOCK = 2; // squares along one side of a group of far trees

// Builds the town of the square in area.json. Where the streets, buildings and slopes are is
// real; how things look is made up to look like Duhok. What is far off is kept plain, and
// detail is added around the rider a little at a time.
export function buildWorld(scene, area, { lite = false } = {}) {
  scene.add(createSky());
  addMountains(scene, { lite });
  scene.fog = new THREE.Fog('#000000', 30, 330); // only its distances are used; see sky.js
  const sun = new THREE.DirectionalLight(SUN_COLOR, SUN_STRENGTH);
  sun.position.copy(SUN);
  sun.castShadow = true;
  // The area with shadows, seen from the sun: wide across, less tall, as a low sun stretches it
  // along the ground. Sizes are in metres, then shadow pixels.
  const [wide, tall, across2, up2] = lite ? [120, 80, 1536, 1024] : [150, 90, 4096, 2048];
  sun.shadow.mapSize.set(across2, up2);
  sun.shadow.radius = lite ? 1 : 2;
  Object.assign(sun.shadow.camera, { left: -wide / 2, right: wide / 2, top: tall / 2, bottom: -tall / 2, near: 1, far: 360 });
  sun.shadow.bias = -0.0003;
  sun.shadow.camera.layers.enable(1); // shadow-only shapes (see foliage.js)
  sun.shadow.normalBias = 0.05;
  scene.add(sun, sun.target);
  // The sun camera's own axes, to move it in whole shadow pixels so edges do not crawl.
  const towards = SUN.clone().normalize();
  const across = new THREE.Vector3(0, 1, 0).cross(towards).normalize();
  const upward = towards.clone().cross(across);
  const snap = (v, texel) => Math.round(v / texel) * texel;
  const aim = new THREE.Vector3();

  const materials = sceneryMaterials(area.names);
  const flat = ['dirt', 'asphalt', 'paving', 'tower', 'tower-trim']; // cast no shadow
  const meshes = (build) => build.meshes().map(([key, geometry]) => {
    const mesh = new THREE.Mesh(geometry, materials[key]);
    mesh.receiveShadow = true;
    mesh.castShadow = !flat.includes(key);
    return mesh;
  });
  const builder = (cell) => {
    const build = createBuilder({ cell });
    build.setGround(area.groundAt); // to shade the foot of walls
    return build;
  };

  // ---- what is always there ----
  const build = builder(200);
  const town = createTown(area, { lite });
  drawGround(scene, area, materials.dirt, town.taken);
  const foliage = createFoliage({ lite });
  const banners = foliage.patch(build, 5);
  const { wires } = drawStreets(build, area, town, banners.flag);
  for (const house of town.houses) town.shell(build, house);
  for (const tower of area.towers) town.tower(build, tower);
  const trees = placeTrees(area, town);
  for (const { x, y, z, pit } of trees)
    if (pit) build.quad('plain', [x - 0.45, y + 0.045, z + 0.45], [x + 0.45, y + 0.045, z + 0.45], [x + 0.45, y + 0.045, z - 0.45], [x - 0.45, y + 0.045, z - 0.45], '#7c6a4f');
  scene.add(...meshes(build), ...banners.objects());
  const cables = new THREE.BufferGeometry();
  cables.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
  scene.add(new THREE.LineSegments(cables, new THREE.LineBasicMaterial({ color: '#2b2b2e' })));

  // ---- the squares around the rider ----
  const cells = new Map();
  const cellAt = (x, z) => {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL);
    let cell = cells.get(`${i} ${j}`);
    if (!cell) cells.set(`${i} ${j}`, (cell = { i, j, seed: (i + 100) * 1000 + j, houses: [], trees: [], grass: [], cars: [], blobs: [], group: null }));
    return cell;
  };
  for (const house of town.houses) cellAt(house.x, house.z).houses.push(house);
  for (const tree of trees) cellAt(tree.x, tree.z).trees.push(tree);
  for (const tuft of placeGrass(area, town, lite)) cellAt(tuft.x, tuft.z).grass.push(tuft);
  for (const car of town.parking) cellAt(car.x, car.z).cars.push(car);

  // Trees seen from afar, grouped by patch of ground. Each square remembers which are its
  // own, to hide them while it shows the leafy ones.
  const shapes = blobShapes(lite);
  const leafless = new THREE.MeshLambertMaterial({ vertexColors: true });
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const groups = new Map();
  for (const cell of cells.values())
    for (const tree of cell.trees) {
      const key = `${Math.floor(cell.i / BLOCK)} ${Math.floor(cell.j / BLOCK)} ${tree.cypress ? 'cypress' : 'round'}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push([cell, tree]);
    }
  for (const list of groups.values()) {
    const mesh = new THREE.InstancedMesh(shapes[list[0][1].cypress ? 'cypress' : 'round'], leafless, list.length);
    list.forEach(([cell, t], k) => {
      matrix.compose(new THREE.Vector3(t.x, t.y, t.z), turn.setFromAxisAngle(up, t.turn), new THREE.Vector3(t.k, t.k, t.k));
      mesh.setMatrixAt(k, matrix);
      cell.blobs.push({ mesh, k, matrix: matrix.clone() });
    });
    mesh.castShadow = !lite;
    mesh.computeBoundingSphere();
    scene.add(mesh);
  }
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  const blobs = (cell, shown) => {
    for (const { mesh, k, matrix: own } of cell.blobs) {
      mesh.setMatrixAt(k, shown ? own : hidden);
      mesh.instanceMatrix.needsUpdate = true;
    }
  };

  // Builds one square's detail, giving way now and then so that no frame is held up.
  function* fill(cell) {
    const detail = builder(0);
    const patch = foliage.patch(detail, cell.seed);
    for (const house of cell.houses) { town.detail(detail, house); yield; }
    for (const car of cell.cars) { town.parked(detail, car); yield; }
    for (const tree of cell.trees) { plant(patch, tree); yield; }
    for (const tuft of cell.grass) patch.grass(tuft.x, tuft.y, tuft.z, tuft.scale, tuft.tint);
    yield;
    return new THREE.Group().add(...meshes(detail), ...patch.objects());
  }

  const reach = lite ? 50 : 80; // how near a square must be to be filled in
  const filled = new Set();
  let job = null;
  const distance = (cell, x, z) =>
    Math.hypot(Math.max(cell.i * CELL - x, 0, x - (cell.i + 1) * CELL), Math.max(cell.j * CELL - z, 0, z - (cell.j + 1) * CELL));
  // Fills in the squares near (x, z) for up to `time` milliseconds. Says if anything changed.
  function surround(x, z, time) {
    let changed = false;
    for (const cell of filled) {
      if (distance(cell, x, z) < reach + 40) continue;
      scene.remove(cell.group);
      cell.group.traverse((o) => {
        if (o.isInstancedMesh) o.dispose();
        else o.geometry?.dispose();
      });
      cell.group = null;
      blobs(cell, true);
      filled.delete(cell);
      changed = true;
    }
    const until = performance.now() + time;
    do {
      if (!job) {
        let next = null, nearest = reach;
        for (const cell of cells.values()) {
          const d = distance(cell, x, z);
          if (!cell.group && d < nearest) [next, nearest] = [cell, d];
        }
        if (!next) break;
        job = { cell: next, steps: fill(next) };
      }
      const { value, done } = job.steps.next();
      if (!done) continue;
      job.cell.group = value;
      scene.add(value);
      blobs(job.cell, false);
      filled.add(job.cell);
      job = null;
      changed = true;
    } while (performance.now() < until);
    return changed;
  }

  let drawn = null; // where the shadows were last drawn from, on phones
  return {
    parking: town.parking, // where the parked cars stand
    surround,
    animate: (dt) => { foliage.time.value += dt; }, // the wind in the leaves, grass and flags
    // Keeps the sun's shadows around the rider, mostly ahead, and fills in what comes near.
    // Phones draw the shadows again only every few metres, so this says when that is.
    follow(x, y, z, yaw) {
      const changed = surround(x, z, lite ? 4 : 3);
      if (lite && !changed && drawn && Math.hypot(x - drawn.x, z - drawn.z) < 6 && Math.cos(yaw - drawn.yaw) > 0.7) return false;
      drawn = { x, z, yaw };
      aim.set(x - Math.sin(yaw) * 30, y, z - Math.cos(yaw) * 30);
      sun.target.position.copy(across).multiplyScalar(snap(aim.dot(across), wide / across2))
        .addScaledVector(upward, snap(aim.dot(upward), tall / up2)).addScaledVector(towards, aim.dot(towards));
      sun.position.copy(sun.target.position).add(SUN);
      return true;
    },
  };
}

// Handlebars, hands and the front wheel. The group turns with the steering.
export function buildHandlebars() {
  const bars = new THREE.Group();
  const mat = (color) => new THREE.MeshLambertMaterial({ color });
  const finishes = {
    matte: new THREE.MeshLambertMaterial({ vertexColors: true }),
    chrome: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.22, metalness: 0.9 }),
    paint: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.25, metalness: 0.3 }),
  };
  const add = (geometry, color, [x, y, z], [rx, ry, rz] = [0, 0, 0], finish = 'matte') => {
    const m = new THREE.Mesh(geometry, mat(color));
    m.userData.finish = finish;
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    bars.add(m);
    return m;
  };
  // A rounded rod from one point to another, thicker at the far end.
  const rod = (from, to, thin, thick, color) => {
    const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
    const m = add(new THREE.CylinderGeometry(thick, thin, a.distanceTo(b), 10), color, a.clone().add(b).multiplyScalar(0.5).toArray());
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
  };
  const side = [0, 0, Math.PI / 2];
  add(new THREE.CylinderGeometry(0.014, 0.014, 0.56, 10), 0xc9cdd2, [0, 0, 0], side, 'chrome'); // bar
  for (const x of [-1, 1]) {
    add(new THREE.CylinderGeometry(0.022, 0.022, 0.11, 10), 0x1b1b1b, [x * 0.25, 0, 0], side); // grip
    add(new THREE.CapsuleGeometry(0.031, 0.038, 4, 10), 0xbd8a66, [x * 0.252, 0.012, 0.004], side); // hand
    rod([x * 0.222, 0.012, -0.004], [x * 0.2, -0.012, -0.028], 0.013, 0.012, 0xbd8a66); // thumb
    for (let i = 0; i < 4; i++) { // fingers curled over the grip
      const fx = x * (0.236 + i * 0.0145);
      rod([fx, 0.032, -0.008], [fx, 0.004, -0.034], 0.0072, 0.0072, 0xbd8a66);
      rod([fx, 0.004, -0.034], [fx, -0.022, -0.022], 0.0068, 0.0068, 0xbd8a66);
    }
    rod([x * 0.256, 0.008, 0.02], [x * 0.285, -0.075, 0.1], 0.027, 0.032, 0xbd8a66); // wrist
    rod([x * 0.282, -0.066, 0.092], [x * 0.345, -0.27, 0.27], 0.038, 0.052, 0x2f4a68); // sleeve
    rod([x * 0.19, 0, -0.016], [x * 0.285, -0.02, -0.055], 0.006, 0.006, 0x2b2d31); // brake lever
  }
  add(new THREE.SphereGeometry(0.02, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0xb9bfc7, [-0.14, 0.012, 0], undefined, 'chrome'); // bell
  add(new THREE.CylinderGeometry(0.02, 0.02, 0.55, 10), 0xb03a2e, [0, -0.27, -0.14], [0.47, 0, 0], 'paint'); // stem and fork
  add(new THREE.TorusGeometry(0.32, 0.028, 8, 40), 0x151515, [0, -0.64, -0.36], [0, Math.PI / 2, 0]); // wheel

  // One mesh for each finish keeps the drawing cheap.
  const merged = createBuilder();
  for (const m of bars.children) {
    m.updateMatrix();
    merged.add(m.userData.finish, m.geometry.clone().applyMatrix4(m.matrix), m.material.color);
  }
  return new THREE.Group().add(...merged.keys().map((key) => {
    const mesh = new THREE.Mesh(merged.geometry(key), finishes[key]);
    mesh.receiveShadow = true; // in shade when the rider is
    return mesh;
  }));
}
