import test from 'node:test';
import assert from 'node:assert/strict';
import { newBike, stepBike } from './bike.js';
import { BIKE, LIMITS } from './config.js';

const ride = (bike, input, seconds) => {
  for (let i = 0; i < seconds * 60; i++) bike = stepBike(bike, { steer: 0, ...input }, 1 / 60);
  return bike;
};

test('pedal, coast and brake', () => {
  const fast = ride(newBike(), { pedal: true }, 10);
  assert.ok(fast.speed > BIKE.topSpeed - 0.1 && fast.speed <= BIKE.topSpeed);
  assert.ok(ride(fast, {}, 2).speed < fast.speed);
  assert.equal(ride(fast, { brake: true }, 5).speed, 0);
});

test('steering turns only when moving, left is -x', () => {
  assert.equal(ride(newBike(), { steer: 1 }, 2).heading, 0);
  assert.ok(ride(newBike(), { pedal: true, steer: 1 }, 1).x < newBike().x);
});

test('stays inside the road and can turn back from the far end', () => {
  const end = ride(newBike(), { pedal: true }, 100);
  assert.equal(end.z, LIMITS.zMin);
  const back = ride(end, { pedal: true, steer: 1 }, 8);
  assert.ok(Math.abs(back.x) <= LIMITS.x && back.z >= LIMITS.zMin);
  assert.ok(Math.abs(back.heading) > Math.PI / 2);
});

test('a short tap at top speed only nudges the heading', () => {
  const fast = ride(newBike(), { pedal: true }, 4);
  const tapped = ride(ride(fast, { pedal: true, steer: 1 }, 0.3), { pedal: true }, 1);
  assert.ok(Math.abs(tapped.heading) < 0.2, `turned ${tapped.heading}`);
});
