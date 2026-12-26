import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCars, stepCars, hitsCar, LANE, KERB_SIDE } from './traffic.js';
import { newBike, stepBike } from './bike.js';
import { createStreet } from './street.js';

const data = JSON.parse(readFileSync(new URL('./street-data.json', import.meta.url)));
const street = createStreet(data.points, data.step);

const noOverlap = (cars) => {
  for (const a of cars) for (const b of cars)
    if (a !== b && a.direction === b.direction) assert.ok(Math.abs(a.s - b.s) > 4.2, `cars overlap at ${a.s}`);
};
const run = (cars, bike, seconds) => {
  for (let i = 0; i < seconds * 60; i++) { stepCars(cars, bike, 1 / 60, street.length); noOverlap(cars); }
};

test('cars keep apart for several minutes', () => {
  run(createCars(street.length), { s: 8, offset: KERB_SIDE }, 300);
});

test('cars stop behind a bike in their lane without touching it', () => {
  const cars = createCars(street.length);
  const bike = { s: 250, offset: LANE };
  cars.forEach((car) => { if (Math.abs(car.s - bike.s) < 20) car.s -= car.direction * 40; });
  for (let i = 0; i < 180 * 60; i++) {
    stepCars(cars, bike, 1 / 60, street.length);
    assert.ok(!hitsCar(cars, bike), 'a car drove into the bike');
  }
  assert.ok(cars.some((car) => car.waiting));
});

test('a bike at the kerb is never hit, and can ride the whole street in traffic', () => {
  for (const direction of [1, -1]) {
    const cars = createCars(street.length);
    let bike = newBike(street, direction > 0 ? 8 : street.length - 8, direction * KERB_SIDE);
    if (direction < 0) bike.heading += Math.PI;
    const goal = direction > 0 ? street.length - 1 : 1;
    for (let i = 0; i < 60 * 200 && Math.abs(bike.s - goal) > 2; i++) {
      const aim = street.at(bike.s + direction * 6, direction * KERB_SIDE);
      const want = Math.atan2(-(aim.x - bike.x), -(aim.z - bike.z));
      const error = Math.atan2(Math.sin(want - bike.heading), Math.cos(want - bike.heading));
      bike = stepBike(bike, { pedal: true, steer: Math.max(-1, Math.min(1, error * 4)) }, 1 / 60, street);
      stepCars(cars, bike, 1 / 60, street.length);
      assert.ok(!hitsCar(cars, bike), `hit at ${bike.s}`);
    }
    assert.ok(Math.abs(bike.s - goal) <= 2);
  }
});

test('driving into a car counts as a hit', () => {
  const cars = createCars(street.length);
  assert.ok(hitsCar(cars, { s: cars[0].s + 2, offset: cars[0].offset }));
});
