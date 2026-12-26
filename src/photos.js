// Textures cut from Wikimedia Commons photos of Duhok. Credits: public/credits.html.
import * as THREE from 'three';
import ridgeUrl from './assets/ridge.jpg';
import salmonUrl from './assets/wall-salmon.jpg';
import stoneUrl from './assets/wall-stone.jpg';
import whiteUrl from './assets/wall-white.jpg';

// `tile` is how wide one copy is, in metres, when a storey is 2.6 m tall.
export const WALLS = [
  { url: salmonUrl, tile: 12, color: '#dcb491' },
  { url: stoneUrl, tile: 4.5, color: '#d6b596' },
  { url: whiteUrl, tile: 5, color: '#e9dcc6' },
];

const texture = (t) => {
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
};
export const wallTexture = (url) => texture(new THREE.TextureLoader().load(url));

// The skyline, traced on the panorama (in the pixels of the 2576 px wide preview).
const RIDGE = [[400,430],[480,390],[580,372],[720,366],[840,375],[975,378],[1085,360],[1130,372],[1230,357],[1280,372],[1330,360],[1390,385],[1440,380],[1520,395],[1640,398],[1720,412],[1810,408],[1900,415],[2010,432],[2060,440],[2100,420],[2200,390],[2300,384],[2400,392],[2480,396],[2576,400]];

// A ring of mountains: the panorama with its sky cut away, mirrored so the seams match.
export function addMountains(scene, center, bottom) {
  new THREE.ImageLoader().load(ridgeUrl, (image) => {
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const g = canvas.getContext('2d');
    const k = image.width / 2176;
    g.beginPath();
    g.moveTo(0, image.height);
    for (const [x, y] of RIDGE) g.lineTo((x - 400) * k, (y - 345) * k);
    g.lineTo(image.width, image.height);
    g.clip();
    g.drawImage(image, 0, 0);

    const map = texture(new THREE.CanvasTexture(canvas));
    map.wrapS = THREE.MirroredRepeatWrapping;
    map.repeat.x = 2;
    const height = 130;
    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(600, 600, height, 64, 1, true),
      new THREE.MeshBasicMaterial({ map, side: THREE.BackSide, alphaTest: 0.5, fog: false }),
    );
    ring.position.set(center.x, bottom + height / 2, center.z);
    scene.add(ring);
  });
}
