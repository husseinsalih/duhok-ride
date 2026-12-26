// The buildings, on their real outlines (area.json), and the parked cars. What they look like
// is made up. Each building has a plain shell, which is always there, and finer detail that is
// only built near the rider.
import * as THREE from 'three';
import { carModels, PAINT } from './models.js';
import { SIGNS } from './text.js';
import { shopCell } from './textures.js';
import { createGrid, toSegment, inside, seeded, MAIN, PAVEMENT } from './area.js';

const FLOOR = 3; // metres per storey

const STYLES = [
  { key: 'stone', blank: '#d9d2c3', tints: ['#ffffff', '#f3e3c3', '#e9cfae', '#f7efe0'] },
  { key: 'plaster', blank: '#e7e3da', tints: ['#ffffff', '#f6e7c8', '#efc9a9', '#e9b9a4', '#dfe6ea'] },
  { key: 'glass', blank: '#c9ced2', tints: ['#ffffff', '#dbe8f2', '#f4efe4'] },
];

// Where each wall texture paints its windows: [left, right, sill] as parts of a bay and a floor.
const SILLS = { stone: [140 / 512, 372 / 512, 120 / 512], plaster: [302 / 512, 452 / 512, 190 / 512] };

const edges = (points) => points.map((a, i) => [a, points[(i + 1) % points.length]]);
const clamp = THREE.MathUtils.clamp;

// A point on a wall: `t` along it, `y` up, `out` in front of it.
const on = ({ a, b, normal }) => (t, y, out = 0) =>
  [a[0] + (b[0] - a[0]) * t + normal[0] * out, y, a[1] + (b[1] - a[1]) * t + normal[1] * out];

// A flat piece of wall from `left` to `right` (parts of its length) and `low` to `high`.
const panel = (build, key, wall, left, right, low, high, color, uv, out = 0) => {
  const at = on(wall);
  build.quad(key, at(left, low, out), at(right, low, out), at(right, high, out), at(left, high, out), color, uv);
};

export function createTown(area, { lite = false } = {}) {
  const { groundAt, net } = area;

  // The street a wall looks onto, if one is close in front of it.
  function facingStreet([ax, az], [bx, bz], [nx, nz]) {
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    let best = null;
    for (const s of net.at(mx, mz)) {
      const hit = toSegment(s.ax, s.az, s.bx, s.bz, mx, mz);
      const gap = hit.d - s.half;
      if (gap > 9 || hit.d < 0.1 || (nx * (hit.x - mx) + nz * (hit.z - mz)) / hit.d < 0.7) continue;
      const main = s.road.rank >= MAIN;
      const score = gap - (main ? 3 : 0); // the main road is the front, unless another is much nearer
      if (!best || score < best.score) best = { gap, score, main, segment: s };
    }
    return best;
  }

  // Everything about a building that both its shell and its detail need.
  function plan(points, index) {
    const rand = seeded(index);
    const pick = (list) => list[Math.floor(rand(0, list.length))];
    const chance = (p) => rand() < p;
    const xs = points.map((p) => p[0]), zs = points.map((p) => p[1]);
    const size = Math.abs(edges(points).reduce((sum, [a, b]) => sum + a[0] * b[1] - b[0] * a[1], 0)) / 2;
    const levels = edges(points).flatMap(([a, b]) => [groundAt(a[0], a[1]), groundAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)]);
    const low = Math.min(...levels), high = Math.max(...levels);
    const walls = [];
    for (const [a, b] of edges(points)) {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 0.05) continue;
      const normal = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
      walls.push({ a, b, length, normal, facing: length > 2.2 ? facingStreet(a, b, normal) : null, shop: -1 });
    }
    const front = walls.filter((w) => w.facing).sort((p, q) => p.facing.score - q.facing.score)[0];
    // The floor is at the front door, but never leaves the uphill windows deep in the ground.
    let base = (low + high) / 2;
    if (front) {
      const [x, , z] = on(front)(0.5, 0, 0.5);
      base = clamp(groundAt(x, z) + 0.05, high - 1.4, high + 0.1);
    }
    const storeys = size < 45 ? 1 : size < 140 ? pick([1, 2, 2]) : size < 420 ? pick([2, 2, 3]) : pick([2, 3, 4]);
    const style = storeys > 2 && size > 150 ? pick(STYLES) : STYLES[chance(0.55) ? 0 : 1];
    const house = {
      index, points, walls, front, low, high, base, storeys, style,
      top: base + storeys * FLOOR,
      tint: pick(style.tints),
      trim: pick(['#d3c6aa', '#bfae8f', '#a8462f', '#dcd6c8']),
      balconies: style.key === 'plaster' && chance(0.45),
      x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs),
      x: xs.reduce((a, b) => a + b, 0) / xs.length, z: zs.reduce((a, b) => a + b, 0) / zs.length,
    };
    // Shops along the pavements of the main roads.
    if (storeys > 1 && chance(0.65))
      for (const w of walls)
        if (w.facing?.main && w.facing.gap < PAVEMENT + 3 && w.length > 3.5) w.shop = Math.floor(rand(0, SIGNS.length));
    return house;
  }

  const houses = area.buildings.map(plan);
  const grid = createGrid(16);
  for (const h of houses) grid.add(h, h.x0 - 4, h.z0 - 4, h.x1 + 4, h.z1 + 4);

  // The map's shops take the wall nearest to them that looks onto a street.
  for (const [x, z, trade] of area.shops) {
    let best = null;
    for (const h of grid.around(x, z, 22))
      for (const w of h.walls) {
        if (!w.facing || w.length < 3.5 || w.facing.gap > 8) continue;
        const d = Math.hypot((w.a[0] + w.b[0]) / 2 - x, (w.a[1] + w.b[1]) / 2 - z) - (w.facing.main ? 6 : 0);
        if (d < 22 && !w.mapped && (!best || d < best.d)) best = { d, w };
      }
    if (best) Object.assign(best.w, { shop: trade, mapped: true });
  }

  // Each shop's floor follows its pavement.
  for (const h of houses)
    for (const w of h.walls) {
      if (w.shop < 0) continue;
      const [x, , z] = on(w)(0.5, 0, 1);
      w.level = clamp(groundAt(x, z), h.base - 1.2, h.base + 1.2) + 0.19;
    }

  // Is there a building at this spot, or within `gap` metres of it (4 at most)?
  const taken = (x, z, gap = 0) => grid.at(x, z).some((h) =>
    x > h.x0 - gap && x < h.x1 + gap && z > h.z0 - gap && z < h.z1 + gap
    && (inside(h.points, x, z) || (gap > 0 && h.walls.some((w) => toSegment(w.a[0], w.a[1], w.b[0], w.b[1], x, z).d < gap))));

  // The closest point on any building's walls, for a cable to run to.
  function wallNear(x, z, reach) {
    let best = null;
    for (const h of grid.around(x, z, reach))
      for (const w of h.walls) {
        const hit = toSegment(w.a[0], w.a[1], w.b[0], w.b[1], x, z);
        if (hit.d < (best?.d ?? reach)) best = { ...hit, top: h.top };
      }
    return best;
  }

  // A place well inside the roof.
  function spot(h, rand) {
    for (let n = 0; n < 8; n++) {
      const x = rand(h.x0, h.x1), z = rand(h.z0, h.z1);
      if (inside(h.points, x, z) && h.walls.every((w) => toSegment(w.a[0], w.a[1], w.b[0], w.b[1], x, z).d > 0.9)) return [x, z];
    }
    return null;
  }

  // ---- the shell ----
  function roof(build, points, y, color) {
    const contour = points.map(([x, z]) => new THREE.Vector2(x, z));
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, [])) {
      const a = points[i];
      let b = points[j], c = points[k];
      if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) [b, c] = [c, b]; // face upwards
      build.quad('plain', [a[0], y, a[1]], [b[0], y, b[1]], [c[0], y, c[1]], [c[0], y, c[1]], color);
    }
  }

  // The front door goes where the ground comes up to it: on the front if it can, else on
  // another wall that faces a street. On a very steep plot there may be nowhere.
  function doorway(h) {
    if (!h.front || h.front.shop >= 0) return null; // a shop front has its own way in
    const fits = (w) => {
      if (w.length < 1.8 || w.shop >= 0) return false;
      const [x, , z] = on(w)(0.5, 0, 0.6);
      const drop = h.base - groundAt(x, z);
      return drop < 1 && drop > -0.35;
    };
    if (fits(h.front)) return h.front;
    return h.walls.filter((w) => w.facing && fits(w)).sort((p, q) => p.facing.score - q.facing.score)[0] ?? null;
  }

  function door(build, h, w) {
    for (const [half, high, out, color] of [[0.82, 2.45, 0.02, '#e3ddcc'], [0.65, 2.3, 0.04, '#3b434f']])
      panel(build, 'plain', w, 0.5 - half / w.length, 0.5 + half / w.length, h.base, h.base + high, color, undefined, out);
    const [x, , z] = on(w)(0.5, 0, 0.6);
    const down = h.base - groundAt(x, z);
    if (down < 0.22) return;
    for (const [out, high] of [[0.5, down / 2], [0.2, down]]) { // steps up to it
      const [sx, , sz] = on(w)(0.5, 0, out);
      build.add('plain', new THREE.BoxGeometry(1.7, high + 0.3, 0.32).rotateY(Math.atan2(w.normal[0], w.normal[1]))
        .translate(sx, h.base - down + (high - 0.3) / 2, sz), '#b9b2a6');
    }
  }

  function shell(build, h) {
    const rand = seeded(h.index + 50000);
    const blank = new THREE.Color(h.style.blank).multiply(new THREE.Color(h.tint));
    const plinth = h.base - h.low > 0.12; // on a slope the house stands on a stone foot
    for (const w of h.walls) {
      if (plinth) panel(build, 'plain', w, 0, 1, h.low - 0.3, h.base, '#a29b8f');
      let from = plinth ? h.base : h.low - 0.3;
      if (w.shop >= 0) {
        const high = Math.min(w.level + FLOOR, h.top);
        const count = Math.max(1, Math.round(w.length / 5.5));
        for (let i = 0; i < count; i++) {
          const trade = w.mapped && i === 0 ? w.shop : (w.shop + i * 5) % SIGNS.length;
          panel(build, 'shops', w, i / count, (i + 1) / count, w.level, high, '#ffffff', shopCell(trade, SIGNS.length), 0.03);
        }
        panel(build, 'plain', w, 0, 1, h.low - 0.3, w.level, '#8d877c', undefined, 0.02);
        from = high;
      }
      if (h.top - from > 0.05) {
        if (w.length < 2.2) panel(build, 'plain', w, 0, 1, from, h.top, blank);
        else panel(build, h.style.key, w, 0, 1, from, h.top, h.tint, [0, (from - h.base) / FLOOR, Math.max(1, Math.round(w.length / 3.2)), h.storeys]);
      }
      panel(build, 'plain', w, 0, 1, h.top, h.top + 0.45, h.trim); // parapet
    }
    const way = doorway(h);
    if (way) door(build, h, way);
    roof(build, h.points, h.top, '#b7ab98');
    for (let n = Math.floor(rand(0, 2.6)); n > 0; n--) { // water tanks on the flat roof
      const at = spot(h, rand);
      if (!at) continue;
      const [x, z] = at;
      build.add('plain', new THREE.BoxGeometry(0.9, 0.5, 0.9).translate(x, h.top + 0.25, z), '#6b6e72');
      const tank = ['#e9e9e5', '#2b5f9e', '#2c2d30', '#c2c5c9'][Math.floor(rand(0, 4))];
      build.add('plain', new THREE.CylinderGeometry(0.55, 0.55, 1.1, 6).translate(x, h.top + 1.05, z), tank);
    }
  }

  // ---- the detail ----
  // Stone sills, a cornice along the roof and here and there a drain pipe: relief that
  // catches the low sun.
  function relief(build, h, w, from, rand) {
    const { length, normal } = w;
    const yaw = Math.atan2(normal[0], normal[1]);
    const put = (geometry, t, y, out, color) => {
      const [x, , z] = on(w)(t, y, out);
      build.add('plain', geometry.rotateY(yaw).translate(x, y, z), color);
    };
    const bays = Math.max(1, Math.round(length / 3.2));
    const window = SILLS[h.style.key];
    if (window) {
      const [left, right, sill] = window;
      for (let k = 0; k < h.storeys; k++) {
        const y = h.base + (k + sill) * FLOOR - 0.04;
        if (y < from + 0.3) continue; // shops below
        for (let i = 0; i < bays; i++)
          put(new THREE.BoxGeometry(((right - left) * length) / bays + 0.16, 0.08, 0.17), (i + (left + right) / 2) / bays, y, 0.07, '#e0dacb');
      }
    }
    put(new THREE.BoxGeometry(length + 0.12, 0.14, 0.26), 0.5, h.top, 0.09, h.trim); // cornice
    put(new THREE.BoxGeometry(length + 0.08, 0.07, 0.18), 0.5, h.top + 0.48, 0, '#d2cabb'); // coping
    if (rand() < 0.45 && length > 4) {
      const t = 0.3 / length;
      put(new THREE.CylinderGeometry(0.055, 0.055, h.top - from, 6), t, (h.top + from) / 2, 0.08, '#8d9196');
      put(new THREE.BoxGeometry(0.22, 0.24, 0.18), t, h.top - 0.12, 0.09, '#8d9196'); // where the roof drains into it
    }
  }

  function balconies(build, h, w) {
    const at = on(w);
    const l = 0.6 / w.length, r = 1 - l;
    for (let k = 1; k < h.storeys; k++) {
      const y0 = h.base + k * FLOOR - 0.15, y1 = h.base + k * FLOOR + 0.9;
      const A = (y) => at(l, y, 0.7), B = (y) => at(r, y, 0.7);
      build.quad('plain', A(y0), B(y0), B(y1), A(y1), h.trim);
      build.quad('plain', B(y0), A(y0), at(l, y0), at(r, y0), '#cfc8ba'); // underside
      build.quad('plain', at(l, y0), A(y0), A(y1), at(l, y1), h.trim);
      build.quad('plain', B(y0), at(r, y0), at(r, y1), B(y1), h.trim);
    }
  }

  // Awnings over the shops, and paving from the shop doors out to the street's edge.
  function shopDetail(build, w, rand) {
    const at = on(w);
    const count = Math.max(1, Math.round(w.length / 5.5));
    for (let i = 0; i < count; i++) {
      if (rand() > 0.35) continue;
      const l = i / count, r = (i + 1) / count;
      const color = ['#b23b32', '#2f6b4f', '#2c5c8f', '#d9a12c'][Math.floor(rand(0, 4))];
      for (let n = 0; n < 8; n++) {
        const sl = l + ((r - l) * n) / 8, sr = l + ((r - l) * (n + 1)) / 8;
        const low = [at(sl, w.level + FLOOR - 1.25, 0.85), at(sr, w.level + FLOOR - 1.25, 0.85)];
        const high = [at(sl, w.level + FLOOR - 0.85), at(sr, w.level + FLOOR - 0.85)];
        const shade = n % 2 ? '#efe9dc' : color;
        build.quad('plain', low[0], low[1], high[1], high[0], shade);
        build.quad('plain', low[1], low[0], high[0], high[1], shade); // underside
      }
    }
    const s = w.facing.segment;
    const edge = s.half + (w.facing.main ? PAVEMENT - 0.05 : 0.1);
    const outer = (p) => { // from a wall's end straight to the street's edge
      const along = (p[0] - s.ax) * s.tx + (p[2] - s.az) * s.tz;
      const qx = s.ax + s.tx * along, qz = s.az + s.tz * along;
      const d = Math.hypot(p[0] - qx, p[2] - qz) || 1;
      const k = Math.min(1, edge / d);
      const x = qx + (p[0] - qx) * k, z = qz + (p[2] - qz) * k;
      return [x, groundAt(x, z) + (w.facing.main ? 0.19 : 0.07), z];
    };
    const [a, b] = [at(0, w.level), at(1, w.level)];
    const [c, d] = [outer(a), outer(b)];
    const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]) > 0;
    build.quad('paving', ...(up ? [a, b, d, c] : [b, a, c, d]), '#ffffff', [0, 0, w.length / 4, Math.hypot(c[0] - a[0], c[2] - a[2]) / 4]);
  }

  function detail(build, h) {
    const rand = seeded(h.index + 100000);
    for (const w of h.walls) {
      if (!w.facing || w.facing.gap > 12) continue;
      const shop = w.shop >= 0;
      relief(build, h, w, shop ? Math.min(w.level + FLOOR, h.top) : h.base, rand);
      if (shop) shopDetail(build, w, rand);
      else if (h.balconies) balconies(build, h, w);
      else if (h.storeys > 1 && rand() < 0.4) { // air conditioners
        const y = h.base + Math.floor(rand(1, h.storeys)) * FLOOR + 0.45;
        const [x, , z] = on(w)(rand(0.2, 0.8), y, 0.16);
        build.add('plain', new THREE.BoxGeometry(0.8, 0.5, 0.3).rotateY(Math.atan2(w.normal[0], w.normal[1])).translate(x, y, z), '#e6e6e2');
      }
    }
    const at = rand() < 0.4 && spot(h, rand); // a satellite dish
    if (at) build.add('plain', new THREE.CylinderGeometry(0.48, 0.48, 0.05, 12).rotateX(1).rotateY(rand(0, 6.3)).translate(at[0], h.top + 0.8, at[1]), '#dadbdd');
  }

  // The two real towers, with their mapped heights.
  function tower(build, { ring, height, floors }) {
    const base = Math.min(...ring.map(([x, z]) => groundAt(x, z)));
    const storeys = floors ?? Math.round(height / FLOOR);
    for (const [a, b] of edges(ring)) {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const wall = (key, y0, y1, color, uv) =>
        build.quad(key, [a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], color, uv);
      wall('tower', base - 3, base + height, '#efe6d4', [0, (-3 * storeys) / height, Math.max(1, Math.round(length / 3.2)), storeys]);
      wall('tower-trim', base + height, base + height + 2, '#d9ceb8');
    }
    roof(build, ring, base + height, '#8f8a80');
  }

  // ---- parked cars: at the edges of the small streets, and on the forecourts ----
  function parking() {
    const spots = [];
    const free = (x, z, yaw) => {
      const ax = -Math.sin(yaw), az = -Math.cos(yaw);
      return [[2.1, 0.85], [2.1, -0.85], [-2.1, 0.85], [-2.1, -0.85], [0, 0]].every(([l, w]) =>
        !taken(x + ax * l - az * w, z + az * l + ax * w, 0.2));
    };
    area.roads.forEach((road, r) => {
      if (road.rank >= MAIN || road.half < 2.1) return; // room to pass is left beside every car
      const rand = seeded(r + 7000);
      for (let i = 1; i < road.points.length; i++) {
        const [ax, az] = road.points[i - 1], [bx, bz] = road.points[i];
        const size = Math.hypot(bx - ax, bz - az);
        const tx = (bx - ax) / size, tz = (bz - az) / size;
        for (let d = 4; d < size - 4; d += 6.5) {
          if (rand() > (lite ? 0.06 : 0.12)) continue;
          const side = rand() < 0.5 ? -1 : 1, out = road.half - 0.75; // on the street, clear of the walls
          const x = ax + tx * d - tz * out * side, z = az + tz * d + tx * out * side;
          const yaw = Math.atan2(-tx * side, -tz * side);
          // Clear of other streets, and of a main road's pavement.
          if (net.clear(x, z, 2.5, (s) => s.road === road || s.road.rank >= MAIN) && net.clear(x, z, PAVEMENT + 2.4, (s) => s.road.rank < MAIN)
            && free(x, z, yaw)) spots.push({ x, z, yaw, paint: Math.floor(rand(0, PAINT.length)), suv: rand() < 0.3 });
        }
      }
    });
    const rand = seeded(6999);
    for (const { kind, inner, outer } of area.open) {
      if (kind !== 'forecourt') continue;
      for (let i = 1; i < inner.length; i++) {
        const [ax, az] = inner[i], [bx, bz] = outer[i];
        const x = ax + (bx - ax) * 0.6, z = az + (bz - az) * 0.6;
        const yaw = Math.atan2(-(bx - ax), -(bz - az)); // nosed in, facing the building
        if (rand() < 0.45 && free(x, z, yaw)) spots.push({ x, z, yaw, paint: Math.floor(rand(0, PAINT.length)), suv: rand() < 0.3 });
      }
    }
    return spots;
  }

  const models = carModels();
  function parked(build, { x, z, yaw, paint, suv }) {
    const model = models[suv ? 1 : 0];
    const y = groundAt(x, z) + 0.02;
    build.add('car-paint', model.paint.clone().rotateY(yaw).translate(x, y, z), PAINT[paint]);
    build.add('car-glass', model.glass.clone().rotateY(yaw).translate(x, y, z));
    build.add('plain', model.details.clone().rotateY(yaw).translate(x, y, z));
  }

  return { lite, houses, taken, wallNear, shell, detail, tower, parking: parking(), parked };
}
