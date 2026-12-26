import { BIKE } from './config.js';
import { CAR } from './area.js';

export const MARGIN = 0.4; // the bike's middle stays this far inside the asphalt
const SLIP = 1.5; // how fast a bike that meets the end of a parked car slides round it, m/s

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a)); // the same direction, within half a turn

export const newBike = (x, z, heading) => ({ x, z, heading, speed: 0, steer: 0, end: false });

// Road slope in the direction the bike faces: positive is uphill.
export function slopeAhead(bike, area) {
  const dx = -Math.sin(bike.heading), dz = -Math.cos(bike.heading);
  return (area.groundAt(bike.x + dx, bike.z + dz) - area.groundAt(bike.x - dx, bike.z - dz)) / 2;
}

// Heading 0 looks towards -z. Positive steer and heading turn left.
export function stepBike(bike, input, dt, area) {
  let speed = bike.speed;
  if (speed > 0 || input.pedal) { // no rolling away from a standstill
    if (input.pedal && speed < BIKE.topSpeed) speed = Math.min(BIKE.topSpeed, speed + BIKE.pedalAccel * dt);
    speed -= ((input.brake ? BIKE.brakeDecel : BIKE.drag) + 9.81 * slopeAhead(bike, area)) * dt;
    speed = clamp(speed, 0, BIKE.downhillSpeed);
  }

  const reach = BIKE.maxSteer / (1 + speed * speed * BIKE.steerSpeedFade);
  const steer = bike.steer + (input.steer * reach - bike.steer) * Math.min(1, BIKE.steerResponse * dt);
  let heading = bike.heading + (speed / BIKE.wheelbase) * Math.tan(steer) * dt;

  let x = bike.x - Math.sin(heading) * speed * dt;
  let z = bike.z - Math.cos(heading) * speed * dt;
  const edge = area.keep(x, z, MARGIN);
  if (edge) {
    ({ x, z } = edge);
    if (speed > BIKE.barrierSpeed) speed = Math.max(BIKE.barrierSpeed, speed - BIKE.barrierDecel * dt);
    // Scraping at a shallow angle, the bike is guided along the street, unless the rider
    // is steering the other way.
    let turn = angle(Math.atan2(-edge.tx, -edge.tz) - heading);
    if (Math.abs(turn) > Math.PI / 2) turn -= Math.sign(turn) * Math.PI; // either way along it
    if (speed > 0 && Math.abs(turn) < 1.2 && input.steer * turn >= 0)
      heading += clamp(turn, -BIKE.guide * dt, BIKE.guide * dt);
  }

  // A parked car is scraped along like a kerb, towards the middle of the street.
  const hit = area.parked?.(x, z);
  if (hit) {
    const { car, along, across } = hit;
    const past = CAR.long - Math.abs(along), deep = CAR.wide - across;
    if (deep <= past) { // brushing its side
      x += car.side[0] * deep;
      z += car.side[1] * deep;
    } else { // into one end: stay off it, and slip sideways until past the corner
      const back = Math.sign(along || 1) * past, aside = Math.min(deep, SLIP * dt);
      x += car.ahead[0] * back + car.side[0] * aside;
      z += car.ahead[1] * back + car.side[1] * aside;
    }
    if (speed > BIKE.barrierSpeed) speed = Math.max(BIKE.barrierSpeed, speed - BIKE.barrierDecel * dt);
  }
  // Where the ride ends, a bike that is not being pedalled comes to rest, even downhill.
  if (edge?.end && !input.pedal) speed = Math.max(0, speed - BIKE.brakeDecel * dt);

  // `end` says the ride goes no further this way, and stays so while standing there.
  return { x, z, heading, speed, steer, end: edge ? edge.end : speed === 0 && bike.end };
}
