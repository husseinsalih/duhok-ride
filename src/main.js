import * as THREE from 'three';
import { BIKE } from './config.js';
import { newBike, stepBike, slopeAhead } from './bike.js';
import { createStreet } from './street.js';
import data from './street-data.json';
import { createCars, stepCars, hitsCar, KERB_SIDE } from './traffic.js';
import { createActors, createMarker } from './actors.js';
import { newRound, stepRound, nextCustomer, score } from './game.js';
import { EN, KU } from './text.js';
import { createSound } from './sound.js';
import { createInput } from './input.js';
import { buildWorld, buildHandlebars } from './world.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const street = createStreet(data.points, data.step);
buildWorld(scene, street, data.junctions);

const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 900);
camera.rotation.order = 'YXZ';
const rig = new THREE.Group(); // follows the bike; holds camera and handlebars
const bars = buildHandlebars();
bars.position.set(0, BIKE.eyeHeight - 0.45, -0.6);
rig.rotation.order = 'YXZ';
rig.add(camera, bars);
scene.add(rig);

const resize = () => {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const { clientWidth: w, clientHeight: h } = renderer.domElement; // the CSS size
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = camera.aspect < 1 ? 90 : 70; // upright phones need a wider view
  camera.updateProjectionMatrix();
};
new ResizeObserver(resize).observe(renderer.domElement); // also catches phone rotation
resize();

const spawn = (s = 8, direction = 1) => {
  const b = newBike(street, s, direction * KERB_SIDE);
  if (direction < 0) b.heading += Math.PI;
  return b;
};
const cars = createCars(street.length);
const drawActors = createActors(scene, street, cars.length);
const sound = createSound(document.getElementById('mute'));
const message = document.getElementById('message');
let crashed = 0; // seconds left before getting back on the bike
let bike = spawn();

const $ = (id) => document.getElementById(id);
const drawMarker = createMarker(scene, street);
let round = newRound(data.junctions);
let toast = 0; // seconds the "Delivered!" message stays up

function showScreen() {
  const { phase } = round;
  $('screen').hidden = phase === 'riding';
  if (phase === 'riding') return;
  const ready = phase === 'ready';
  $('heading').textContent = ready ? EN.title : EN[phase];
  $('kurdish').textContent = ready ? KU.title : KU[phase];
  $('intro').textContent = ready ? EN.intro : EN.result(round.done, round.customers.length, score(round));
  $('controls').textContent = navigator.maxTouchPoints > 0 ? EN.touch : EN.keys;
  $('go').textContent = `${ready ? EN.start : EN.again} · ${ready ? KU.start : KU.again}`;
}

// A fresh round from the starting spot.
function begin() {
  round = { ...newRound(data.junctions), phase: 'riding' };
  bike = spawn();
  crashed = toast = 0;
  message.textContent = '';
  showScreen();
}
$('go').addEventListener('click', () => { $('go').blur(); begin(); });
addEventListener('keydown', (e) => {
  if ((e.code === 'Enter' || e.code === 'Space') && round.phase !== 'riding' && !e.repeat && e.target.tagName !== 'A') {
    e.preventDefault();
    begin();
  }
});
showScreen();
let pitch = 0;
let lean = 0;
let travelled = 0;
const read = createInput(() => { if (round.phase !== 'ready') begin(); });
const hud = document.getElementById('speed');
const timer = new THREE.Timer();
timer.connect(document); // no time jump after a hidden tab

renderer.setAnimationLoop(() => {
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.05);
  const riding = round.phase === 'riding';
  const input = riding ? read() : { pedal: false, brake: false, steer: 0 };
  if (!riding) {
    bike = { ...bike, speed: 0 };
  } else if (crashed > 0) {
    crashed -= dt;
    if (crashed <= 0) { // back on the bike, by the kerb and facing the same way
      const here = street.at(bike.s);
      bike = spawn(bike.s, -Math.sin(bike.heading) * here.tx - Math.cos(bike.heading) * here.tz < 0 ? -1 : 1);
      message.textContent = '';
    }
  } else {
    bike = stepBike(bike, input, dt, street);
  }
  stepCars(cars, bike, dt, street.length);
  if (riding && crashed <= 0 && hitsCar(cars, bike)) {
    round = { ...round, crashes: round.crashes + 1 };
    toast = 0;
    crashed = 1.2;
    bike = { ...bike, speed: 0 };
    message.textContent = EN.crash;
    sound.crash();
  }
  const before = round;
  round = stepRound(round, bike, dt, crashed > 0);
  if (round.done > before.done) {
    toast = 1.5;
    message.textContent = EN.delivered;
  }
  if (toast > 0 && (toast -= dt) <= 0 && crashed <= 0) message.textContent = '';
  if (round.phase !== before.phase) {
    message.textContent = '';
    showScreen();
  }
  drawActors(cars, dt);
  const customer = nextCustomer(round);
  drawMarker(customer);
  if (round.phase === 'riding') {
    const here = street.at(bike.s);
    const facing = -Math.sin(bike.heading) * here.tx - Math.cos(bike.heading) * here.tz < 0 ? -1 : 1;
    $('status').textContent = EN.status(Math.ceil(round.time), round.done, round.customers.length);
    $('next').textContent = EN.next(Math.round(Math.abs(customer.s - bike.s)), (customer.s - bike.s) * facing > 0, customer.side * facing > 0);
  } else {
    $('status').textContent = $('next').textContent = '';
  }
  sound.update(dt, {
    speed: bike.speed,
    pedal: input.pedal,
    nearestCar: Math.min(...cars.map((c) => Math.abs(c.s - bike.s))),
    carWaiting: riding && cars.some((c) => c.waiting),
  });
  travelled += bike.speed * dt;

  const trueLean = Math.atan((bike.speed ** 2 * Math.tan(bike.steer)) / (BIKE.wheelbase * 9.81));
  const target = THREE.MathUtils.clamp(trueLean * BIKE.lean, -BIKE.maxLean, BIKE.maxLean);
  lean += (target - lean) * Math.min(1, 5 * dt);

  pitch += (Math.atan(slopeAhead(bike, street)) - pitch) * Math.min(1, 4 * dt);
  rig.position.set(bike.x, street.at(bike.s).y, bike.z);
  rig.rotation.set(pitch, bike.heading, 0);
  camera.position.y = BIKE.eyeHeight + Math.sin(travelled * 2.5) * BIKE.bob * (bike.speed / BIKE.topSpeed);
  camera.rotation.set(-0.12, 0, lean);
  bars.rotation.set(0, bike.steer, lean * 0.3);
  hud.textContent = `${Math.round(bike.speed * 3.6)} km/h`;
  renderer.render(scene, camera);

  if (import.meta.env.DEV) window.__ride = { ...bike, lean, pitch, teleport: (s, back) => { bike = spawn(s, back ? -1 : 1); }, set: (next) => { bike = { ...bike, ...next }; }, cars, sound: sound.state(), round };
});
