// The 1 km square of Duhok the ride takes place in (area.json, made by scripts/prepare-area.py):
// how high the ground is, where the streets run and what is near what. No drawing here.

export const ROAD_LIFT = 0.05; // the asphalt lies this far above the ground
export const PAVEMENT = 2.6;   // width of the pavement beside a main road
export const MAIN = 2;         // roads of this rank and above have kerbs, pavements and shops

const pairs = (flat) => Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2], flat[i * 2 + 1]]);

// Distance from (x, z) to the line between a and b, with the closest point.
export function toSegment(ax, az, bx, bz, x, z) {
  const dx = bx - ax, dz = bz - az;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
  return { d: Math.hypot(x - ax - dx * t, z - az - dz * t), x: ax + dx * t, z: az + dz * t, t };
}

export function inside(points, x, z) {
  let yes = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, az] = points[i], [bx, bz] = points[j];
    if ((az > z) !== (bz > z) && x < ax + ((bx - ax) * (z - az)) / (bz - az)) yes = !yes;
  }
  return yes;
}

// Random numbers that are the same for the same seed, so the town looks the same every visit.
export function seeded(seed) {
  let state = ((seed + 1) * 48271) % 2147483647;
  const next = (lo = 0, hi = 1) => lo + ((state = (state * 16807) % 2147483647) / 2147483647) * (hi - lo);
  next();
  next();
  return next;
}

// Finds things by place: each is filed under every square of `size` metres its box touches.
export function createGrid(size) {
  const cells = new Map();
  const key = (i, j) => (i + 4096) * 8192 + (j + 4096);
  return {
    add(item, x0, z0, x1, z1) {
      for (let i = Math.floor(x0 / size); i <= Math.floor(x1 / size); i++)
        for (let j = Math.floor(z0 / size); j <= Math.floor(z1 / size); j++) {
          const k = key(i, j);
          let list = cells.get(k);
          if (!list) cells.set(k, (list = []));
          list.push(item);
        }
    },
    // What is filed in the square holding (x, z). Add things with enough margin for this.
    at: (x, z) => cells.get(key(Math.floor(x / size), Math.floor(z / size))) ?? [],
    // Everything filed within `reach` of (x, z), each once.
    around(x, z, reach) {
      const found = new Set();
      for (let i = Math.floor((x - reach) / size); i <= Math.floor((x + reach) / size); i++)
        for (let j = Math.floor((z - reach) / size); j <= Math.floor((z + reach) / size); j++)
          for (const item of cells.get(key(i, j)) ?? []) found.add(item);
      return found;
    },
  };
}

// The ground's height anywhere. It reads the same triangles the ground is drawn with, so
// what stands on it neither floats nor sinks.
export function createHeights({ x0, z0, step, nx, nz, cm }) {
  const bytes = Uint8Array.from(atob(cm), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const values = new Float32Array(nx * nz);
  for (let i = 0; i < values.length; i++) values[i] = view.getInt16(i * 2, true) / 100;
  const at = (i, j) => values[j * nx + i];
  const groundAt = (x, z) => {
    const u = Math.max(0, Math.min(nx - 1.0001, (x - x0) / step));
    const v = Math.max(0, Math.min(nz - 1.0001, (z - z0) / step));
    const i = Math.floor(u), j = Math.floor(v);
    const fx = u - i, fz = v - j;
    if (fx + fz <= 1) return at(i, j) + (at(i + 1, j) - at(i, j)) * fx + (at(i, j + 1) - at(i, j)) * fz;
    return at(i + 1, j + 1) + (at(i, j + 1) - at(i + 1, j + 1)) * (1 - fx) + (at(i + 1, j) - at(i + 1, j + 1)) * (1 - fz);
  };
  return { x0, z0, step, nx, nz, at, groundAt };
}

// The streets as straight pieces with round ends. Together they are the asphalt.
export function createNet(roads) {
  const segments = [];
  const grid = createGrid(20);
  const nodes = new Map(); // where pieces join or end
  const node = (x, z) => {
    const k = `${x} ${z}`;
    let n = nodes.get(k);
    if (!n) nodes.set(k, (n = { x, z, segments: [], half: 0 }));
    return n;
  };
  for (const road of roads)
    for (let i = 1; i < road.points.length; i++) {
      const [ax, az] = road.points[i - 1], [bx, bz] = road.points[i];
      const size = Math.hypot(bx - ax, bz - az);
      if (size < 0.01) continue;
      const s = { ax, az, bx, bz, size, tx: (bx - ax) / size, tz: (bz - az) / size, half: road.half, road };
      s.a = node(ax, az);
      s.b = node(bx, bz);
      for (const n of [s.a, s.b]) {
        n.segments.push(s);
        n.half = Math.max(n.half, road.half);
      }
      segments.push(s);
      const m = road.half + PAVEMENT + 4;
      grid.add(s, Math.min(ax, bx) - m, Math.min(az, bz) - m, Math.max(ax, bx) + m, Math.max(az, bz) + m);
    }

  // The piece whose asphalt (x, z) is deepest inside, or nearest to being inside.
  // `over` is how far past its edge the point is: negative when on the asphalt.
  function nearest(x, z, skip) {
    let best = null;
    for (const s of grid.at(x, z)) {
      if (skip?.(s)) continue;
      const hit = toSegment(s.ax, s.az, s.bx, s.bz, x, z);
      const over = hit.d - s.half;
      if (!best || over < best.over) best = { ...hit, over, segment: s };
    }
    return best;
  }

  // Is (x, z) at least `gap` metres clear of every street's asphalt?
  const clear = (x, z, gap = 0, skip) => grid.at(x, z).every((s) =>
    skip?.(s) || toSegment(s.ax, s.az, s.bx, s.bz, x, z).d >= s.half + gap);

  return { segments, nodes, nearest, clear, at: grid.at };
}

// Keeps the bike on the asphalt. Returns null if (x, z) is fine; if not, the nearest place
// that is, the street's direction there, and whether the ride ends here.
export function createKeep(net, limit) {
  return (x, z, margin) => {
    const bx = Math.max(limit.x0, Math.min(limit.x1, x));
    const bz = Math.max(limit.z0, Math.min(limit.z1, z));
    const out = bx !== x || bz !== z;
    const hit = net.nearest(bx, bz);
    if (!hit) return { x: bx, z: bz, tx: 0, tz: 0, end: true };
    const reach = hit.segment.half - margin;
    const { tx, tz, a, b } = hit.segment;
    if (hit.d <= reach) return out ? { x: bx, z: bz, tx, tz, end: true } : null;
    const k = reach / hit.d;
    const deadEnd = (hit.t === 0 && a.segments.length === 1) || (hit.t === 1 && b.segments.length === 1);
    return { x: hit.x + (bx - hit.x) * k, z: hit.z + (bz - hit.z) * k, tx, tz, end: out || deadEnd };
  };
}

export const CAR = { long: 2.35, wide: 1.2 }; // half a parked car's length and width, with room for the bike

// Parked cars are solid. Returns null if (x, z) is clear of them; if not, which car it is in,
// how far along and across it, and which way across it the middle of the street lies.
export function createParked(spots, net) {
  const grid = createGrid(16);
  for (const spot of spots) {
    const ahead = [-Math.sin(spot.yaw), -Math.cos(spot.yaw)];
    let side = [-ahead[1], ahead[0]];
    const street = net.nearest(spot.x, spot.z);
    if (street && (street.x - spot.x) * side[0] + (street.z - spot.z) * side[1] < 0) side = [-side[0], -side[1]];
    grid.add({ x: spot.x, z: spot.z, ahead, side }, spot.x - 3, spot.z - 3, spot.x + 3, spot.z + 3);
  }
  return (x, z) => {
    for (const car of grid.at(x, z)) {
      const along = (x - car.x) * car.ahead[0] + (z - car.z) * car.ahead[1];
      const across = (x - car.x) * car.side[0] + (z - car.z) * car.side[1];
      if (Math.abs(along) < CAR.long && Math.abs(across) < CAR.wide) return { car, along, across };
    }
    return null;
  };
}

export function loadArea(data) {
  const roads = data.roads.map((r, index) => ({ ...r, index, points: pairs(r.points), sign: r.name, name: r.name < 0 ? null : data.names[r.name] }));
  const heights = createHeights(data.heights);
  const net = createNet(roads);
  const [x0, z0, x1, z1] = data.square;
  const INSIDE = 25; // the ride stops this far inside the square, as nothing is built past it
  const limit = { x0: x0 + INSIDE, z0: z0 + INSIDE, x1: x1 - INSIDE, z1: z1 - INSIDE };

  return {
    square: data.square,
    limit,
    heights,
    groundAt: heights.groundAt,
    roads,
    net,
    keep: createKeep(net, limit),
    buildings: data.buildings.map(pairs),
    towers: data.towers.map((t) => ({ ...t, ring: pairs(t.ring) })),
    open: data.open.map((o) => ({ kind: o.kind, inner: pairs(o.inner), outer: pairs(o.outer) })),
    shops: data.shops,
    crossings: data.crossings,
    start: data.start,
    routes: data.routes.map((r) => ({ oneway: !!r.oneway, points: pairs(r.points) })),
    names: data.names,
  };
}
