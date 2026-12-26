// The bread delivery: stop by each customer in turn before time runs out.
export const TIME_LIMIT = 100; // seconds; a steady rider needs about 70
const REACH = 4;          // how close along the street counts, metres
const KERB = 2;           // how far towards their side you must be
const STOPPED = 1.5;      // metres per second

// side: +1 is on the right when riding out from the start, -1 on the left.
const CUSTOMERS = [[90, 1], [170, 1], [250, -1], [340, 1], [440, 1]];

// Moves a customer along until they are not standing in a side street.
function clearOfJunctions(s, side, junctions) {
  while (junctions.some(([at, on]) => on === side && Math.abs(at - s) < 9)) s += 2;
  return s;
}

export const newRound = (junctions) => ({
  phase: 'ready', // ready, riding, won, lost
  time: TIME_LIMIT,
  done: 0,
  crashes: 0,
  customers: CUSTOMERS.map(([s, side]) => ({ s: clearOfJunctions(s, side, junctions), side })),
});

export const nextCustomer = (round) => round.customers[round.done];

export function stepRound(round, bike, dt, crashing) {
  if (round.phase !== 'riding') return round;
  const time = Math.max(0, round.time - dt);
  const c = nextCustomer(round);
  const delivered = !crashing && Math.abs(bike.s - c.s) < REACH && bike.offset * c.side > KERB && bike.speed < STOPPED;
  const done = round.done + (delivered ? 1 : 0);
  const phase = done === round.customers.length ? 'won' : time === 0 ? 'lost' : 'riding';
  return { ...round, time, done, phase };
}

export const score = (round) =>
  Math.max(0, round.done * 100 + (round.phase === 'won' ? Math.round(round.time) * 5 : 0) - round.crashes * 50);
