// Low-poly cars and people, built in code. No badges, names or plate numbers.
import * as THREE from 'three';
import { createBuilder } from './builder.js';

export const PAINT = ['#f1f1ed', '#c3c7cc', '#f1f1ed', '#3a3d43', '#f1f1ed', '#2f5f8f', '#a93a32', '#c3c7cc'];

const merge = (parts) => {
  const build = createBuilder();
  for (const [geometry, color] of parts) build.add('part', geometry, color);
  return build.geometry('part');
};
const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

// A side view as [along, up] points (the front is at -z), pushed out to `width`.
function profile(points, width, round = 0.04) {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const options = { depth: width - 2 * round, bevelThickness: round, bevelSize: round, bevelOffset: -round, bevelSegments: 1 };
  return new THREE.ExtrudeGeometry(shape, options).rotateY(-Math.PI / 2).translate(width / 2 - round, 0, 0);
}

// Wheels, lamps, bumpers and plates, the same on every car.
function fittings() {
  const parts = [];
  for (const x of [-0.75, 0.75])
    for (const z of [-1.36, 1.36]) {
      const wheel = (r, w) => new THREE.CylinderGeometry(r, r, w, 14).rotateZ(Math.PI / 2).translate(x, 0.34, z);
      parts.push([wheel(0.34, 0.24), '#151515'], [wheel(0.19, 0.255), '#a9adb3']);
    }
  for (const x of [-0.56, 0.56]) parts.push([box(0.34, 0.11, 0.04, x, 0.68, -2.11), '#f5f3da'], [box(0.3, 0.13, 0.04, x, 0.78, 2.11), '#b3261e']);
  for (const z of [-2.09, 2.09]) parts.push([box(1.74, 0.15, 0.1, 0, 0.42, z), '#2a2b2e']);
  parts.push([box(0.5, 0.11, 0.02, 0, 0.55, -2.13), '#e3c22c'], [box(0.5, 0.11, 0.02, 0, 0.62, 2.13), '#e3c22c']);
  return parts;
}

// Sedan and SUV. Both keep the 1.7 x 4.2 m footprint that crashes are worked out from.
export function carModels() {
  const shapes = [
    {
      body: [[-2.1, 0.36], [-2.1, 0.7], [-1.92, 0.84], [-0.92, 0.97], [1.42, 1.02], [2.06, 0.98], [2.1, 0.74], [2.1, 0.36]],
      glass: [[-0.98, 0.94], [-0.36, 1.41], [0.84, 1.41], [1.46, 1]],
      roof: [[-0.42, 1.39], [-0.28, 1.49], [0.76, 1.49], [0.92, 1.39]],
      pillars: [0.2], height: [1.2, 0.46],
    },
    {
      body: [[-2.1, 0.38], [-2.1, 0.8], [-1.9, 0.97], [-0.86, 1.08], [2.06, 1.12], [2.1, 0.38]],
      glass: [[-0.92, 1.05], [-0.4, 1.63], [1.78, 1.63], [2.04, 1.1]],
      roof: [[-0.45, 1.61], [-0.3, 1.73], [1.72, 1.73], [1.86, 1.61]],
      pillars: [0.15, 1.15], height: [1.36, 0.56],
    },
  ];
  return shapes.map(({ body, glass, roof, pillars, height: [y, h] }) => ({
    paint: merge([
      [profile(body, 1.72), '#ffffff'],
      [profile(roof, 1.6), '#ffffff'],
      ...pillars.map((z) => [box(1.58, h, 0.12, 0, y, z), '#ffffff']),
      ...[-0.91, 0.91].map((x) => [box(0.16, 0.12, 0.1, x, y - h / 2 + 0.08, -0.78), '#ffffff']), // mirrors
    ]),
    glass: merge([[profile(glass, 1.54, 0.02), '#3b4d5e']]),
    details: merge(fittings()),
  }));
}

// A person facing -z. Limbs hang from their joint so they can swing.
export function personModel() {
  const skin = '#c5946f';
  const trousers = '#34353c';
  return {
    shirt: merge([
      [new THREE.CylinderGeometry(0.2, 0.16, 0.56, 10).scale(1, 1, 0.66).translate(0, 1.14, 0), '#ffffff'],
      [new THREE.SphereGeometry(0.2, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.4, 0.66).translate(0, 1.42, 0), '#ffffff'],
    ]),
    body: merge([
      [new THREE.CylinderGeometry(0.16, 0.15, 0.16, 10).scale(1, 1, 0.68).translate(0, 0.84, 0), trousers],
      [new THREE.CylinderGeometry(0.045, 0.05, 0.1, 8).translate(0, 1.51, 0), skin],
      [new THREE.SphereGeometry(0.11, 12, 9).translate(0, 1.63, 0), skin],
      [new THREE.SphereGeometry(0.119, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55).rotateX(0.35).translate(0, 1.645, 0.012), '#241b14'],
    ]),
    leg: merge([
      [new THREE.CylinderGeometry(0.078, 0.055, 0.8, 8).translate(0, -0.4, 0), trousers],
      [box(0.11, 0.08, 0.25, 0, -0.81, -0.04), '#1c1a19'],
    ]),
    arm: merge([[new THREE.CylinderGeometry(0.055, 0.042, 0.56, 8).translate(0, -0.28, 0), '#ffffff']]),
    hand: merge([[new THREE.SphereGeometry(0.045, 8, 6).translate(0, -0.6, 0), skin]]),
  };
}
