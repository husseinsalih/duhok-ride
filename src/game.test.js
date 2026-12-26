import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newRound, stepRound, nextCustomer, score, TIME_LIMIT } from './game.js';
import { newBike, stepBike } from './bike.js';
import { createStreet } from './street.js';
import { createCars, stepCars, hitsCar, KERB_SIDE } from './traffic.js';

const data = JSON.parse(readFileSync(new URL('./street-data.json', import.meta.url)));
const street = createStreet(data.points, data.step);
const riding = () => ({ ...newRound(data.junctions), phase: 'riding' });

test('a delivery needs a stop, on the right side, without a crash', () => {
  const round = riding();
  const c = nextCustomer(round);
  const at = { s: c.s, offset: c.side * 3.1, speed: 0 };
  assert.equal(stepRound(round, at, 0.1, false).done, 1);
  assert.equal(stepRound(round, { ...at, speed: 5 }, 0.1, false).done, 0);
  assert.equal(stepRound(round, { ...at, offset: -c.side * 3.1 }, 0.1, false).done, 0);
  assert.equal(stepRound(round, at, 0.1, true).done, 0);
  assert.equal(stepRound(newRound(data.junctions), at, 0.1, false).done, 0);
});

test('waiting too long loses, and a new round starts fresh', () => {
  const lost = stepRound({ ...riding(), crashes: 3 }, { s: 8, offset: 3.1, speed: 0 }, TIME_LIMIT + 1, false);
  assert.equal(lost.phase, 'lost');
  assert.equal(score(lost), 0);
  const fresh = newRound(data.junctions);
  assert.deepEqual([fresh.time, fresh.done, fresh.crashes], [TIME_LIMIT, 0, 0]);
});

test('a steady rider can win on the real street in traffic, with time to spare', () => {
  const cars = createCars(street.length);
  let bike = newBike(street);
  let round = riding();
  for (let i = 0; i < 60 * TIME_LIMIT && round.phase === 'riding'; i++) {
    const c = nextCustomer(round);
    const aim = street.at(bike.s + 6, c.side * KERB_SIDE);
    const want = Math.atan2(-(aim.x - bike.x), -(aim.z - bike.z));
    const error = Math.atan2(Math.sin(want - bike.heading), Math.cos(want - bike.heading));
    const near = c.s - bike.s < (bike.speed * bike.speed) / 8 + 1;
    const input = { pedal: !near || bike.speed < 0.8, brake: near && bike.speed > 1.2, steer: Math.max(-1, Math.min(1, error * 4)) };
    bike = stepBike(bike, input, 1 / 60, street);
    stepCars(cars, bike, 1 / 60, street.length);
    assert.ok(!hitsCar(cars, bike), `hit at ${bike.s}`);
    round = stepRound(round, bike, 1 / 60, false);
  }
  assert.equal(round.phase, 'won', `${round.done} delivered`);
  console.log('autopilot time', Math.round(TIME_LIMIT - round.time), 's');
});
