// Cars drive on the right. `direction` is +1 away from the start of the street, -1 towards it.
export const LANE = 1.6;       // distance of a car's centre from the middle line
export const KERB_SIDE = 3.1;  // where the bike starts: cars can pass it here
export const RUN_OFF = 150;    // cars drive this far past each end before coming round again

export function createCars(length, perDirection = 4) {
  const span = length + 2 * RUN_OFF;
  return [1, -1].flatMap((direction) =>
    Array.from({ length: perDirection }, (_, i) => {
      const s = -RUN_OFF + ((i + (direction > 0 ? 0.3 : 0.8)) * span) / perDirection;
      const cruise = 6 + ((i * 7 + (direction > 0 ? 0 : 3)) % 5) * 0.5;
      return { s, direction, offset: direction * LANE, speed: cruise, cruise, waiting: false };
    }));
}

const inPath = (car, bike) => Math.abs(bike.offset - car.offset) < 1.3;

// Moves the cars. Each one slows for the car ahead, and for a bike in its way.
export function stepCars(cars, bike, dt, length) {
  for (const car of cars) {
    let room = Infinity;
    for (const other of cars) {
      const ahead = (other.s - car.s) * car.direction;
      if (other !== car && other.direction === car.direction && ahead > 0) room = Math.min(room, ahead - 7);
    }
    const toBike = (bike.s - car.s) * car.direction;
    const blocked = inPath(car, bike) && toBike > 0 && toBike - 4.5 < room;
    if (blocked) room = toBike - 4.5;
    car.waiting = blocked && car.speed < 1;

    const target = Math.min(car.cruise, Math.sqrt(10 * Math.max(0, room)));
    car.speed = target < car.speed ? Math.max(target, car.speed - 9 * dt) : Math.min(target, car.speed + 2.5 * dt);
    car.s += car.direction * car.speed * dt;

    const end = car.direction > 0 ? length + RUN_OFF : -RUN_OFF;
    const entry = car.direction > 0 ? -RUN_OFF : length + RUN_OFF;
    if ((car.s - end) * car.direction > 0) {
      const busy = cars.some((o) => o !== car && o.direction === car.direction && Math.abs(o.s - entry) < 8);
      if (busy) { car.s = end; car.speed = 0; } else car.s = entry;
    }
  }
}

export const hitsCar = (cars, bike) =>
  cars.some((car) => Math.abs(car.s - bike.s) < 2.6 && Math.abs(car.offset - bike.offset) < 1.15);
