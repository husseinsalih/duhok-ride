import * as THREE from 'three';
import { BIKE } from './config.js';
import { newBike, stepBike, slopeAhead, MARGIN } from './bike.js';
import { loadArea, createParked, ROAD_LIFT } from './area.js';
import data from './area.json';
import { createRoute, createCars, stepCars, hitsCar, createWalkers, stepWalkers } from './traffic.js';
import { createActors } from './actors.js';
import { EN, KU, STREET_NAME } from './text.js';
import { createSound } from './sound.js';
import { createInput } from './input.js';
import { buildWorld, buildHandlebars } from './world.js';
import { installHaze, fadeShadowEdges, createEnvironment } from './sky.js';
import { createPost } from './post.js';

const $ = (id) => document.getElementById(id);
const phone = navigator.maxTouchPoints > 0; // phones get a lighter picture

// The title card first, as building the town takes a moment.
$('heading').textContent = EN.title;
$('kurdish').textContent = STREET_NAME[0];
$('intro').textContent = EN.intro;
$('controls').textContent = phone ? EN.touch : EN.keys;
$('go').textContent = EN.loading;
await new Promise((done) => setTimeout(done, 30));

installHaze(); // both before any material is made into a shader
fadeShadowEdges();
const renderer = new THREE.WebGLRenderer({ antialias: phone }); // computers smooth edges in post.js
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.autoUpdate = !phone; // phones redraw the sun's shadows only every few metres
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.environment = createEnvironment(renderer); // the sky lights every surface
const area = loadArea(data);
const world = buildWorld(scene, area, { lite: phone });
area.parked = createParked(world.parking, area.net); // the bike cannot ride through them

const camera = new THREE.PerspectiveCamera(70, 1, 0.3, 9000); // far enough for the mountains
camera.rotation.order = 'YXZ';
const rig = new THREE.Group(); // follows the bike; holds camera and handlebars
const bars = buildHandlebars();
bars.position.set(0, BIKE.eyeHeight - 0.45, -0.6);
rig.rotation.order = 'YXZ';
rig.add(camera, bars);
scene.add(rig);
const post = phone ? null : createPost(renderer, scene, camera);

let budget = 4.5e6; // the most pixels to draw; lowered if the computer cannot keep up
const resize = () => {
  const { clientWidth: w, clientHeight: h } = renderer.domElement; // the CSS size
  renderer.setPixelRatio(Math.min(devicePixelRatio, phone ? 1.5 : 2, Math.sqrt(budget / (w * h || 1))));
  renderer.setSize(w, h, false);
  post?.setSize();
  camera.aspect = w / h;
  camera.fov = camera.aspect < 1 ? 90 : 70; // upright phones need a wider view
  camera.updateProjectionMatrix();
};
new ResizeObserver(resize).observe(renderer.domElement); // also catches phone rotation
resize();

const spawn = () => newBike(...area.start);
// Back on the bike on the nearest street, by the right-hand kerb and facing much the same way.
const respawn = (from) => {
  const { segment, x, z } = area.net.nearest(from.x, from.z);
  let { tx, tz } = segment;
  if (-Math.sin(from.heading) * tx - Math.cos(from.heading) * tz < 0) [tx, tz] = [-tx, -tz];
  const out = Math.max(0, Math.min(3.1, segment.half - MARGIN - 0.2));
  return newBike(x - tz * out, z + tx * out, Math.atan2(-tx, -tz));
};

const routes = area.routes.map((route) => createRoute(route, area));
const cars = createCars(routes, phone ? 260 : 170);
let bike = spawn();
const walkers = createWalkers(routes, phone ? 24 : 40, bike);
const drawActors = createActors(scene, area, cars.length, walkers.length, { casts: !phone });
world.surround(bike.x, bike.z, Infinity); // the surroundings of the start, all at once
const sound = createSound($('mute'));
const message = $('message');
const street = $('street');
let crashed = 0; // seconds left before getting back on the bike
let riding = false; // false while the title card is up

$('go').textContent = `${EN.start} · ${KU.start}`;
$('go').disabled = false;

// From the starting spot.
function begin() {
  riding = true;
  bike = spawn();
  crashed = 0;
  $('screen').hidden = true;
}
$('go').addEventListener('click', () => { $('go').blur(); begin(); });
addEventListener('keydown', (e) => {
  if ((e.code === 'Enter' || e.code === 'Space') && !riding && !e.repeat && e.target.tagName !== 'A') {
    e.preventDefault();
    begin();
  }
});
let pitch = 0;
let lean = 0;
let travelled = 0;
const read = createInput(() => { if (riding) begin(); });
const hud = $('speed');
const timer = new THREE.Timer();
timer.connect(document); // no time jump after a hidden tab

const drawFrame = post ? () => post.render() : () => renderer.render(scene, camera);

let behind = 0; // seconds spent lately under some 28 frames a second
function frame() {
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.05);
  behind = dt > 0.036 ? behind + dt : Math.max(0, behind - dt);
  if (behind > 2 && budget > 1.2e6) { // after two slow seconds, halve the pixels
    budget /= 2;
    behind = 0;
    resize();
  }
  const input = riding ? read() : { pedal: false, brake: false, steer: 0 };
  if (crashed > 0) {
    crashed -= dt;
    if (crashed <= 0) bike = respawn(bike);
  } else if (riding) {
    bike = stepBike(bike, input, dt, area);
  }
  world.animate(dt);
  stepCars(cars, bike, dt);
  stepWalkers(walkers, routes, bike, dt);
  if (riding && crashed <= 0 && hitsCar(cars, bike)) {
    crashed = 1.2;
    bike = { ...bike, speed: 0 };
    sound.crash();
  }
  // Where the streets or the map end, say what to do.
  const text = crashed > 0 ? EN.crash : riding && bike.end ? EN.turn : '';
  if (message.textContent !== text) message.textContent = text;
  drawActors(cars, walkers);
  sound.update(dt, {
    speed: bike.speed,
    pedal: input.pedal,
    nearestCar: Math.min(...cars.map((c) => (c.hidden ? Infinity : Math.hypot(c.x - bike.x, c.z - bike.z)))),
    carWaiting: riding && cars.some((c) => c.waiting),
  });
  travelled += bike.speed * dt;

  const trueLean = Math.atan((bike.speed ** 2 * Math.tan(bike.steer)) / (BIKE.wheelbase * 9.81));
  const target = THREE.MathUtils.clamp(trueLean * BIKE.lean, -BIKE.maxLean, BIKE.maxLean);
  lean += (target - lean) * Math.min(1, 5 * dt);

  pitch += (Math.atan(slopeAhead(bike, area)) - pitch) * Math.min(1, 4 * dt);
  rig.position.set(bike.x, area.groundAt(bike.x, bike.z) + ROAD_LIFT, bike.z);
  rig.rotation.set(pitch, bike.heading, 0);
  if (world.follow(bike.x, rig.position.y, bike.z, bike.heading)) renderer.shadowMap.needsUpdate = true;
  camera.position.y = BIKE.eyeHeight + Math.sin(travelled * 2.5) * BIKE.bob * (bike.speed / BIKE.topSpeed);
  camera.rotation.set(-0.12, 0, lean);
  bars.rotation.set(0, bike.steer, lean * 0.3);
  hud.textContent = `${Math.round(bike.speed * 3.6)} km/h`;
  // The name of the street under the wheels.
  const name = area.net.nearest(bike.x, bike.z)?.segment.road.name;
  const label = name ? [name[1], name[0]].filter(Boolean).join('\n') : ''; // Kurdish, then English
  if (street.textContent !== label) street.textContent = label;
  drawFrame();

  if (import.meta.env.DEV) window.__ride = { ...bike, lean, pitch, set: (next) => { bike = { ...bike, ...next }; }, cars, walkers, sound: sound.state() };
}
renderer.setAnimationLoop(frame);
