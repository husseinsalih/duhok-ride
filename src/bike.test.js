import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newBike, stepBike, EDGE } from './bike.js';
import { createStreet } from './street.js';
import { BIKE } from './config.js';

// A straight, flat street heading towards -z, and a 6% hill going the same way.
const line = (grade) => createStreet(Array.from({ length: 251 }, (_, i) => [0, i * 2 * grade, -i * 2]), 2);
const flat = line(0);
const hill = line(0.06);

const ride = (bike, input, seconds, street = flat) => {
  for (let i = 0; i < seconds * 60; i++) bike = stepBike(bike, { steer: 0, ...input }, 1 / 60, street);
  return bike;
};

test('pedal, coast and brake', () => {
  const fast = ride(newBike(flat), { pedal: true }, 10);
  assert.ok(fast.speed > BIKE.topSpeed - 0.1 && fast.speed <= BIKE.topSpeed);
  assert.ok(ride(fast, {}, 2).speed < fast.speed);
  assert.equal(ride(fast, { brake: true }, 5).speed, 0);
});

test('hills slow the climb, speed up the descent, and a stopped bike stays put', () => {
  const up = ride(newBike(hill, 100), { pedal: true }, 10, hill);
  assert.ok(up.speed > 3 && up.s > 130);
  const down = { ...newBike(hill, 400), speed: 3, heading: Math.PI };
  assert.ok(ride(down, {}, 3, hill).speed > 3);
  assert.equal(ride(newBike(hill, 100), {}, 5, hill).s, 100);
});

test('steering turns only when moving, left is -x', () => {
  const start = newBike(flat);
  assert.equal(ride(start, { steer: 1 }, 2).heading, start.heading);
  assert.ok(ride(start, { pedal: true, steer: 1 }, 1).x < start.x);
});

test('stays inside the road and can turn back from the far end', () => {
  const end = ride(newBike(flat), { pedal: true }, 100);
  assert.equal(end.s, flat.length - 1);
  const back = ride(end, { pedal: true, steer: 1 }, 8);
  assert.ok(Math.abs(back.x) <= EDGE && back.s <= flat.length - 1);
  assert.ok(Math.abs(back.heading) > Math.PI / 2);
});

test('a short tap at top speed only nudges the heading', () => {
  const fast = ride(newBike(flat), { pedal: true }, 4);
  const tapped = ride(ride(fast, { pedal: true, steer: 1 }, 0.3), { pedal: true }, 1);
  assert.ok(Math.abs(tapped.heading) < 0.2, `turned ${tapped.heading}`);
});

test('the real street can be ridden from end to end, both ways', () => {
  const data = JSON.parse(readFileSync(new URL('./street-data.json', import.meta.url)));
  const street = createStreet(data.points, data.step);
  for (const direction of [1, -1]) {
    let bike = newBike(street, direction > 0 ? 8 : street.length - 8, direction * 1.8);
    if (direction < 0) bike.heading += Math.PI;
    let height = street.at(bike.s).y;
    for (let i = 0; i < 60 * 200 && Math.abs(bike.s - (direction > 0 ? street.length - 1 : 1)) > 2; i++) {
      // Aim at a point a few metres ahead, in the right-hand lane.
      const aim = street.at(bike.s + direction * 6, direction * 1.8);
      const want = Math.atan2(-(aim.x - bike.x), -(aim.z - bike.z));
      const error = Math.atan2(Math.sin(want - bike.heading), Math.cos(want - bike.heading));
      bike = stepBike(bike, { pedal: true, steer: Math.max(-1, Math.min(1, error * 4)) }, 1 / 60, street);
      assert.ok(Math.abs(bike.offset) < EDGE, `hit the kerb at ${bike.s}`);
      const y = street.at(bike.s).y;
      assert.ok(Math.abs(y - height) < 0.1, `height jumps at ${bike.s}`);
      height = y;
    }
    assert.ok(Math.abs(bike.s - (direction > 0 ? street.length - 1 : 1)) <= 2, `stopped at ${bike.s}`);
  }
});
