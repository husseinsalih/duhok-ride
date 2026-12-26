import test from 'node:test';
import assert from 'node:assert/strict';
import { newBike, stepBike, MARGIN } from './bike.js';
import { createNet, createKeep, createParked, CAR } from './area.js';
import { BIKE } from './config.js';

// A straight street 8 m wide from z = 0 towards -z, flat or climbing that way.
const net = createNet([{ points: [[0, 0], [0, -500]], half: 4 }]);
const keep = createKeep(net, { x0: -75, z0: -600, x1: 75, z1: 75 });
const world = (grade) => ({ keep, groundAt: (x, z) => -z * grade });
const flat = world(0);
const hill = world(0.06);
const EDGE = 4 - MARGIN;

const ride = (bike, input, seconds, area = flat) => {
  for (let i = 0; i < seconds * 60; i++) bike = stepBike(bike, { steer: 0, ...input }, 1 / 60, area);
  return bike;
};
const start = (z = -8) => newBike(0, z, 0);

test('pedal, coast and brake', () => {
  const fast = ride(start(), { pedal: true }, 10);
  assert.ok(fast.speed > BIKE.topSpeed - 0.1 && fast.speed <= BIKE.topSpeed);
  assert.ok(ride(fast, {}, 2).speed < fast.speed);
  assert.equal(ride(fast, { brake: true }, 5).speed, 0);
});

test('hills slow the climb, speed up the descent, and a stopped bike stays put', () => {
  const up = ride(start(-100), { pedal: true }, 10, hill);
  assert.ok(up.speed > 3 && up.z < -130);
  const down = { ...start(-400), speed: 3, heading: Math.PI };
  assert.ok(ride(down, {}, 3, hill).speed > 3);
  assert.equal(ride(start(-100), {}, 5, hill).z, -100);
});

test('at the end of a street a bike left to coast comes to rest, even downhill', () => {
  const end = ride({ ...start(-20), heading: Math.PI }, { pedal: true }, 8, hill);
  assert.ok(end.end);
  const rest = ride(end, {}, 3, hill);
  assert.equal(rest.speed, 0);
  assert.ok(rest.end);
});

test('a parked car cannot be ridden through, only round', () => {
  const car = { x: 3.25, z: -40, yaw: 0 };
  const street = { ...flat, parked: createParked([car], net) };
  let bike = newBike(3, -8, 0);
  for (let i = 0; i < 60 * 20; i++) {
    bike = stepBike(bike, { pedal: true, steer: 0 }, 1 / 60, street);
    assert.ok(Math.abs(bike.x - car.x) > CAR.wide - 0.05 || Math.abs(bike.z - car.z) > CAR.long - 0.05, `inside it at ${bike.x.toFixed(2)}, ${bike.z.toFixed(2)}`);
  }
  assert.ok(bike.z < car.z - 10, `stopped at ${bike.z.toFixed(1)}`);
});

test('steering turns only when moving, left is -x', () => {
  assert.equal(ride(start(), { steer: 1 }, 2).heading, 0);
  assert.ok(ride(start(), { pedal: true, steer: 1 }, 1).x < 0);
});

test('stops at the end of a street, says so, and can turn back', () => {
  const end = ride(start(), { pedal: true }, 100);
  assert.ok(end.z > -504 && end.z < -499 && end.end);
  assert.ok(ride(end, {}, 3).end, 'still says so while standing there');
  const back = ride(end, { pedal: true, steer: 1 }, 8);
  assert.ok(Math.abs(back.x) <= EDGE && back.z > end.z && !back.end);
});

test('a short tap at top speed only nudges the heading', () => {
  const fast = ride(start(), { pedal: true }, 4);
  const tapped = ride(ride(fast, { pedal: true, steer: 1 }, 0.3), { pedal: true }, 1);
  assert.ok(Math.abs(tapped.heading) < 0.2, `turned ${tapped.heading}`);
});

test('scraping the kerb at an angle, the bike is guided along the street', () => {
  const bike = ride({ ...start(), heading: -0.5 }, { pedal: true }, 8);
  assert.ok(Math.abs(bike.heading) < 0.05 && bike.x <= EDGE + 1e-9, `heading ${bike.heading}`);
});
