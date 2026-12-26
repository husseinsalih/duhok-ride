// The map data must hold together: every street reachable and rideable, and nothing built in it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadArea, createParked, toSegment, MAIN } from './area.js';
import { newBike, stepBike } from './bike.js';
import { createTown } from './town.js';

const area = loadArea(JSON.parse(readFileSync(new URL('./area.json', import.meta.url))));
const { net, limit } = area;
const town = createTown(area);
area.parked = createParked(town.parking, net);
const inLimit = (p, by = 0) => p.x > limit.x0 + by && p.x < limit.x1 - by && p.z > limit.z0 + by && p.z < limit.z1 - by;
const beside = (n) => n.segments.map((s) => (s.a === n ? s.b : s.a));

test('every street can be reached from where the ride starts', () => {
  const [x, z] = area.start;
  const seen = new Set([net.nearest(x, z).segment.a]);
  for (const n of seen) for (const next of beside(n)) seen.add(next);
  assert.equal(seen.size, net.nodes.size);
});

test('no street climbs more steeply than a bike can', () => {
  let worst = 0;
  for (const s of net.segments)
    for (let d = 0; d + 2 <= s.size; d += 2) {
      const at = (k) => area.groundAt(s.ax + s.tx * k, s.az + s.tz * k);
      worst = Math.max(worst, Math.abs(at(d + 2) - at(d)) / 2);
    }
  assert.ok(worst < 0.15, `steepest ${(worst * 100).toFixed(1)}%`);
});

// A rider that follows a path through the streets, slowing for the turns.
function ride(path) {
  const towards = (a, b) => Math.atan2(-(b.x - a.x), -(b.z - a.z));
  let bike = newBike(path[0].x, path[0].z, towards(path[0], path[1]));
  let height = area.groundAt(bike.x, bike.z);
  let k = 1, best = Infinity, idle = 0;
  while (k < path.length) {
    const from = path[k - 1], to = path[k];
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    const hit = toSegment(from.x, from.z, to.x, to.z, bike.x, bike.z);
    const left = (1 - hit.t) * length;
    if (left < 1.2) { k++; best = Infinity; idle = 0; continue; }
    // Aim a few metres ahead along the path.
    let aim = { x: hit.x + ((to.x - from.x) / length) * 3, z: hit.z + ((to.z - from.z) / length) * 3 };
    if (left < 3) {
      const next = path[k + 1];
      if (next) {
        const size = Math.hypot(next.x - to.x, next.z - to.z);
        const over = Math.min(size, 3 - left);
        aim = { x: to.x + ((next.x - to.x) / size) * over, z: to.z + ((next.z - to.z) / size) * over };
      } else aim = to;
    }
    const error = Math.atan2(Math.sin(towards(bike, aim) - bike.heading), Math.cos(towards(bike, aim) - bike.heading));
    const next = path[k + 1];
    const bend = next ? Math.abs(Math.atan2(Math.sin(towards(to, next) - towards(from, to)), Math.cos(towards(to, next) - towards(from, to)))) : 0;
    const wanted = Math.abs(error) > 0.8 ? 1.5 : Math.abs(error) > 0.35 || (bend > 0.5 && left < 8) ? 2.5 : 5;
    bike = stepBike(bike, { pedal: bike.speed < wanted, brake: bike.speed > wanted + 0.7, steer: Math.max(-1, Math.min(1, error * 3)) }, 1 / 60, area);
    const y = area.groundAt(bike.x, bike.z);
    assert.ok(Math.abs(y - height) < 0.1, `height jumps at ${bike.x.toFixed(1)}, ${bike.z.toFixed(1)}`);
    height = y;
    if (left < best - 0.5) { best = left; idle = 0; }
    assert.ok(++idle < 60 * 15, `stuck at ${bike.x.toFixed(1)}, ${bike.z.toFixed(1)}, ${left.toFixed(1)} m before ${to.x}, ${to.z}`);
  }
}

test('a rider gets along random ways through the streets without stalling or jumping', () => {
  let seed = 3;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const starts = [...net.nodes.values()].filter((n) => inLimit(n, 3));
  let ridden = 0;
  for (let n = 0; n < 300; n++) {
    const path = [starts[Math.floor(random() * starts.length)]];
    while (path.length < 25) {
      const here = path.at(-1);
      let ways = beside(here).filter((w) => inLimit(w, 3));
      if (ways.length > 1) ways = ways.filter((w) => w !== path.at(-2));
      if (!ways.length) break;
      path.push(ways[Math.floor(random() * ways.length)]);
    }
    if (path.length < 2) continue;
    ride(path);
    ridden += path.reduce((sum, p, i) => sum + (i ? Math.hypot(p.x - path[i - 1].x, p.z - path[i - 1].z) : 0), 0);
  }
  assert.ok(ridden > 60000, `only ${ridden.toFixed(0)} m ridden`);
});

test('no building stands in a street, or on a main road\'s pavement', () => {
  for (const ring of area.buildings)
    ring.forEach(([ax, az], i) => {
      const [bx, bz] = ring[(i + 1) % ring.length];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az)));
      for (let k = 0; k < n; k++) {
        const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n;
        for (const s of net.at(x, z)) {
          const { d } = toSegment(s.ax, s.az, s.bx, s.bz, x, z);
          assert.ok(d > s.half + (s.road.rank >= MAIN ? 2.2 : 0), `wall at ${x.toFixed(1)}, ${z.toFixed(1)}: ${d.toFixed(2)} of ${s.half}`);
        }
      }
    });
});

test('there is room to ride past every parked car', () => {
  for (const car of town.parking) {
    const street = net.nearest(car.x, car.z);
    const { half, tx, tz } = street.segment;
    let room = 0, best = 0;
    for (let out = -(half - 0.4); out <= half - 0.4; out += 0.1) {
      room = area.parked(street.x - tz * out, street.z + tx * out) ? 0 : room + 0.1;
      best = Math.max(best, room);
    }
    assert.ok(best > 1, `${best.toFixed(1)} m beside the car at ${car.x.toFixed(0)}, ${car.z.toFixed(0)}`);
  }
});

test('every outline is wound so its walls face outwards', () => {
  for (const ring of area.buildings) {
    const size = ring.reduce((sum, [ax, az], i) => {
      const [bx, bz] = ring[(i + 1) % ring.length];
      return sum + ax * bz - bx * az;
    }, 0);
    assert.ok(ring.length >= 3 && size < 0, `ring at ${ring[0]}`);
  }
});
