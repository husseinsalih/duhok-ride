// All the "feel" numbers live here. Units: metres, seconds, radians.
export const BIKE = {
  topSpeed: 7,          // fastest you can pedal, ~25 km/h
  downhillSpeed: 10,    // fastest you can roll downhill
  pedalAccel: 2.2,
  drag: 0.5,            // slowing while coasting
  brakeDecel: 5,
  wheelbase: 1.1,
  maxSteer: 0.6,        // handlebar angle when nearly stopped
  steerSpeedFade: 0.13, // higher = less steering at speed (grows with speed squared)
  steerResponse: 6,     // how fast the handlebar follows the keys
  barrierSpeed: 2,      // speed while scraping a kerb or barrier
  barrierDecel: 12,     // how hard a scrape slows you down to that
  guide: 1.5,           // how fast a scraping bike is turned along the street
  eyeHeight: 1.6,
  lean: 0.5,            // share of the true lean angle shown by the camera
  maxLean: 0.18,
  bob: 0.015,
};
