import * as THREE from 'three';
import { BIKE } from './config.js';
import { newBike, stepBike } from './bike.js';
import { createInput } from './input.js';
import { buildWorld, buildHandlebars } from './world.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
buildWorld(scene);

const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 900);
camera.rotation.order = 'YXZ';
const rig = new THREE.Group(); // follows the bike; holds camera and handlebars
const bars = buildHandlebars();
bars.position.set(0, BIKE.eyeHeight - 0.45, -0.6);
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

let bike = newBike();
let lean = 0;
let travelled = 0;
const read = createInput(() => { bike = newBike(); });
const hud = document.getElementById('speed');
const timer = new THREE.Timer();
timer.connect(document); // no time jump after a hidden tab

renderer.setAnimationLoop(() => {
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.05);
  bike = stepBike(bike, read(), dt);
  travelled += bike.speed * dt;

  const trueLean = Math.atan((bike.speed ** 2 * Math.tan(bike.steer)) / (BIKE.wheelbase * 9.81));
  const target = THREE.MathUtils.clamp(trueLean * BIKE.lean, -BIKE.maxLean, BIKE.maxLean);
  lean += (target - lean) * Math.min(1, 5 * dt);

  rig.position.set(bike.x, 0, bike.z);
  rig.rotation.y = bike.heading;
  camera.position.y = BIKE.eyeHeight + Math.sin(travelled * 2.5) * BIKE.bob * (bike.speed / BIKE.topSpeed);
  camera.rotation.set(-0.12, 0, lean);
  bars.rotation.set(0, bike.steer, lean * 0.3);
  hud.textContent = `${Math.round(bike.speed * 3.6)} km/h`;
  renderer.render(scene, camera);

  if (import.meta.env.DEV) window.__ride = { ...bike, lean };
});
