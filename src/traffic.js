// The cars on the main roads and the people on their pavements: where they are and how they
// move. Cars drive on the right; `direction` is +1 along a route, -1 back along it.
import { createStreet } from './street.js';
import { PAVEMENT } from './area.js';

export const RUN_OFF = 80; // past the edge of the map, cars drive this much further

// A route's line with its heights, its width and where its ends are.
export function createRoute({ points, oneway }, area) {
  const marks = [0];
  for (let i = 1; i < points.length; i++)
    marks.push(marks[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const total = marks.at(-1);
  const count = Math.max(1, Math.round(total / 2));
  const step = total / count;
  const line = [];
  for (let k = 0, i = 1; k <= count; k++) {
    const s = Math.min(total, k * step);
    while (i < points.length - 1 && marks[i] < s) i++;
    const t = (s - marks[i - 1]) / (marks[i] - marks[i - 1] || 1);
    const x = points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t;
    const z = points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t;
    line.push([x, area.groundAt(x, z), z]);
  }
  const street = createStreet(line, step);
  const coarse = line.filter((_, i) => i % 4 === 0 || i === line.length - 1).map((p) => ({ x: p[0], z: p[2] }));
  line.forEach((p, i) => { if (i % 4 === 0) coarse[i / 4].s = i * step; });
  coarse.at(-1).s = total;
  const half = Math.min(...coarse.map((p) => area.net.nearest(p.x, p.z).segment.half));
  const off = ([x, z]) => x < area.limit.x0 || x > area.limit.x1 || z < area.limit.z0 || z > area.limit.z1;
  return {
    street, coarse, oneway, half, length: total,
    lane: oneway ? 0 : Math.min(2.2, half / 2),
    runIn: off(points[0]) ? RUN_OFF : 0,
    runOut: off(points.at(-1)) ? RUN_OFF : 0,
  };
}

// Where (x, z) is on a route, or null if it is nowhere near.
export function project(route, x, z) {
  let best = null, size = 20 * 20;
  for (const p of route.coarse) {
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < size) [best, size] = [p, d];
  }
  if (!best) return null;
  const at = route.street.locate(x, z, best.s);
  return at.dist < 12 ? at : null;
}

function put(car) {
  const p = car.route.street.at(car.s, car.offset);
  car.x = p.x;
  car.z = p.z;
  car.fx = p.tx * car.direction;
  car.fz = p.tz * car.direction;
  return car;
}

export function createCars(routes, every = 170) {
  return routes.flatMap((route) => (route.oneway ? [1] : [1, -1]).flatMap((direction) => {
    const count = Math.max(1, Math.round(route.length / every));
    const span = route.length + route.runIn + route.runOut;
    return Array.from({ length: count }, (_, i) => {
      const s = -route.runIn + ((i + (direction > 0 ? 0.3 : 0.8)) * span) / count;
      const cruise = 6 + ((i * 7 + (direction > 0 ? 0 : 3)) % 5) * 0.5;
      return put({ route, direction, s, offset: direction * route.lane, speed: cruise, cruise, waiting: false, hidden: false, idle: 0 });
    });
  }));
}

const apart = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// Moves the cars. Each one slows for the car ahead, and for a bike in its way.
export function stepCars(cars, bike, dt) {
  const seen = new Map(); // where the bike is on each route
  const same = (a, b) => a !== b && a.route === b.route && a.direction === b.direction && !b.hidden;
  for (const car of cars) {
    const { route, direction } = car;
    let at = seen.get(route);
    if (at === undefined) seen.set(route, (at = project(route, bike.x, bike.z)));
    let room = Infinity;
    for (const other of cars) {
      const ahead = (other.s - car.s) * direction;
      if (ahead > 0 && same(car, other)) room = Math.min(room, ahead - 7);
    }
    let blocked = false;
    if (at && Math.abs(at.offset - car.offset) < 1.3) {
      const toBike = (at.s - car.s) * direction;
      blocked = toBike > 0 && toBike - 4.5 < room;
      if (blocked) room = toBike - 4.5;
    }
    car.waiting = blocked && car.speed < 1;

    const target = Math.min(car.cruise, Math.sqrt(10 * Math.max(0, room)));
    car.speed = target < car.speed ? Math.max(target, car.speed - 9 * dt) : Math.min(target, car.speed + 2.5 * dt);
    car.s += direction * car.speed * dt;

    // At the far end a car comes round to the start again, when nobody would see it happen.
    const end = direction > 0 ? route.length + route.runOut : -route.runIn;
    const entry = direction > 0 ? -route.runIn : route.length + route.runOut;
    if ((car.s - end) * direction >= 0) {
      car.s = end;
      car.speed = 0;
      car.idle += dt;
      put(car);
      if (!car.hidden && apart(car, bike) < 60 && car.idle < 8) continue; // waits at the junction
      car.hidden = true;
      const door = route.street.at(entry, car.offset);
      const busy = cars.some((o) => same(car, o) && Math.abs(o.s - entry) < 8);
      if (!busy && apart(door, bike) > 60) Object.assign(car, { s: entry, hidden: false, idle: 0 });
    }
    put(car);
  }
}

export const hitsCar = (cars, bike) => cars.some((car) => {
  const dx = bike.x - car.x, dz = bike.z - car.z;
  return !car.hidden && Math.abs(dx * car.fx + dz * car.fz) < 2.6 && Math.abs(dx * car.fz - dz * car.fx) < 1.15;
});

// ---- people, on the pavements of the same roads ----
function putWalker(walker) {
  const p = walker.route.street.at(walker.s, walker.offset);
  walker.x = p.x;
  walker.z = p.z;
  walker.fx = p.tx * walker.direction;
  walker.fz = p.tz * walker.direction;
  return walker;
}

// Sends a walker somewhere out of the way but not far from (x, z).
function sendNear(walker, routes, x, z, random, from = 45) {
  for (let n = 0; n < 40; n++) {
    const route = routes[Math.floor(random() * routes.length)];
    const s = random() * route.length;
    const p = route.street.at(s);
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < from || d > 150) continue;
    walker.route = route;
    walker.s = s;
    walker.offset = (random() < 0.5 ? -1 : 1) * (route.half + 0.7 + random() * (PAVEMENT - 1.4));
    putWalker(walker);
    return;
  }
}

export function createWalkers(routes, count, { x, z }, random = Math.random) {
  return Array.from({ length: count }, (_, i) => {
    const walker = {
      route: routes[i % routes.length],
      s: (i / count) * routes[i % routes.length].length,
      offset: (i % 2 ? 1 : -1) * (routes[i % routes.length].half + 1),
      direction: i % 4 < 2 ? 1 : -1,
      speed: 0.8 + (i % 5) * 0.12,
      step: i * 1.7,
    };
    sendNear(walker, routes, x, z, random, 6); // the first ones may start close by
    return putWalker(walker);
  });
}

export function stepWalkers(walkers, routes, bike, dt, random = Math.random) {
  for (const walker of walkers) {
    walker.s += walker.direction * walker.speed * dt;
    if (walker.s < 0 || walker.s > walker.route.length) walker.direction = walker.s < 0 ? 1 : -1;
    walker.step += walker.speed * dt * 4.8;
    putWalker(walker);
    if (apart(walker, bike) > 170) sendNear(walker, routes, bike.x, bike.z, random, 80);
  }
}
