import { BIKE, LIMITS } from './config.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const newBike = () => ({ x: 1.8, z: 0, heading: 0, speed: 0, steer: 0 });

// Heading 0 looks towards -z. Positive steer and heading turn left.
export function stepBike(bike, input, dt) {
  let speed = bike.speed;
  if (input.pedal && speed < BIKE.topSpeed) speed += BIKE.pedalAccel * dt;
  speed -= (input.brake ? BIKE.brakeDecel : BIKE.drag) * dt;
  speed = clamp(speed, 0, BIKE.topSpeed);

  const reach = BIKE.maxSteer / (1 + speed * speed * BIKE.steerSpeedFade);
  const steer = bike.steer + (input.steer * reach - bike.steer) * Math.min(1, BIKE.steerResponse * dt);
  const heading = bike.heading + (speed / BIKE.wheelbase) * Math.tan(steer) * dt;

  const nx = bike.x - Math.sin(heading) * speed * dt;
  const nz = bike.z - Math.cos(heading) * speed * dt;
  const x = clamp(nx, -LIMITS.x, LIMITS.x);
  const z = clamp(nz, LIMITS.zMin, LIMITS.zMax);
  if ((x !== nx || z !== nz) && speed > BIKE.barrierSpeed)
    speed = Math.max(BIKE.barrierSpeed, speed - BIKE.barrierDecel * dt);

  return { x, z, heading, speed, steer };
}
