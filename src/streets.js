// The ground and everything that belongs to the streets: asphalt and its paint, kerbs and
// pavements, compound walls, poles and cables, crossings and name signs. The lines, widths
// and slopes are real (area.json); how things look is made up to look like Duhok.
import * as THREE from 'three';
import { seeded, inside, toSegment, createGrid, ROAD_LIFT, PAVEMENT, MAIN } from './area.js';
import { signCell } from './textures.js';

const TILE = 40; // squares of the height grid along one side of a ground mesh (200 m)
const GATES = ['#4a5260', '#6b4636', '#3f5a48', '#8b8f94', '#35506e', '#e6e2d8'];

// The ground, in tiles so that those out of view are skipped.
export function drawGround(scene, area, material, taken) {
  const { x0, z0, step, nx, nz, at } = area.heights;
  const green = area.open.filter((o) => o.kind === 'park' || o.kind === 'lawn').map(outline);
  const tone = (x, z) => {
    if (green.some((ring) => inside(ring, x, z))) return [0.28, 0.45, 0.13];
    if (taken(x, z, 3.5)) return [0.8, 0.8, 0.82]; // yards round the houses are paved
    const patch = 0.92 + 0.08 * Math.sin(x * 0.11 + Math.sin(z * 0.07) * 3) * Math.sin(z * 0.13);
    return [patch, patch, patch];
  };
  for (let tj = 0; tj < nz - 1; tj += TILE)
    for (let ti = 0; ti < nx - 1; ti += TILE) {
      const wide = Math.min(TILE, nx - 1 - ti), deep = Math.min(TILE, nz - 1 - tj);
      const position = [], normal = [], uv = [], color = [], index = [];
      for (let j = tj; j <= tj + deep; j++)
        for (let i = ti; i <= ti + wide; i++) {
          const x = x0 + i * step, z = z0 + j * step;
          position.push(x, at(i, j), z);
          // From the heights either side, so that the tiles join without a seam.
          const n = new THREE.Vector3(
            at(Math.max(0, i - 1), j) - at(Math.min(nx - 1, i + 1), j), 2 * step,
            at(i, Math.max(0, j - 1)) - at(i, Math.min(nz - 1, j + 1))).normalize();
          normal.push(n.x, n.y, n.z);
          uv.push(x / 8, z / 8);
          color.push(...tone(x, z));
        }
      for (let j = 0; j < deep; j++)
        for (let i = 0; i < wide; i++) {
          const a = j * (wide + 1) + i, b = a + 1, c = a + wide + 1, d = c + 1;
          index.push(a, c, b, b, c, d);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
      g.setAttribute('lift', new THREE.Float32BufferAttribute(new Float32Array(position.length / 3).fill(100), 1));
      g.setIndex(index);
      const mesh = new THREE.Mesh(g, material);
      mesh.receiveShadow = true;
      scene.add(mesh);
    }
}

// The outline of a park or lot, from its two edges.
export const outline = ({ inner, outer }) => [...inner, ...[...outer].reverse()];

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

// A road's line cut into pieces no longer than `step`. Each mark has the direction to the
// right of the line there, stretched at bends so that edges keep their distance.
export function marks(points, step) {
  const out = [];
  let s = 0;
  const right = (a, b) => {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [-(b[1] - a[1]) / d, (b[0] - a[0]) / d];
  };
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const size = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (size < 0.01) continue;
    const n = Math.max(1, Math.ceil(size / step));
    const r = right(a, b);
    for (let k = 0; k < n; k++) {
      const [x, z] = mix(a, b, k / n);
      let [rx, rz] = r;
      if (k === 0 && i > 0) { // a corner of the line: halfway between the two directions
        const q = right(points[i - 1], a);
        const mx = q[0] + r[0], mz = q[1] + r[1];
        const d = Math.hypot(mx, mz) || 1;
        const stretch = 1 / Math.max(0.67, (mx * r[0] + mz * r[1]) / d);
        [rx, rz] = [(mx / d) * stretch, (mz / d) * stretch];
      }
      out.push({ x, z, rx, rz, tx: r[1], tz: -r[0], s: s + (size * k) / n });
    }
    s += size;
    if (i + 2 === points.length) out.push({ x: b[0], z: b[1], rx: r[0], rz: r[1], tx: r[1], tz: -r[0], s });
  }
  return out;
}

// A street cut off by the edge of the square runs on, straight, as far as the town's ground
// goes, so that it does not just stop. Only to be looked at: the ride turns back before then.
function carriedOn(points, square, ground) {
  const [x0, z0, x1, z1] = square;
  let out = points;
  for (const first of [true, false]) {
    const [end, before] = first ? [out[0], out[1]] : [out.at(-1), out.at(-2)];
    const long = Math.hypot(end[0] - before[0], end[1] - before[1]) || 1;
    const dx = (end[0] - before[0]) / long, dz = (end[1] - before[1]) / long;
    const leaves = (end[0] < x0 + 2 && dx < -0.3) || (end[0] > x1 - 2 && dx > 0.3)
      || (end[1] < z0 + 2 && dz < -0.3) || (end[1] > z1 - 2 && dz > 0.3);
    if (!leaves) continue;
    let run = 0;
    const on = (far) => [end[0] + dx * far, end[1] + dz * far];
    while (run < 110 && on(run + 6).every((v, k) => v > ground[k] && v < ground[k + 2])) run += 5;
    if (run) out = first ? [on(run), ...out] : [...out, on(run)];
  }
  return out;
}

export function drawStreets(build, area, town, flag) {
  const { groundAt, net } = area;
  const wires = [];
  const liftOf = (road) => ROAD_LIFT + road.rank * 0.006 + (road.index % 3) * 0.0015; // no two fight over a junction
  const beside = (m, offset, up) => {
    const x = m.x + m.rx * offset, z = m.z + m.rz * offset;
    return [x, groundAt(x, z) + up, z];
  };
  // A flat quad across the street between two marks, from offset `a` to `b` (b further right).
  const band = (key, m, n, a, b, up, color, uv) =>
    build.quad(key, beside(m, a, up), beside(m, b, up), beside(n, b, up), beside(n, a, up), color, uv);
  const others = (road) => (s) => s.road === road;
  const { x0, z0, step, nx, nz } = area.heights;
  const ground = [x0, z0, x0 + (nx - 1) * step, z0 + (nz - 1) * step];
  const drawn = new Map(area.roads.map((road) => [road, carriedOn(road.points, area.square, ground)]));

  // ---- asphalt and road paint ----
  for (const road of area.roads) {
    const line = marks(drawn.get(road), 2.5);
    const { half } = road;
    const up = liftOf(road);
    const spans = Math.max(2, Math.ceil((2 * half) / 2.6));
    for (let i = 0; i + 1 < line.length; i++) {
      const m = line[i], n = line[i + 1];
      for (let k = 0; k < spans; k++) {
        const a = -half + (2 * half * k) / spans, b = -half + (2 * half * (k + 1)) / spans;
        band('asphalt', m, n, a, b, up, '#ffffff', [a / 8 + 0.5, m.s / 16, b / 8 + 0.5, n.s / 16]);
      }
    }
    for (const end of [line[0], line.at(-1)]) { // round ends
      const ring = (r, k) => {
        const turn = (k / 16) * Math.PI * 2;
        const x = end.x + Math.cos(turn) * r, z = end.z + Math.sin(turn) * r;
        return [x, groundAt(x, z) + up, z];
      };
      for (let k = 0; k < 16; k++) {
        const uv = [0.5, end.s / 16, 0.6, end.s / 16 + 0.05];
        const centre = [end.x, groundAt(end.x, end.z) + up, end.z];
        build.quad('asphalt', centre, ring(half / 2, k + 1), ring(half / 2, k), ring(half / 2, k), '#ffffff', uv);
        build.quad('asphalt', ring(half / 2, k), ring(half / 2, k + 1), ring(half, k + 1), ring(half, k), '#ffffff', uv);
      }
    }

    // A dashed line down the middle: yellow between the two directions, white between lanes.
    if (road.oneway ? half < 3.4 : half < 3.9) continue;
    const dashes = marks(drawn.get(road), 1.5);
    for (let i = 0; i + 2 < dashes.length; i += 4) {
      const mid = dashes[i + 1];
      if (!net.clear(mid.x, mid.z, 1, others(road))) continue; // not across a junction
      for (const [m, n] of [[dashes[i], dashes[i + 1]], [dashes[i + 1], dashes[i + 2]]])
        band('plain', m, n, -0.08, 0.08, up + 0.012, road.oneway ? '#e9e9e4' : '#e8c93f');
    }
  }

  // ---- zebra crossings and their blue signs ----
  // A flat face on a post, seen from the direction (nx, nz).
  const face = (key, x, y, z, nx, nz, width, height, color, uv) => {
    const rx = (nz * width) / 2, rz = (-nx * width) / 2;
    build.quad(key, [x - rx, y, z - rz], [x + rx, y, z + rz], [x + rx, y + height, z + rz], [x - rx, y + height, z - rz], color, uv);
  };
  const post = (x, z, height, thin, thick, color, from = groundAt(x, z)) => // no ends: none can be seen
    build.add('plain', new THREE.CylinderGeometry(thin, thick, height, 6, 1, true).translate(x, from + height / 2, z), color);
  for (const [x, z, dx, dz] of area.crossings) {
    const size = Math.hypot(dx, dz), tx = dx / size, tz = dz / size;
    const hit = net.nearest(x, z);
    const half = hit.segment.half;
    const up = liftOf(hit.segment.road) + 0.014;
    const mark = (along) => ({ x: x + tx * along, z: z + tz * along, rx: -tz, rz: tx });
    for (let o = -half + 0.4; o + 0.55 < half - 0.2; o += 1.05)
      for (const a of [-1.5, 0]) band('plain', mark(a), mark(a + 1.5), o, o + 0.55, up, '#e9e9e4');
    for (const dir of [1, -1]) {
      const m = mark(-dir * 2.4);
      const px = m.x + m.rx * dir * (half + 0.45), pz = m.z + m.rz * dir * (half + 0.45);
      const y = groundAt(px, pz);
      post(px, pz, 2.2, 0.035, 0.035, '#8c9096');
      const [nx, nz] = [-tx * dir, -tz * dir]; // towards the rider coming up
      face('plain', px + nx * 0.05, y + 2.15, pz + nz * 0.05, nx, nz, 0.66, 0.66, '#1f5aa8');
      const near = [px + nx * 0.06, pz + nz * 0.06];
      build.quad('plain', [near[0] - nz * 0.27, y + 2.22, near[1] + nx * 0.27], [near[0] + nz * 0.27, y + 2.22, near[1] - nx * 0.27],
        [near[0], y + 2.74, near[1]], [near[0], y + 2.74, near[1]], '#ffffff');
      face('plain', px + nx * 0.07, y + 2.3, pz + nz * 0.07, nx, nz, 0.07, 0.24, '#14161a');
    }
  }

  // ---- kerbs painted in yellow and white blocks, and the pavements behind them ----
  for (const road of area.roads) {
    if (road.rank < MAIN) continue;
    const line = marks(drawn.get(road), 1);
    const up = liftOf(road);
    const { half } = road;
    for (const side of [-1, 1]) {
      // Is this spot on another street? A smaller street also keeps out of a bigger one's pavement.
      const blocked = (m, offset, pavement) => {
        const x = m.x + m.rx * side * offset, z = m.z + m.rz * side * offset;
        return net.at(x, z).some((s) => {
          if (s.road === road) return false;
          const yields = pavement && s.road.rank >= MAIN && Math.abs(s.tx * m.tx + s.tz * m.tz) < 0.85
            && (s.road.rank > road.rank || (s.road.rank === road.rank && s.road.index < road.index));
          return toSegment(s.ax, s.az, s.bx, s.bz, x, z).d < s.half + (yields ? PAVEMENT : 0);
        });
      };
      const across = (a, b) => (side > 0 ? [a, b] : [-b, -a]);
      const end = (m) => { // close off the cut end of a pavement
        const [a, b] = across(half, half + PAVEMENT);
        build.quad('plain', beside(m, a, up - 0.15), beside(m, b, up - 0.15), beside(m, b, up + 0.15), beside(m, a, up + 0.15), '#a59f92');
        build.quad('plain', beside(m, b, up - 0.15), beside(m, a, up - 0.15), beside(m, a, up + 0.15), beside(m, b, up + 0.15), '#a59f92');
      };
      let paved = false;
      for (let i = 0; i + 1 < line.length; i++) {
        const m = line[i], n = line[i + 1];
        const mid = { x: (m.x + n.x) / 2, z: (m.z + n.z) / 2, rx: m.rx, rz: m.rz, tx: m.tx, tz: m.tz };
        const open = blocked(mid, half + 1.4, false) || blocked(mid, half + 0.2, false);
        if (open === paved && i > 0) end(m);
        paved = !open;
        if (open) continue;
        const [a, b] = across(half + 0.18, half + PAVEMENT);
        band('paving', m, n, a, b, up + 0.14, '#ffffff', [a / 4, m.s / 4, b / 4, n.s / 4]);
        if (blocked(mid, half + 0.1, true)) continue;
        const color = i % 2 ? '#e9e6da' : '#e6b422';
        band('plain', m, n, ...across(half, half + 0.18), up + 0.15, color);
        const [first, second] = side > 0 ? [n, m] : [m, n]; // the face towards the road
        build.quad('plain', beside(first, side * half, up - 0.02), beside(second, side * half, up - 0.02),
          beside(second, side * half, up + 0.15), beside(first, side * half, up + 0.15), color);
      }
    }
  }

  // ---- paving on the forecourts and through the parks, blocks stacked on the empty lots ----
  const drape = (a, b, c, d, up, color) => { // a flat shape a-b-c-d laid over the ground
    const along = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2.5));
    const over = Math.max(1, Math.ceil(Math.hypot(d[0] - a[0], d[1] - a[1]) / 2.5));
    const at = (i, j) => {
      const [x, z] = mix(mix(a, b, i / along), mix(d, c, i / along), j / over);
      return [x, groundAt(x, z) + up, z];
    };
    for (let i = 0; i < along; i++)
      for (let j = 0; j < over; j++) {
        let corners = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
        const [p, q, r] = corners;
        if ((q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]) < 0) corners = [corners[1], corners[0], corners[3], corners[2]];
        const [u, v] = [corners[0], corners[2]];
        build.quad('paving', ...corners, color, [u[0] / 4, u[2] / 4, v[0] / 4, v[2] / 4]);
      }
  };
  const loose = seeded(900);
  for (const { kind, inner, outer } of area.open)
    for (let i = 0; i + 1 < inner.length; i++) {
      const [a, b, c, d] = [inner[i], inner[i + 1], outer[i + 1], outer[i]];
      if (kind === 'forecourt') drape(a, b, c, d, 0.04, '#d9d4ca');
      if (kind === 'park') drape(mix(a, d, 0.44), mix(b, c, 0.44), mix(b, c, 0.55), mix(a, d, 0.55), 0.04, '#ffffff');
      if (kind === 'lot' && i % 3 === 1) {
        const [x, z] = mix(a, d, loose(0.3, 0.9));
        for (let n = 0; n < 3; n++)
          build.add('plain', new THREE.BoxGeometry(1.2, 0.5, 0.4).translate(x + n * 0.4, groundAt(x, z) + 0.2 + n * 0.12, z), '#a9a49a');
      }
    }

  // ---- compound walls where no building comes up to the street ----
  // Only the faces that can be seen are made, as there are kilometres of them.
  const shut = area.open.filter((o) => o.kind === 'lot' || o.kind === 'forecourt').map(outline);
  const green = area.open.filter((o) => o.kind === 'park' || o.kind === 'lawn').map(outline);
  // The two sides of a wall from p to q, `thick` apart, between heights y0 and y1.
  const faces = (p, q, y0, y1, thick, color) => {
    const dx = q[0] - p[0], dz = q[1] - p[1];
    const d = Math.hypot(dx, dz) || 1;
    for (const side of [1, -1]) {
      const ox = (-dz / d) * side * (thick / 2), oz = (dx / d) * side * (thick / 2);
      const [a, b] = side > 0 ? [p, q] : [q, p]; // left to right, as seen from that side
      build.quad('plain', [a[0] + ox, y0, a[1] + oz], [b[0] + ox, y0, b[1] + oz], [b[0] + ox, y1, b[1] + oz], [a[0] + ox, y1, a[1] + oz], color);
    }
  };
  const top = (p, q, y, thick, color) => {
    const dx = q[0] - p[0], dz = q[1] - p[1];
    const d = Math.hypot(dx, dz) || 1;
    const ox = (-dz / d) * (thick / 2), oz = (dx / d) * (thick / 2); // to the right of p to q
    build.quad('plain', [p[0] - ox, y, p[1] - oz], [p[0] + ox, y, p[1] + oz], [q[0] + ox, y, q[1] + oz], [q[0] - ox, y, q[1] - oz], color);
  };
  // The end of a wall, as seen by someone looking along (dx, dz).
  const cap = ([x, z], [dx, dz], y0, y1, thick, color) => {
    const rx = -dz * (thick / 2), rz = dx * (thick / 2); // to that person's right
    build.quad('plain', [x - rx, y0, z - rz], [x + rx, y0, z + rz], [x + rx, y1, z + rz], [x - rx, y1, z - rz], color);
  };
  const pillar = ([x, z], size, crest, color) => { // from just under the ground up to `crest`
    const base = groundAt(x, z) - 0.3;
    build.add('plain', new THREE.BoxGeometry(size, crest - base, size).translate(x, (base + crest) / 2, z), color);
  };
  const built = createGrid(8); // wall lengths already standing, so two streets do not build two
  for (const road of area.roads) {
    const rand = seeded(road.index + 300);
    const line = marks(road.points, 4);
    const main = road.rank >= MAIN;
    const offset = road.half + (main ? PAVEMENT + 0.3 : 0.45);
    for (const side of [-1, 1]) {
      const at = (m, out = 0) => [m.x + m.rx * side * (offset + out), m.z + m.rz * side * (offset + out)];
      const clear = ([x, z]) => !town.taken(x, z, 0.35) && net.clear(x, z, 0.2)
        && net.clear(x, z, PAVEMENT, (s) => s.road === road || s.road.rank < MAIN);
      const known = [];
      const fits = (i) => {
        const m = line[i], n = line[i + 1];
        if (!n || i < 0) return false;
        if (known[i] !== undefined) return known[i];
        const p = at(m), q = at(n), mid = mix(p, q, 0.5);
        const behind = { x: (m.x + n.x) / 2, z: (m.z + n.z) / 2, rx: m.rx, rz: m.rz };
        return (known[i] = !shut.some((ring) => inside(ring, mid[0], mid[1]))
          && !built.at(mid[0], mid[1]).some((o) => o.road !== road && Math.hypot(o.x - mid[0], o.z - mid[1]) < 2.2)
          && clear(p) && clear(mid) && clear(q)
          // On a main road a wall only closes a gap: it hides no house front.
          && (!main || green.some((ring) => inside(ring, mid[0], mid[1]))
            || [0.8, 1.6, 2.4].every((out) => !town.taken(...at(behind, out), 0))));
      };
      // Every few lengths the wall is another house's: its own colour, height and kind.
      let color = '#d8c6a3', tall = 2.25, railed = false;
      let last = null; // the length built just before: its direction, top, thickness, colour
      for (let i = 0; i + 1 < line.length; i++) {
        if (i % 3 === 0) {
          color = ['#d8c6a3', '#cfc0ac', '#e4ddcf', '#b9a88a', '#c9b7a0'][Math.floor(rand(0, 5))];
          tall = [1.8, 2.25, 2.5][Math.floor(rand(0, 3))];
          railed = rand() < 0.25;
        }
        // A single length standing on its own would look like a slab, so it needs a neighbour.
        const before = fits(i - 1), after = fits(i + 1);
        if (!fits(i) || !(before || after)) { last = null; continue; }
        const p = at(line[i]), q = at(line[i + 1]), mid = mix(p, q, 0.5);
        built.add({ road, x: mid[0], z: mid[1] }, mid[0] - 2.5, mid[1] - 2.5, mid[0] + 2.5, mid[1] + 2.5);
        const a = groundAt(p[0], p[1]), b = groundAt(q[0], q[1]);
        const low = Math.min(a, b), high = Math.max(a, b); // level, stepping down a slope
        const lawn = green.some((ring) => inside(ring, mid[0], mid[1]));
        const open = lawn || railed; // a low wall with railings, so the grass and the houses show
        const long = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        const dir = [(q[0] - p[0]) / long, (q[1] - p[1]) / long], back = [-dir[0], -dir[1]];
        const coped = !open && !town.lite;
        const here = {
          dir: back,
          thick: open ? 0.3 : 0.24,
          // The top of the solid part, and how high a pillar beside it should reach.
          top: high + (open ? 0.55 : tall + (coped ? 0.12 : 0)),
          crest: lawn ? 0 : high + (railed ? 1.6 : tall + 0.25),
          color: lawn ? '#cabd9f' : color,
        };
        const crest = Math.max(last?.crest ?? 0, here.crest);
        if (crest && (!before || i % 3 === 0)) pillar(p, open && !(last && last.thick < 0.3) ? 0.36 : 0.42, crest, '#cab690');
        else if (!last) cap(p, dir, low - 0.3, here.top, here.thick, here.color);
        else if (here.top > last.top + 0.02) cap(p, dir, last.top, here.top, here.thick, here.color);
        else if (last.top > here.top + 0.02) cap(p, last.dir, here.top, last.top, last.thick, last.color);
        if (!after) {
          if (here.crest) pillar(q, open ? 0.36 : 0.42, here.crest, '#cab690');
          else cap(q, back, low - 0.3, here.top, here.thick, here.color);
        }
        last = here;

        if (open) {
          faces(p, q, low - 0.3, here.top, here.thick, here.color);
          top(p, q, here.top, here.thick, lawn ? '#cabd9f' : '#bba883');
          faces(p, q, high + 1.35, high + 1.42, 0.05, '#3b434f');
          for (let k = 0; k < 5; k++) faces(mix(p, q, k / 5 + 0.1), mix(p, q, k / 5 + 0.114), high + 0.55, high + 1.35, 0.04, '#3b434f');
          continue;
        }
        const wall = (from, to) => { // the faces run up behind the coping, so no sky shows under it
          faces(from, to, low - 0.3, here.top, 0.24, color);
          if (coped) faces(from, to, high + tall, here.top, 0.34, '#bba883');
          top(from, to, here.top, coped ? 0.34 : 0.24, '#bba883');
        };
        if (i % 4 !== 2) { wall(p, q); continue; }
        // A metal gate, with a little wall either side.
        const [left, right] = [mix(p, q, 0.14), mix(p, q, 0.86)];
        const paint = GATES[Math.floor(rand(0, GATES.length))];
        wall(p, left);
        wall(right, q);
        cap(left, back, low - 0.3, here.top, 0.24, color);
        cap(right, dir, low - 0.3, here.top, 0.24, color);
        faces(left, right, low - 0.1, high + 2.05, 0.1, paint);
        top(left, right, high + 2.05, 0.1, paint);
        for (const k of [0.33, 0.5, 0.67]) faces(mix(p, q, k - 0.008), mix(p, q, k + 0.008), low - 0.1, high + 2.05, 0.14, '#c9b98e');
      }
    }
  }

  // ---- poles, cables, lamps and flags ----
  const cable = (a, b, sag) => {
    for (let i = 0; i < 6; i++)
      for (const t of [i / 6, (i + 1) / 6])
        wires.push(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t);
  };
  const free = (road, x, z) => !town.taken(x, z, 0.15) && net.clear(x, z, 0.1) && net.clear(x, z, 1, others(road));
  const placed = createGrid(30);
  const lonely = (x, z, apart) => placed.at(x, z).every((p) => Math.hypot(p[0] - x, p[1] - z) > apart);
  const keepApart = (x, z) => placed.add([x, z], x - 30, z - 30, x + 30, z + 30);
  for (const road of area.roads) {
    const rand = seeded(road.index + 600);
    const main = road.rank >= MAIN;
    const line = marks(road.points, 6);
    const every = main ? 6 : 7; // marks, so 36 or 42 m
    let last = null;
    for (let i = 1; i < line.length; i += every) {
      const m = line[i];
      const out = -(road.half + (main ? PAVEMENT - 0.15 : 0.3));
      const [x, y, z] = beside(m, out, 0);
      if (!free(road, x, z) || !lonely(x, z, 14)) { last = null; continue; }
      keepApart(x, z);
      post(x, z, 7.2, 0.1, 0.16, '#b4aea2');
      build.add('plain', new THREE.BoxGeometry(1.2, 0.1, 0.1).rotateY(Math.atan2(-m.rz, m.rx)).translate(x, y + 6.95, z), '#6d6a63');
      const tops = [[-0.55, 7], [-0.15, 7], [0.2, 7], [0.5, 7], [-0.1, 6.4], [0.1, 6.1]].slice(0, main ? 6 : 3);
      const spots = tops.map(([side, h]) => [x + m.rx * side, y + h, z + m.rz * side]);
      if (last) spots.forEach((p, k) => cable(last[k], p, rand(0.25, 0.75)));
      last = spots;
      const house = town.wallNear(x - m.rx * 4 + m.tx * rand(-6, 6), z - m.rz * 4 + m.tz * rand(-6, 6), 9); // a wire to a house
      if (house) cable([x, y + 6.4, z], [house.x, Math.min(house.top, y + 5.5), house.z], rand(0.15, 0.5));
    }
    if (!main) continue;
    for (let i = 4, n = 0; i < line.length; i += every, n++) { // street lamps on the other side
      const m = line[i];
      const [x, y, z] = beside(m, road.half + 1.65, 0);
      if (!free(road, x, z) || !lonely(x, z, 14)) continue;
      keepApart(x, z);
      post(x, z, 6.6, 0.055, 0.08, '#59616b');
      const turn = Math.atan2(-m.rz, m.rx);
      const arm = (w, h, d, out, up, color) => build.add('plain', new THREE.BoxGeometry(w, h, d).rotateY(turn)
        .translate(x - m.rx * out, y + up, z - m.rz * out), color);
      arm(1.7, 0.08, 0.08, 0.8, 6.55, '#59616b');
      arm(0.5, 0.16, 0.26, 1.65, 6.48, '#3f454d');
      arm(0.34, 0.04, 0.18, 1.65, 6.39, '#f7f0cf');
      if (n % 2 === 0 && road.name?.[0] === 'Nawroz Road')
        flag(new THREE.Vector3(x + m.rx * 0.09, y + 4.3, z + m.rz * 0.09), new THREE.Vector3(m.rx, 0, m.rz), new THREE.Vector3(-m.tx, 0, -m.tz));
    }
  }

  // ---- the street's name where it starts from a junction ----
  const signs = createGrid(40);
  for (const road of area.roads) {
    if (road.sign < 0) continue;
    for (const points of [road.points, [...road.points].reverse()]) {
      const [x0, z0] = points[0];
      const meets = net.at(x0, z0).some((s) => s.road.sign !== road.sign && toSegment(s.ax, s.az, s.bx, s.bz, x0, z0).d < 0.5);
      if (!meets) continue;
      const line = marks(points, 1);
      const m = line[Math.min(line.length - 1, Math.round(road.half + 4))];
      const [x, y, z] = beside(m, road.half + 0.4, 0);
      if (!free(road, x, z) || signs.at(x, z).some((s) => s.sign === road.sign && Math.hypot(s.x - x, s.z - z) < 40)) continue;
      signs.add({ sign: road.sign, x, z }, x - 40, z - 40, x + 40, z + 40);
      post(x, z, 2.5, 0.035, 0.035, '#8c9096');
      for (const way of [1, -1]) // read from both sides
        face('street', x - m.tx * 0.04 * way, y + 2.45, z - m.tz * 0.04 * way, -m.tx * way, -m.tz * way, 1.2, 0.375, '#ffffff', signCell(road.sign, area.names.length));
    }
  }

  return { wires };
}
