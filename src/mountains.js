// The land around the town and the mountains behind it: one sheet of real heights, coloured
// and lit by scripts/bake-mountains.mjs, so all that is left to do here is to stand it up.
// Round the outside of the square stand plain made-up houses, so the town does not stop short.
import * as THREE from 'three';
import shape from './assets/mountains.json';
import coloursUrl from './assets/mountains.jpg';
import { farWindows } from './textures.js';

const SLICES = 8; // separate pieces, so those behind the rider are skipped
const PAINT = ['#e3dccb', '#d6c5a8', '#eee9dd', '#c3ae8c', '#d3a58f', '#cdd0d4'];
const numbers = (text) => new Int16Array(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer);

export function addMountains(scene, { lite = false } = {}) {
  const { centre, rect, outer, bend, across, rows } = shape;
  const heights = numbers(shape.heights); // decimetres
  addHouses(scene, numbers(shape.blocks), centre, lite);
  const corners = [[rect[0], rect[1]], [rect[2], rect[1]], [rect[2], rect[3]], [rect[0], rect[3]]];
  const step = lite ? 2 : 1; // phones take every other sample

  const material = new THREE.MeshBasicMaterial({ visible: false }); // until its colours arrive
  material.map = new THREE.TextureLoader().load(coloursUrl, () => { material.visible = true; });
  material.map.colorSpace = THREE.SRGBColorSpace;
  material.map.anisotropy = 8;

  for (let slice = 0; slice < SLICES; slice++) {
    const position = [], uv = [], index = [];
    const columns = across / SLICES / step, out = rows / step;
    // Row -1 is a skirt tucked under the edge of the town's ground, to hide any crack there.
    for (let j = -1; j <= out; j++)
      for (let i = 0; i <= columns; i++) {
        const column = (slice * across) / SLICES + i * step;
        // The same way out as in the script: from the edge of the town's ground, straight
        // away from the middle, with rows closer together near in.
        const along = ((column % across) / across) * 4, side = Math.floor(along), f = along - side;
        const [a, b] = [corners[side], corners[(side + 1) % 4]];
        const x = a[0] + (b[0] - a[0]) * f, z = a[1] + (b[1] - a[1]) * f;
        const reach = Math.hypot(x - centre[0], z - centre[1]);
        const share = j < 0 ? -4 / (outer - reach) : (Math.exp((bend * j) / out) - 1) / (Math.exp(bend) - 1);
        const k = 1 + share * (outer / reach - 1);
        const y = heights[Math.max(0, j) * step * across + (column % across)] / 10 - (j < 0 ? 5 : 0);
        position.push(centre[0] + (x - centre[0]) * k, y, centre[1] + (z - centre[1]) * k);
        uv.push(column / across, Math.max(0, j) / out);
      }
    for (let j = 0; j <= out; j++)
      for (let i = 0; i < columns; i++) {
        const a = j * (columns + 1) + i, b = a + 1, c = a + columns + 1, d = c + 1;
        index.push(a, b, c, b, d, c);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    scene.add(new THREE.Mesh(g, material));
  }
}

function addHouses(scene, blocks, centre, lite) {
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0); // standing on its base
  const faces = [...box.index.array];
  box.setIndex([...faces.slice(0, 18), ...faces.slice(24)]); // no floor: it cannot be seen
  box.clearGroups();
  for (let v = 8; v < 12; v++) box.attributes.uv.setXY(v, 0.02, 0.98); // the roof has no windows
  const material = new THREE.MeshStandardMaterial({ map: farWindows(), roughness: 0.95 });
  // Grouped by which way they lie from the middle, so that those out of view are skipped.
  const sectors = Array.from({ length: 8 }, () => []);
  for (let k = 0; k < blocks.length; k += lite ? 16 : 8) { // phones take every other house
    const turn = Math.atan2(blocks[k + 1] / 10 - centre[1], blocks[k] / 10 - centre[0]) / (Math.PI * 2);
    sectors[Math.floor((turn + 1) * 8) % 8].push(k);
  }
  const matrix = new THREE.Matrix4(), turned = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const place = new THREE.Vector3(), size = new THREE.Vector3(), colour = new THREE.Color();
  for (const sector of sectors) {
    if (!sector.length) continue;
    const mesh = new THREE.InstancedMesh(box, material, sector.length);
    sector.forEach((k, i) => {
      const [x, z, y, w, h, d, turn, paint] = blocks.subarray(k, k + 8);
      place.set(x / 10, y / 10 - 1.5, z / 10); // sunk a little, to meet sloping ground
      size.set(w / 10, h / 10 + 1.5, d / 10);
      mesh.setMatrixAt(i, matrix.compose(place, turned.setFromAxisAngle(up, turn / 1000), size));
      mesh.setColorAt(i, colour.set(PAINT[paint]));
    });
    mesh.computeBoundingSphere();
    scene.add(mesh);
  }
}
