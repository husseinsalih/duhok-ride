import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRoute, createCars, stepCars, hitsCar, createWalkers, stepWalkers, project } from './traffic.js';
import { loadArea } from './area.js';
import { newBike, stepBike } from './bike.js';

const area = loadArea(JSON.parse(readFileSync(new URL('./area.json', import.meta.url))));
const routes = area.routes.map((r) => createRoute(r, area));
const nawroz = routes[0]; // the longest stretch of Nawroz Road comes first
const faraway = { x: 1e6, z: 1e6 };

const noOverlap = (cars) => {
  for (const a of cars) for (const b of cars)
    if (a !== b && a.route === b.route && a.direction === b.direction && !a.hidden && !b.hidden)
      assert.ok(Math.abs(a.s - b.s) > 4.2, `cars overlap at ${a.x}, ${a.z}`);
};

test('cars keep apart for several minutes', () => {
  const cars = createCars(routes);
  assert.ok(cars.length > 20);
  for (let i = 0; i < 300 * 30; i++) { stepCars(cars, faraway, 1 / 30); noOverlap(cars); }
});

test('cars stop behind a bike in their lane without touching it', () => {
  const cars = createCars(routes);
  const p = nawroz.street.at(nawroz.length / 2, nawroz.lane);
  const bike = { x: p.x, z: p.z };
  cars.forEach((car) => { if (Math.hypot(car.x - p.x, car.z - p.z) < 20) car.s -= car.direction * 40; });
  let waited = false;
  for (let i = 0; i < 180 * 60; i++) {
    stepCars(cars, bike, 1 / 60);
    assert.ok(!hitsCar(cars, bike), 'a car drove into the bike');
    waited ||= cars.some((car) => car.waiting);
  }
  assert.ok(waited);
});

test('a bike at the kerb is never hit, and can ride Nawroz Road in traffic', () => {
  const kerb = nawroz.half - 0.6;
  for (const direction of [1, -1]) {
    const cars = createCars(routes);
    let s = direction > 0 ? 40 : nawroz.length - 40;
    const goal = direction > 0 ? nawroz.length - 40 : 40;
    const from = nawroz.street.at(s, direction * kerb);
    let bike = newBike(from.x, from.z, Math.atan2(-from.tx * direction, -from.tz * direction));
    for (let i = 0; i < 60 * 400 && (goal - s) * direction > 2; i++) {
      const aim = nawroz.street.at(s + direction * 6, direction * kerb);
      const want = Math.atan2(-(aim.x - bike.x), -(aim.z - bike.z));
      const error = Math.atan2(Math.sin(want - bike.heading), Math.cos(want - bike.heading));
      bike = stepBike(bike, { pedal: true, steer: Math.max(-1, Math.min(1, error * 4)) }, 1 / 60, area);
      s = nawroz.street.locate(bike.x, bike.z, s).s;
      stepCars(cars, bike, 1 / 60);
      assert.ok(!hitsCar(cars.filter((c) => c.route === nawroz), bike), `hit at ${s}`);
    }
    assert.ok((goal - s) * direction <= 2, `stopped at ${s}`);
  }
});

test('driving into a car counts as a hit', () => {
  const cars = createCars(routes);
  const car = cars[0];
  assert.ok(hitsCar(cars, { x: car.x + car.fx * 2, z: car.z + car.fz * 2 }));
  assert.ok(!hitsCar(cars, { x: car.x + car.fx * 4, z: car.z + car.fz * 4 }));
});

test('walkers stay on the pavements of the main roads, near the rider', () => {
  let seed = 5;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const [x, z] = area.start;
  const walkers = createWalkers(routes, 30, { x, z }, random);
  for (let i = 0; i < 120 * 30; i++) stepWalkers(walkers, routes, { x, z }, 1 / 30, random);
  for (const w of walkers) {
    const at = project(w.route, w.x, w.z);
    assert.ok(Math.abs(at.offset) > w.route.half, `walker on the road at ${w.x}, ${w.z}`);
    assert.ok(Math.hypot(w.x - x, w.z - z) < 172, 'walker far away');
  }
});
