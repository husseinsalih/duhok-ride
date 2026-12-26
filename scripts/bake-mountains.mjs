// Bakes the land around the town from real heights: one sheet from the edge of the town's
// ground out to 6.8 km, worn a little by simulated rain (hydraulic erosion), then coloured
// with rock layers and oak scrub and lit by the ride's morning sun. Past the streets that
// are really built, the low ground is speckled with roofs, which are made up.
// Writes src/assets/mountains.json (the shape) and .jpg (the colours; uses macOS `sips` to
// pack it). Needs data-raw/area/dem.bin from scripts/prepare-area.py. Run it again after
// that, or after moving the sun:
//   node scripts/bake-mountains.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import * as THREE from 'three';
import { SUN_DIRECTION, SUN_COLOR, SUN_STRENGTH } from '../src/sky.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file));
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const shorts = (bytes) => new Int16Array(Uint8Array.from(bytes).buffer);

// ---- the real heights, a square grid 15 m apart, in metres above the ride's start ----
const meta = JSON.parse(read('data-raw/area/dem.json'));
const N = meta.across, S = meta.step, C = meta.centre;
const GX = C[0] - meta.reach, GZ = C[1] - meta.reach;
const dem = Float32Array.from(shorts(read('data-raw/area/dem.bin')), (v) => v / 10);
const sample = (grid, x, z) => {
  const u = clamp((x - GX) / S, 0, N - 1.001), w = clamp((z - GZ) / S, 0, N - 1.001);
  const i = Math.floor(u), j = Math.floor(w), k = j * N + i;
  return mix(mix(grid[k], grid[k + 1], u - i), mix(grid[k + N], grid[k + N + 1], u - i), w - j);
};

// ---- where the town's own ground ends ----
const near = JSON.parse(read('src/area.json')).heights;
const nearHeights = shorts(Buffer.from(near.cm, 'base64'));
const rect = [near.x0, near.z0, near.x0 + (near.nx - 1) * near.step, near.z0 + (near.nz - 1) * near.step];
const corners = [[rect[0], rect[1]], [rect[2], rect[1]], [rect[2], rect[3]], [rect[0], rect[3]]];
const groundAt = (x, z) => { // the town's ground, only ever asked about along its edge
  const u = clamp((x - near.x0) / near.step, 0, near.nx - 1.001), w = clamp((z - near.z0) / near.step, 0, near.nz - 1.001);
  const i = Math.floor(u), j = Math.floor(w), k = j * near.nx + i;
  return mix(mix(nearHeights[k], nearHeights[k + 1], u - i), mix(nearHeights[k + near.nx], nearHeights[k + near.nx + 1], u - i), w - j) / 100;
};
const beyond = (x, z) => Math.hypot(Math.max(rect[0] - x, 0, x - rect[2]), Math.max(rect[1] - z, 0, z - rect[3]));

// ---- the sheet: columns leave the four sides and run outwards, rows lie closer near in ----
const OUTER = 6800, BEND = 3.5, ACROSS = 512, ROWS = 96;
const spread = (v) => (Math.exp(BEND * v) - 1) / (Math.exp(BEND) - 1); // the share of the way out
function ray(u) { // u: 0..1 round the edge, side by side
  const side = Math.floor(u * 4) % 4, f = u * 4 - Math.floor(u * 4);
  const [a, b] = [corners[side], corners[(side + 1) % 4]];
  const from = [mix(a[0], b[0], f), mix(a[1], b[1], f)];
  const reach = Math.hypot(from[0] - C[0], from[1] - C[1]);
  const k = OUTER / reach;
  return { from, to: [C[0] + (from[0] - C[0]) * k, C[1] + (from[1] - C[1]) * k], length: OUTER - reach, edge: groundAt(...from) };
}
// The spot a share `v` of the way out along a ray, and how far from the edge that is.
const spot = (r, v) => {
  const f = spread(v);
  return [mix(r.from[0], r.to[0], f), mix(r.from[1], r.to[1], f), r.length * f];
};

// ---- noise ----
let seed = 977;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const PERM = Array.from({ length: 512 }, () => Math.floor(random() * 256));
const lattice = (i, j) => PERM[(PERM[i & 255] + j) & 255] / 127.5 - 1;
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  return mix(mix(lattice(i, j), lattice(i + 1, j), u), mix(lattice(i, j + 1), lattice(i + 1, j + 1), u), v);
}
function fbm(x, y, octaves = 5) {
  let sum = 0, size = 0.5;
  for (let o = 0; o < octaves; o++, size *= 0.5) { sum += size * noise(x, y); x = x * 2.03 + 17.3; y = y * 2.03 + 5.1; }
  return sum;
}
function ridged(x, y) { // sharp crests between soft hollows, 0..1
  let sum = 0, size = 0.5, last = 1;
  for (let o = 0; o < 3; o++, size *= 0.5) {
    const n = (1 - Math.abs(noise(x, y))) ** 2;
    sum += n * size * last;
    last = n;
    x = x * 2.1 + 31.7;
    y = y * 2.1 + 9.2;
  }
  return clamp(sum * 1.25);
}

// ---- rain: each drop runs downhill, taking soil where it is fast and leaving it where it slows ----
function erode(grid, drops) {
  const brush = [];
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) if (Math.hypot(x, y) < 2.5) brush.push([y * N + x, 2.5 - Math.hypot(x, y)]);
  const total = brush.reduce((sum, b) => sum + b[1], 0);
  const UNIT = 750; // so a slope from one square to the next reads as the usual settings expect
  const h = Float32Array.from(grid, (v) => v / UNIT);
  const level = (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), k = j * N + i;
    return mix(mix(h[k], h[k + 1], x - i), mix(h[k + N], h[k + N + 1], x - i), y - j);
  };
  for (let n = 0; n < drops; n++) {
    let x = 3 + random() * (N - 7), y = 3 + random() * (N - 7), dx = 0, dy = 0, speed = 1, water = 1, load = 0;
    for (let life = 0; life < 30; life++) {
      const i = Math.floor(x), j = Math.floor(y), k = j * N + i, fx = x - i, fy = y - j;
      const a = h[k], b = h[k + 1], c = h[k + N], d = h[k + N + 1];
      const old = mix(mix(a, b, fx), mix(c, d, fx), fy);
      dx = dx * 0.06 - mix(b - a, d - c, fy) * 0.94;
      dy = dy * 0.06 - mix(c - a, d - b, fx) * 0.94;
      const size = Math.hypot(dx, dy);
      if (size < 1e-7) break;
      dx /= size;
      dy /= size;
      x += dx;
      y += dy;
      if (x < 3 || y < 3 || x > N - 4 || y > N - 4) break;
      const fall = level(x, y) - old;
      const room = Math.max(-fall * speed * water * 5, 0.008);
      if (load > room || fall > 0) {
        const drop = fall > 0 ? Math.min(fall, load) : (load - room) * 0.25;
        load -= drop;
        h[k] += drop * (1 - fx) * (1 - fy);
        h[k + 1] += drop * fx * (1 - fy);
        h[k + N] += drop * (1 - fx) * fy;
        h[k + N + 1] += drop * fx * fy;
      } else {
        const take = Math.min((room - load) * 0.35, -fall);
        for (const [offset, w] of brush) h[k + offset] -= (take * w) / total;
        load += take;
      }
      speed = Math.sqrt(Math.max(0, speed * speed - fall * 6));
      water *= 0.985;
    }
  }
  return h.map((v) => v * UNIT);
}

// The measured skyline stays: rain moves no spot more than a few metres, and the ground by
// the town's edge not at all.
const worn = erode(dem, 900000);
const land = new Float32Array(N * N); // what is drawn
const rough = new Float32Array(N * N); // the same with rocky detail, only for shading
for (let j = 0; j < N; j++)
  for (let i = 0; i < N; i++) {
    const k = j * N + i, x = GX + i * S, z = GZ + j * S;
    land[k] = dem[k] + clamp(worn[k] - dem[k], -4, 4) * smooth(0, 150, beyond(x, z));
    const slope = Math.hypot(sample(dem, x + 30, z) - sample(dem, x - 30, z), sample(dem, x, z + 30) - sample(dem, x, z - 30)) / 60;
    rough[k] = land[k] + (ridged(x / 110, z / 110) - 0.5) * 14 * smooth(0.18, 0.55, slope);
  }
// Height of the sheet at a spot on a ray: it starts level with the town's ground.
const height = (r, x, z, d) => r.edge + (sample(land, x, z) - r.edge) * smooth(0, 80, d);

// ---- colour and light ----
const linear = (hex) => new THREE.Color(hex).toArray();
const blend = (a, b, t) => a.map((v, k) => mix(v, b[k], t));
const soil = linear('#ab9c7e'), grass = linear('#ab9a5e'), scrub = linear('#4f5730');
const rock = linear('#b9aa91'), shade = linear('#857461'), shale = linear('#a2815f');
const roofs = ['#d9d2c3', '#c9bba4', '#b7735a', '#97989c', '#e8e3d8'].map(linear);
const street = linear('#6f6b67'), green = linear('#55602f');
const sun = linear(SUN_COLOR).map((v) => (v * SUN_STRENGTH) / Math.PI);
const sky = [0.36, 0.43, 0.6], bounce = linear('#a3825f'); // what the sky and ground throw back (see sky.js)
const flat = Math.hypot(SUN_DIRECTION.x, SUN_DIRECTION.z);
const towards = [SUN_DIRECTION.x / flat, SUN_DIRECTION.z / flat], climb = SUN_DIRECTION.y / flat;
const lit = (albedo, normalY, facing, open) => albedo.map((v, k) =>
  v * (sun[k] * facing + mix(bounce[k], sky[k], 0.5 + 0.5 * normalY) * open));
const bare = lit(soil, 1, SUN_DIRECTION.y, 1); // flat open ground, lit

// The town carries on past what is built: small roofs between streets, on the low flat ground.
// Each quarter lays its streets its own way, so the grid turns with where we are.
function quarter(x, z) {
  const turn = 0.5 + 0.9 * noise(x / 620 + 4, z / 620);
  const rx = x * Math.cos(turn) - z * Math.sin(turn), rz = x * Math.sin(turn) + z * Math.cos(turn);
  const wx = rx + 30 * noise(rz / 240, 3), wz = rz + 30 * noise(rx / 210, 8);
  const along = (v, every) => ((v % every) + every) % every; // metres past the last street
  return { turn, wx, wz, across: along(wx, 76), down: along(wz, 118) };
}
// Close round the square, houses stand on the ground as shapes, so none are painted there.
const square = JSON.parse(read('src/area.json')).square;
const past = (x, z) => Math.hypot(Math.max(square[0] - x, 0, x - square[2]), Math.max(square[1] - z, 0, z - square[3]));
const HOUSES = 450; // metres past the square that get those shapes
function town(x, z, albedo, amount) {
  if (amount <= 0) return albedo;
  const { wx, wz, across, down } = quarter(x, z);
  if (across < 8 || down < 8) return blend(albedo, street, amount * 0.6);
  if (past(x, z) < HOUSES) return albedo;
  const a = Math.floor(wx / 14 + noise(wz / 40, 2)), b = Math.floor(wz / 16);
  const pick = lattice(a, b);
  if (pick < -0.05) return blend(albedo, roofs[Math.floor((lattice(b + 91, a + 17) + 1) * 2.5) % roofs.length], amount * 0.85);
  return pick > 0.75 ? blend(albedo, green, amount * 0.85) : albedo;
}

const W = 3072, H = 256;
const pixels = Buffer.alloc(W * H * 3);
const bytes = (v) => Math.round(255 * clamp(v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
const at = (px, pz) => sample(rough, px, pz);
for (let i = 0; i < W; i++) {
  const r = ray((i + 0.5) / W);
  for (let t = 0; t < H; t++) {
    const [x, z, d] = spot(r, (t + 0.5) / H);
    const y = height(r, x, z, d);
    const here = at(x, z);
    const normal = new THREE.Vector3(at(x - 12, z) - at(x + 12, z), 24, at(x, z - 12) - at(x, z + 12)).normalize();

    // In a mountain's shadow?
    let over = 0;
    for (let s = 10; s < 2500 && over < 4; s = s * 1.14 + 5)
      over = Math.max(over, at(x + towards[0] * s, z + towards[1] * s) - (here + 1 + climb * s));
    // How much of the sky can this spot see?
    let hidden = 0;
    for (let k = 0; k < 8; k++) {
      let steep = 0;
      for (const far of [30, 90, 270])
        steep = Math.max(steep, (at(x + Math.cos(k * 0.785) * far, z + Math.sin(k * 0.785) * far) - here) / far);
      hidden += steep / Math.hypot(1, steep) / 8;
    }

    const steepness = 1 - normal.y;
    const wobble = fbm(x / 90, z / 90, 4);
    const layer = ((y + 0.07 * x + 12 * wobble) / 23) % 1;
    const band = (layer + 1) % 1;
    const stone = band < 0.2 ? shade : band < 0.3 ? shale : blend(rock, shade, clamp(0.3 + noise(x / 16, y / 7) * 0.5));
    let albedo = blend(soil, grass, smooth(-0.15, 0.25, fbm(x / 160 + 9, z / 160, 3)));
    // Oaks dot the slopes, thickest in the gullies and on the sides that face north.
    const damp = hidden * 1.4 + Math.max(0, -normal.z) * 0.35 + fbm(x / 130, z / 130 + 7, 3) * 0.7;
    if (noise(x / 9, z / 9) * 0.6 + noise(x / 23, z / 23) * 0.4 + damp * 0.6 > 0.56 && steepness < 0.3 && y > 45)
      albedo = scrub;
    albedo = blend(albedo, stone, smooth(0.07, 0.19, steepness + noise(x / 27, z / 27) * 0.05) * smooth(45, 110, y));
    albedo = albedo.map((v) => v * (1 + 0.14 * noise(x / 6, z / 6)));
    const built = smooth(2900, 1900, Math.hypot(x - C[0], z - C[1])) * smooth(95, 60, y) * smooth(0.05, 0.02, steepness);
    albedo = town(x, z, albedo, built);

    const facing = Math.max(0, normal.dot(SUN_DIRECTION)) * (1 - smooth(-0.5, 3.5, over));
    const colour = blend(bare, lit(albedo, normal.y, facing, 1 - 0.75 * hidden), smooth(5, 70, d)); // no seam at the edge
    pixels.set(colour.map(bytes), ((H - 1 - t) * W + i) * 3); // the edge is the bottom row
  }
}

// ---- save ----
function png(width, height_, rgb) {
  const rows = Buffer.alloc((width * 3 + 1) * height_); // each row starts with its filter: none
  for (let y = 0; y < height_; y++) rgb.copy(rows, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  const chunk = (type, body) => {
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, 'latin1');
    body.copy(out, 8);
    out.writeUInt32BE(zlib.crc32(out.subarray(4, body.length + 8)), body.length + 8);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height_, 4);
  head.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const assets = path.join(root, 'src/assets');
const raw = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mountains-')), 'colours.png');
fs.writeFileSync(raw, png(W, H, pixels));
execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '84', raw, '--out', path.join(assets, 'mountains.jpg')], { stdio: 'ignore' });

// ---- houses round the square: plain shapes, all made up ----
// Streets carried on past the edge keep their room.
const ways = JSON.parse(read('src/area.json')).roads.flatMap(({ points, half, rank }) => {
  const end = (i, j) => {
    const [ax, az, bx, bz] = [points[i], points[i + 1], points[j], points[j + 1]];
    const long = Math.hypot(ax - bx, az - bz) || 1;
    return past(ax, az) > 0 || ax < square[0] + 2 || ax > square[2] - 2 || az < square[1] + 2 || az > square[3] - 2
      // A main road stays open a long way; a small street only where it is drawn.
      ? [{ x: ax, z: az, dx: (ax - bx) / long, dz: (az - bz) / long, half, far: rank >= 2 ? HOUSES + 100 : 115 }] : [];
  };
  return [...end(0, 2), ...end(points.length - 2, points.length - 4)];
});
const clearOfStreets = (x, z) => ways.every((w) => {
  const along = (x - w.x) * w.dx + (z - w.z) * w.dz;
  return along < -10 || along > w.far || Math.abs((x - w.x) * w.dz - (z - w.z) * w.dx) > w.half + 8;
});
const blocks = [];
for (let gz = square[1] - HOUSES; gz < square[3] + HOUSES; gz += 18)
  for (let gx = square[0] - HOUSES; gx < square[2] + HOUSES; gx += 18) {
    const x = gx + random() * 6, z = gz + random() * 6;
    const out = past(x, z);
    const { turn, across, down } = quarter(x, z);
    const [w, h, d, colour, keep] = [9 + random() * 4, 6 + random() * random() * 7, 9 + random() * 4, Math.floor(random() * 6), random()];
    if (out < 9 || out > HOUSES || keep > 0.8 || across < 14 || across > 70 || down < 14 || down > 112 || !clearOfStreets(x, z)) continue;
    const slope = Math.hypot(sample(land, x + 10, z) - sample(land, x - 10, z), sample(land, x, z + 10) - sample(land, x, z - 10)) / 20;
    const y = mix(groundAt(x, z), sample(land, x, z), smooth(0, 80, beyond(x, z)));
    if (slope > 0.2 || y > 95) continue;
    blocks.push(...[x, z, y, w, h, d].map((v) => Math.round(v * 10)), Math.round(turn * 1000), colour);
  }

// The mesh needs far fewer samples than the colours. Heights are in decimetres.
const mesh = new Int16Array((ROWS + 1) * ACROSS);
let top = 0;
for (let i = 0; i < ACROSS; i++) {
  const r = ray(i / ACROSS);
  for (let j = 0; j <= ROWS; j++) {
    const [x, z, d] = spot(r, j / ROWS);
    const y = height(r, x, z, d);
    top = Math.max(top, y);
    mesh[j * ACROSS + i] = Math.round(y * 10);
  }
}
fs.writeFileSync(path.join(assets, 'mountains.json'), `${JSON.stringify({
  centre: C, rect, outer: OUTER, bend: BEND, across: ACROSS, rows: ROWS,
  heights: Buffer.from(mesh.buffer).toString('base64'),
  blocks: Buffer.from(Int16Array.from(blocks).buffer).toString('base64'), // 8 numbers each
})}\n`);

// Does the sun clear the real skyline, seen from the start and the corners of the town?
const skyline = [[0, 0], [0, -700], [900, -700], [900, 100], [0, 100]].map(([x, z]) => {
  let angle = 0;
  for (let s = 100; s < 6500; s += 25)
    angle = Math.max(angle, Math.atan2(sample(dem, x + towards[0] * s, z + towards[1] * s) - sample(dem, x, z) - 2, s));
  return +((angle * 180) / Math.PI).toFixed(1);
});
console.log({
  houses: blocks.length / 8, top: Math.round(top), sunElevation: +((Math.atan(climb) * 180) / Math.PI).toFixed(1),
  sunBearing: Math.round(((Math.atan2(towards[0], -towards[1]) * 180) / Math.PI + 360) % 360), skyline,
  jpg: fs.statSync(path.join(assets, 'mountains.jpg')).size, json: fs.statSync(path.join(assets, 'mountains.json')).size,
});
