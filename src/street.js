// The street is a line of [x, height, z] points, `step` metres apart.
// s = distance along it; offset = sideways distance, positive to the right when riding from the start.
export function createStreet(points, step) {
  const last = points.length - 2;
  const length = (points.length - 1) * step;

  const segment = (i) => {
    const a = points[i], b = points[i + 1];
    const size = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const tx = (b[0] - a[0]) / size, tz = (b[2] - a[2]) / size;
    return { a, b, size, tx, tz, rx: -tz, rz: tx };
  };

  // Also works a little beyond both ends, continuing straight and level.
  function at(s, offset = 0) {
    const i = Math.max(0, Math.min(last, Math.floor(s / step)));
    const g = segment(i);
    const t = s / step - i;
    const along = t * g.size;
    const y = g.a[1] + (g.b[1] - g.a[1]) * Math.max(0, Math.min(1, t));
    return { x: g.a[0] + g.tx * along + g.rx * offset, y, z: g.a[2] + g.tz * along + g.rz * offset, tx: g.tx, tz: g.tz };
  }

  // Nearest place on the street, searched around the previous distance `hint`.
  function locate(x, z, hint) {
    const mid = Math.floor(hint / step);
    let best;
    for (let i = Math.max(0, mid - 10); i <= Math.min(last, mid + 10); i++) {
      const g = segment(i);
      const dx = x - g.a[0], dz = z - g.a[2];
      const t = Math.max(0, Math.min(1, (dx * g.tx + dz * g.tz) / g.size));
      const dist = Math.hypot(dx - g.tx * t * g.size, dz - g.tz * t * g.size);
      if (!best || dist < best.dist) {
        best = { dist, s: (i + t) * step, offset: dx * g.rx + dz * g.rz, tx: g.tx, tz: g.tz, grade: (g.b[1] - g.a[1]) / g.size };
      }
    }
    return best;
  }

  return { length, step, at, locate };
}
