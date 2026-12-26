import { BIKE, ROAD } from './config.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const EDGE = ROAD.halfWidth - 0.4;

export function newBike(street, s = 8, offset = 1.8) {
  const p = street.at(s, offset);
  return { x: p.x, z: p.z, s, offset, heading: Math.atan2(-p.tx, -p.tz) + 0, speed: 0, steer: 0 };
}

// Road slope in the direction the bike faces: positive is uphill.
export function slopeAhead(bike, street) {
  const here = street.locate(bike.x, bike.z, bike.s);
  return here.grade * (-Math.sin(bike.heading) * here.tx - Math.cos(bike.heading) * here.tz);
}

// Heading 0 looks towards -z. Positive steer and heading turn left.
export function stepBike(bike, input, dt, street) {
  let speed = bike.speed;
  if (speed > 0 || input.pedal) { // no rolling away from a standstill
    if (input.pedal && speed < BIKE.topSpeed) speed = Math.min(BIKE.topSpeed, speed + BIKE.pedalAccel * dt);
    speed -= ((input.brake ? BIKE.brakeDecel : BIKE.drag) + 9.81 * slopeAhead(bike, street)) * dt;
    speed = clamp(speed, 0, BIKE.downhillSpeed);
  }

  const reach = BIKE.maxSteer / (1 + speed * speed * BIKE.steerSpeedFade);
  const steer = bike.steer + (input.steer * reach - bike.steer) * Math.min(1, BIKE.steerResponse * dt);
  const heading = bike.heading + (speed / BIKE.wheelbase) * Math.tan(steer) * dt;

  let x = bike.x - Math.sin(heading) * speed * dt;
  let z = bike.z - Math.cos(heading) * speed * dt;
  const here = street.locate(x, z, bike.s);
  const s = clamp(here.s, 1, street.length - 1);
  const offset = clamp(here.offset, -EDGE, EDGE);
  if (s !== here.s || offset !== here.offset) {
    ({ x, z } = street.at(s, offset));
    if (speed > BIKE.barrierSpeed) speed = Math.max(BIKE.barrierSpeed, speed - BIKE.barrierDecel * dt);
  }

  return { x, z, s, offset, heading, speed, steer };
}
