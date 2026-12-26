// Every texture here is drawn in code. Public footage of Duhok was used only to see
// what things look like; no part of it is copied.
import * as THREE from 'three';

let seed = 11;
const rand = (lo = 0, hi = 1) => lo + ((seed = (seed * 16807) % 2147483647) / 2147483647) * (hi - lo);
const pick = (list) => list[Math.floor(rand(0, list.length))];

function canvas(width, height) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return [c, c.getContext('2d')];
}

function toTexture(c) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

const rect = (g, color, x, y, w, h) => { g.fillStyle = color; g.fillRect(x, y, w, h); };

// How glossy each part of a sheet is, kept in a second sheet: three.js reads roughness from
// green and metalness from blue. While a sheet is drawn, its glass and metal are noted here.
const FINISH = {
  stone: 'rgb(255,232,0)', plaster: 'rgb(255,215,0)', cladding: 'rgb(255,105,120)', paint: 'rgb(255,225,0)',
  glass: 'rgb(255,14,150)', shopGlass: 'rgb(255,12,45)', metal: 'rgb(255,85,190)', gloss: 'rgb(255,95,0)', matte: 'rgb(255,215,0)',
};
let marks = null;
function mark(g, kind, x, y, w, h) {
  if (!marks) return;
  const { a, d, e, f } = g.getTransform();
  marks.push([kind, a * x + e, d * y + f, a * w, d * h]);
}
function withFinish(width, height, base, draw) {
  marks = [];
  const texture = draw();
  const [c, g] = canvas(width, height);
  rect(g, FINISH[base], 0, 0, width, height);
  for (const [kind, x, y, w, h] of marks) rect(g, FINISH[kind], x, y, w, h);
  marks = null;
  const finish = new THREE.CanvasTexture(c);
  finish.wrapS = finish.wrapT = texture.wrapS;
  finish.anisotropy = 4;
  texture.userData.finish = finish;
  return texture;
}

// Bumps worked out from a drawing: darker parts (cracks, mortar, window holes) sit lower.
export function relief(texture, strength, scale = 1) {
  const width = texture.image.width * scale, height = texture.image.height * scale;
  const [c, g] = canvas(width, height);
  g.drawImage(texture.image, 0, 0, width, height);
  const source = g.getImageData(0, 0, width, height).data;
  const level = new Float32Array(width * height);
  for (let i = 0; i < level.length; i++)
    level[i] = (source[i * 4] * 0.3 + source[i * 4 + 1] * 0.59 + source[i * 4 + 2] * 0.11) / 255;
  const out = g.createImageData(width, height);
  const at = (x, y) => level[((y + height) % height) * width + ((x + width) % width)];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const nx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const ny = (at(x, y + 1) - at(x, y - 1)) * strength; // the sheet's up is the canvas's down
      const size = Math.sqrt(nx * nx + ny * ny + 1), i = (y * width + x) * 4;
      out.data[i] = (nx / size) * 127.5 + 127.5;
      out.data[i + 1] = (ny / size) * 127.5 + 127.5;
      out.data[i + 2] = (1 / size) * 127.5 + 127.5;
      out.data[i + 3] = 255;
    }
  g.putImageData(out, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = texture.wrapS;
  t.anisotropy = 8;
  return t;
}

// Soft random patches that repeat without a seam, for grime: broad in red, fine in green,
// and speckled in blue.
export function noise() {
  const size = 256;
  const lattice = (cells) => {
    const grid = Array.from({ length: cells * cells }, () => rand());
    const smooth = (t) => t * t * (3 - 2 * t);
    return (x, y) => {
      const fx = (x / size) * cells, fy = (y / size) * cells;
      const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = smooth(fx - x0), ty = smooth(fy - y0);
      const v = (i, j) => grid[((y0 + j) % cells) * cells + ((x0 + i) % cells)];
      return (v(0, 0) * (1 - tx) + v(1, 0) * tx) * (1 - ty) + (v(0, 1) * (1 - tx) + v(1, 1) * tx) * ty;
    };
  };
  const layered = (a, b, c) => {
    const layers = [lattice(a), lattice(b), lattice(c)];
    return (x, y) => 255 * (0.55 * layers[0](x, y) + 0.3 * layers[1](x, y) + 0.15 * layers[2](x, y));
  };
  const red = layered(4, 12, 40), green = layered(8, 24, 80), blue = layered(32, 64, 128);
  const [c, g] = canvas(size, size);
  const image = g.createImageData(size, size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      image.data[i] = red(x, y);
      image.data[i + 1] = green(x, y);
      image.data[i + 2] = blue(x, y);
      image.data[i + 3] = 255;
    }
  g.putImageData(image, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Small random dots stop flat colours looking like plastic.
function speckle(g, w, h, count, colors, size = 2.4) {
  for (let i = 0; i < count; i++) {
    const s = rand(0.6, size);
    rect(g, pick(colors), rand(0, w), rand(0, h), s, s);
  }
}

function blotch(g, color, x, y, rx, ry) {
  g.fillStyle = color;
  g.beginPath();
  g.ellipse(x, y, rx, ry, rand(0, 3), 0, 7);
  g.fill();
}

// 8 m across the road, 16 m along it, fine enough to stay sharp under the front wheel.
export function asphalt() {
  const [c, g] = canvas(1024, 2048);
  rect(g, '#5f6064', 0, 0, 1024, 2048);
  speckle(g, 1024, 2048, 90000, ['#696a6e', '#56575b', '#65666a', '#505155', '#727175'], 2.6);
  speckle(g, 1024, 2048, 2500, ['#85847f', '#424347'], 3.4); // the odd pale stone
  g.scale(2, 2); // the rest is laid out on a 512 x 1024 plan
  for (const x of [0.21, 0.39, 0.61, 0.79]) { // where the tyres run
    const band = g.createLinearGradient(x * 512 - 28, 0, x * 512 + 28, 0);
    band.addColorStop(0, 'rgba(25,25,28,0)');
    band.addColorStop(0.5, 'rgba(25,25,28,0.2)');
    band.addColorStop(1, 'rgba(25,25,28,0)');
    rect(g, band, x * 512 - 28, 0, 56, 1024);
  }
  for (const [x, y, w, h] of [[60, 90, 90, 70], [330, 560, 70, 150]]) // old repairs
    rect(g, 'rgba(30,31,35,0.16)', x, y, w, h);
  g.strokeStyle = 'rgba(32,32,35,0.38)';
  for (let i = 0; i < 9; i++) { // cracks
    let x = rand(0, 512), y = rand(0, 860);
    g.lineWidth = rand(0.5, 1.1);
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 14; k++) g.lineTo((x += rand(-9, 9)), (y += rand(2, 12)));
    g.stroke();
  }
  const texture = toTexture(c);
  const [f, h] = canvas(256, 512);
  rect(h, 'rgb(255,226,0)', 0, 0, 256, 512);
  for (const x of [0.21, 0.39, 0.61, 0.79]) {
    const band = h.createLinearGradient(x * 256 - 16, 0, x * 256 + 16, 0);
    band.addColorStop(0, 'rgba(255,182,0,0)');
    band.addColorStop(0.5, 'rgba(255,182,0,1)');
    band.addColorStop(1, 'rgba(255,182,0,0)');
    rect(h, band, x * 256 - 16, 0, 32, 512);
  }
  speckle(h, 256, 512, 2500, ['rgb(255,200,0)', 'rgb(255,245,0)'], 2);
  texture.userData.finish = new THREE.CanvasTexture(f);
  texture.userData.finish.wrapS = texture.userData.finish.wrapT = THREE.RepeatWrapping;
  return texture;
}

// 4 m square of 40 cm paving tiles.
export function paving() {
  const [c, g] = canvas(512, 512);
  rect(g, '#8f897d', 0, 0, 512, 512);
  const tile = 51.2;
  for (let row = 0; row < 10; row++)
    for (let col = 0; col < 10; col++)
      rect(g, pick(['#cbc5b9', '#c0bab0', '#d3cec3', '#c6bcad', '#b9b5ac']), col * tile + 1.5, row * tile + 1.5, tile - 3, tile - 3);
  speckle(g, 512, 512, 9000, ['rgba(80,74,64,0.35)', 'rgba(255,255,250,0.4)']);
  for (let i = 0; i < 16; i++) blotch(g, 'rgba(96,82,64,0.12)', rand(0, 512), rand(0, 512), rand(8, 32), rand(6, 22));
  return toTexture(c);
}

// Rows of windows for the far houses: white, to take each house's colour. The top left
// corner stays clear, for the roofs.
export function farWindows() {
  const [c, g] = canvas(64, 64);
  rect(g, '#ffffff', 0, 0, 64, 64);
  for (const y of [9, 28, 47]) for (const x of [7, 21, 35, 49]) rect(g, '#5a5f68', x, y, 8, 10);
  return toTexture(c);
}

export function dirt() {
  const [c, g] = canvas(256, 256);
  rect(g, '#b5a586', 0, 0, 256, 256);
  speckle(g, 256, 256, 6000, ['#9b8a6b', '#c7b89a', '#8c7c61', '#bfb093'], 3.2);
  return toTexture(c);
}

function glass(g, x, y, w, h) {
  mark(g, 'glass', x, y, w, h);
  const sky = g.createLinearGradient(x, y, x, y + h);
  sky.addColorStop(0, '#8ba3b8');
  sky.addColorStop(0.45, '#52687a');
  sky.addColorStop(1, '#27323d');
  rect(g, sky, x, y, w, h);
  g.fillStyle = 'rgba(255,255,255,0.1)'; // reflection
  g.beginPath();
  g.moveTo(x, y + h * 0.7);
  g.lineTo(x + w * 0.55, y);
  g.lineTo(x + w * 0.85, y);
  g.lineTo(x, y + h);
  g.fill();
}

// A framed window with a curtain, a sill and the shadow under it.
function pane(g, x, y, w, h, frame = '#f4f0e7') {
  rect(g, 'rgba(40,30,20,0.28)', x - 6, y + h + 14, w + 24, 12);
  rect(g, frame, x - 10, y - 10, w + 20, h + 20);
  rect(g, 'rgba(40,30,20,0.35)', x - 3, y - 3, w + 6, h + 6);
  glass(g, x, y, w, h);
  const cloth = pick(['rgba(216,198,170,0.7)', 'rgba(146,92,80,0.6)', 'rgba(232,232,226,0.65)']);
  const drawn = w * rand(0.18, 0.4);
  rect(g, cloth, x, y, drawn, h);
  mark(g, 'matte', x, y, drawn, h);
  mark(g, 'matte', x + w / 2 - 4, y, 8, h);
  mark(g, 'matte', x, y + h * 0.3 - 4, w, 8);
  g.strokeStyle = frame;
  g.lineWidth = 7;
  g.beginPath();
  g.moveTo(x + w / 2, y);
  g.lineTo(x + w / 2, y + h);
  g.moveTo(x, y + h * 0.3);
  g.lineTo(x + w, y + h * 0.3);
  g.stroke();
  rect(g, '#ded8ca', x - 18, y + h + 6, w + 36, 10);
}

// The three wall textures are one storey tall and one 3.2 m bay wide. They are pale,
// so each building can tint them its own colour.
export const stoneWall = () => withFinish(512, 512, 'stone', () => {
  const [c, g] = canvas(512, 512);
  rect(g, '#cfc8bb', 0, 0, 512, 512); // mortar
  for (let row = 0; row < 16; row++)
    for (let x = row % 2 ? -32 : 0; x < 512; x += 64)
      rect(g, pick(['#eee9de', '#e5ded0', '#f5f1e8', '#dcd4c4', '#e9e0ce']), x + 2, row * 32 + 2, 60, 28);
  speckle(g, 512, 512, 8000, ['rgba(120,108,90,0.25)', 'rgba(255,255,255,0.35)'], 3);
  rect(g, '#d8d1c1', 0, 490, 512, 22); // the band between floors
  rect(g, 'rgba(40,30,20,0.22)', 0, 484, 512, 6);
  rect(g, '#d8d1c1', 118, 74, 276, 24); // lintel
  rect(g, 'rgba(40,30,20,0.2)', 118, 98, 276, 5);
  pane(g, 140, 112, 232, 280);
  return toTexture(c);
});

export const plasterWall = () => withFinish(512, 512, 'plaster', () => {
  const [c, g] = canvas(512, 512);
  rect(g, '#eeebe4', 0, 0, 512, 512);
  speckle(g, 512, 512, 9000, ['rgba(140,128,110,0.16)', 'rgba(255,255,255,0.45)'], 3);
  for (let i = 0; i < 14; i++) rect(g, 'rgba(110,98,82,0.07)', rand(0, 500), rand(0, 220), rand(4, 16), rand(90, 290)); // rain streaks
  rect(g, '#d6d0c3', 0, 488, 512, 24);
  rect(g, 'rgba(40,30,20,0.2)', 0, 482, 512, 6);
  pane(g, 66, 100, 150, 340); // balcony door
  pane(g, 302, 122, 150, 200);
  return toTexture(c);
});

// Glass between aluminium cladding panels, as on newer commercial buildings.
export const glassWall = () => withFinish(512, 512, 'cladding', () => {
  const [c, g] = canvas(512, 512);
  rect(g, '#dfe2e4', 0, 0, 512, 512);
  speckle(g, 512, 512, 2500, ['rgba(120,128,136,0.18)', 'rgba(255,255,255,0.4)']);
  g.strokeStyle = '#a7adb3';
  g.lineWidth = 3;
  for (let x = 0; x <= 512; x += 128) { g.strokeRect(x, 0, 128, 92); g.strokeRect(x, 420, 128, 92); }
  for (let x = 0; x < 512; x += 128) {
    rect(g, '#596068', x, 100, 128, 312);
    glass(g, x + 6, 106, 116, 92);
    glass(g, x + 6, 206, 116, 200);
  }
  rect(g, 'rgba(30,30,35,0.25)', 0, 412, 512, 10);
  return toTexture(c);
});

// Shop fronts on one sheet, 2 across. Each is about 5 m by 3 m.
export const shopFronts = (signs) => withFinish(1024, Math.ceil(signs.length / 2) * 256, 'paint', () => {
  const [c, g] = canvas(1024, Math.ceil(signs.length / 2) * 256);
  const products = ['#c0392b', '#2e86c1', '#28b463', '#f4d03f', '#e67e22', '#ecf0f1', '#8e44ad'];

  const oval = (color, x, y, rx, ry) => {
    g.fillStyle = color;
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, 7);
    g.fill();
  };
  // What shows behind the glass. Windows run from y 96 to 246.
  const shelves = (x, w) => {
    for (const shelf of [142, 190, 238]) {
      rect(g, '#6e5a45', x, shelf, w, 5);
      for (let px = x + 6; px < x + w - 18; px += rand(15, 25)) {
        const h = rand(14, 34);
        rect(g, pick(products), px, shelf - h, rand(9, 15), h);
      }
    }
  };
  const trays = (colors, rx, ry) => (x, w) => {
    for (const shelf of [152, 196, 240]) {
      rect(g, '#8a6a43', x + 6, shelf - 4, w - 12, 8);
      for (let px = x + 10 + rx; px < x + w - 10 - rx * 2; px += rx * 2 + 3)
        for (let row = 0; row < 2; row++) {
          const cx = px + row * rx, cy = shelf - 4 - ry - row * ry * 1.3;
          oval('rgba(40,22,8,0.45)', cx + 1, cy + 2, rx, ry);
          oval(pick(colors), cx, cy, rx, ry);
        }
    }
  };
  const dining = (x, w) => {
    const warm = g.createLinearGradient(0, 96, 0, 246);
    warm.addColorStop(0, '#d39a58');
    warm.addColorStop(1, '#5c3826');
    rect(g, warm, x, 96, w, 150);
    for (let px = x + 52; px < x + w - 40; px += 104) {
      rect(g, '#2b201a', px - 1, 96, 3, 24); // hanging lamp
      oval('rgba(255,226,150,0.3)', px, 138, 34, 16);
      g.fillStyle = '#ffe2a0';
      g.beginPath();
      g.arc(px, 132, 15, Math.PI, 0);
      g.fill();
      rect(g, '#eee3cb', px - 30, 196, 60, 8); // table and two chairs
      rect(g, '#3c2a1e', px - 3, 204, 6, 42);
      for (const d of [-1, 1]) {
        rect(g, '#2a1d16', px + d * 42 - 3, 174, 7, 72);
        rect(g, '#2a1d16', px + d * 36 - 9, 214, 18, 7);
      }
      rect(g, '#b8402f', px - 12, 182, 11, 14); // pot and glass
      rect(g, '#d9a441', px + 8, 186, 7, 10);
    }
  };
  const phones = (x, w) => {
    rect(g, '#e8edf2', x + 8, 106, w - 16, 132);
    for (let row = 0; row < 3; row++)
      for (let px = x + 20; px < x + w - 32; px += 28) {
        rect(g, '#1d2026', px, 114 + row * 42, 18, 33);
        rect(g, pick(['#3f7fd0', '#2fb5a8', '#8a63c9', '#e0873f', '#39414d']), px + 2, 117 + row * 42, 14, 26);
      }
  };
  const clothes = (x, w) => {
    rect(g, '#ddd4c5', x, 96, w, 150);
    rect(g, '#8f8576', x, 232, w, 14);
    rect(g, '#55504a', x + 6, 116, w - 12, 4); // rail
    for (let px = x + 28; px < x + w - 24; px += 44) {
      g.strokeStyle = '#55504a'; // hanger
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(px - 15, 130);
      g.lineTo(px, 119);
      g.lineTo(px + 15, 130);
      g.stroke();
      const long = rand() < 0.45;
      const h = long ? rand(86, 102) : rand(54, 64);
      const hem = long ? 17 : 12;
      g.fillStyle = pick(['#8a2346', '#2e4d74', '#33333a', '#c9a227', '#5f7a4f', '#b3462f', '#fbf8f0']);
      g.beginPath(); // square shoulders, short sleeves
      for (const [dx, dy] of [[-6, 0], [0, 7], [6, 0], [16, 3], [20, 24], [13, 26], [11, 16], [hem, h], [-hem, h], [-11, 16], [-13, 26], [-20, 24], [-16, 3]])
        g.lineTo(px + dx, 128 + dy);
      g.fill();
    }
  };
  const blinds = (x, w) => {
    rect(g, '#dfe4e6', x, 96, w, 150);
    for (let y = 102; y < 246; y += 13) rect(g, '#b9c2c6', x, y, w, 3);
  };
  const displays = {
    CLINIC: blinds,
    INSTITUTE: blinds,
    HOTEL: dining,
    BAKERY: trays(['#dca95c', '#c98f45', '#e8c07a'], 17, 8),
    SWEETS: trays(['#e7a0b8', '#f2d36b', '#9fcf8a', '#d97b55', '#f5efe0'], 9, 7),
    'TEA HOUSE': dining,
    RESTAURANT: dining,
    MOBILE: phones,
    CLOTHES: clothes,
  };

  const window = (x, w, trade) => {
    rect(g, '#33363e', x, 96, w, 150);
    const light = g.createLinearGradient(0, 96, 0, 246);
    light.addColorStop(0, 'rgba(255,232,186,0.8)');
    light.addColorStop(1, 'rgba(255,232,186,0.12)');
    rect(g, light, x, 96, w, 150);
    (displays[trade] ?? shelves)(x, w);
    g.fillStyle = 'rgba(255,255,255,0.13)';
    g.beginPath();
    g.moveTo(x, 196);
    g.lineTo(x + w * 0.35, 96);
    g.lineTo(x + w * 0.55, 96);
    g.lineTo(x, 246);
    g.fill();
    g.strokeStyle = '#d5d8db';
    g.lineWidth = 6;
    g.strokeRect(x, 96, w, 150);
    mark(g, 'shopGlass', x, 96, w, 150);
  };
  const shutter = (x, w) => {
    for (let y = 96; y < 246; y += 10) {
      rect(g, '#a2a7ad', x, y, w, 10);
      rect(g, '#6e737a', x, y + 7, w, 3);
    }
    rect(g, '#585d63', x + w / 2 - 20, 232, 40, 8);
    mark(g, 'metal', x, 96, w, 150);
  };
  const door = (x) => {
    rect(g, '#43352c', x, 96, 96, 152);
    glass(g, x + 10, 106, 76, 112);
    rect(g, '#d9c27a', x + 76, 196, 8, 20);
  };

  signs.forEach(([kurdish, english, board, ink], i) => {
    g.save();
    g.translate((i % 2) * 512, Math.floor(i / 2) * 256);
    rect(g, '#bcb19f', 0, 0, 512, 256);
    speckle(g, 512, 256, 2600, ['#a89d8a', '#cfc5b2'], 3);
    rect(g, 'rgba(0,0,0,0.3)', 12, 12, 492, 74);
    rect(g, board, 8, 6, 496, 74);
    mark(g, 'gloss', 8, 6, 496, 74);
    rect(g, 'rgba(255,255,255,0.12)', 8, 6, 496, 26);
    g.fillStyle = ink;
    g.textBaseline = 'middle';
    g.textAlign = 'right';
    g.direction = 'rtl';
    g.font = 'bold 46px system-ui, sans-serif';
    g.fillText(kurdish, 484, 44, 290);
    g.textAlign = 'left';
    g.direction = 'ltr';
    g.font = 'bold 26px system-ui, sans-serif';
    g.fillText(english, 28, 46, 170);

    const layout = i % 4;
    if (layout === 0) { window(22, 352, english); door(394); }
    if (layout === 1) { door(22); window(136, 354, english); }
    if (layout === 2) { window(22, 232, english); shutter(270, 220); }
    if (layout === 3) { window(22, 178, english); door(208); window(312, 178, english); }
    rect(g, '#7f786c', 0, 248, 512, 8); // step
    g.restore();
  });
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
});

// Where sign `k` of `count` is on the sheet of shop fronts, as [left, bottom, right, top].
export const shopCell = (k, count) => {
  const rows = Math.ceil(count / 2);
  const left = (k % 2) / 2, top = 1 - Math.floor(k / 2) / rows;
  return [left, top - 1 / rows, left + 0.5, top];
};

function words(g, x, y, width, [kurdish, english], size) {
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.direction = 'rtl';
  g.font = `bold ${size}px system-ui, sans-serif`;
  g.fillText(kurdish, x, y, width);
  g.direction = 'ltr';
  g.font = `bold ${Math.round(size * 0.62)}px system-ui, sans-serif`;
  g.fillText(english, x, y + size * 1.15, width);
}

// Every street-name sign on one sheet, SIGN_COLUMNS across. A name is [english, kurdish].
export const SIGN_COLUMNS = 8;
export function streetSigns(names) {
  const rows = Math.ceil(names.length / SIGN_COLUMNS);
  const [c, g] = canvas(SIGN_COLUMNS * 256, rows * 80);
  names.forEach(([english, kurdish], i) => {
    const x = (i % SIGN_COLUMNS) * 256, y = Math.floor(i / SIGN_COLUMNS) * 80;
    rect(g, '#ffffff', x, y, 256, 80);
    rect(g, '#1c4f9c', x + 4, y + 4, 248, 72);
    g.fillStyle = '#ffffff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const line = (text, direction, size, at) => {
      g.direction = direction;
      g.font = `bold ${size}px system-ui, sans-serif`;
      g.fillText(text, x + 128, y + at, 236);
    };
    if (kurdish && english) {
      line(kurdish, 'rtl', 30, 27);
      line(english, 'ltr', 21, 58);
    } else line(kurdish || english, kurdish ? 'rtl' : 'ltr', 32, 41);
  });
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
export const signCell = (i, count) => {
  const rows = Math.ceil(count / SIGN_COLUMNS);
  const left = (i % SIGN_COLUMNS) / SIGN_COLUMNS, top = 1 - Math.floor(i / SIGN_COLUMNS) / rows;
  return [left, top - 1 / rows, left + 1 / SIGN_COLUMNS, top];
};

// A sprig of leaves for one card of a tree's canopy, with its outline on a second sheet. The
// colour sheet is filled with leaf green all over, so the edges do not turn dark far away.
export function leafCard() {
  const [c, g] = canvas(256, 256);
  const [a, h] = canvas(256, 256);
  rect(g, '#557b33', 0, 0, 256, 256);
  rect(h, '#000', 0, 0, 256, 256);
  const shape = (ctx, length, width) => {
    ctx.beginPath();
    ctx.moveTo(-length, 0);
    ctx.quadraticCurveTo(-length * 0.2, -width, length, 0);
    ctx.quadraticCurveTo(-length * 0.2, width, -length, 0);
    ctx.fill();
  };
  for (let i = 0; i < 46; i++) {
    const far = Math.sqrt(rand()) * 100, round = rand(0, 6.28);
    const x = 128 + Math.cos(round) * far, y = 128 + Math.sin(round) * far;
    const turn = round + rand(-1.1, 1.1), length = rand(17, 29), width = length * rand(0.55, 0.75);
    for (const ctx of [g, h]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(turn);
    }
    g.fillStyle = pick(['#5f8c37', '#72a040', '#4d7a2c', '#86ad49', '#44692a', '#679339']);
    shape(g, length, width);
    g.strokeStyle = 'rgba(214,232,160,0.5)'; // the midrib
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(-length * 0.85, 0);
    g.lineTo(length * 0.8, 0);
    g.stroke();
    h.fillStyle = '#fff';
    shape(h, length, width);
    for (const ctx of [g, h]) ctx.restore();
  }
  const alpha = new THREE.CanvasTexture(a);
  alpha.anisotropy = 4;
  return { map: toTexture(c), alpha };
}

// The flag of the Kurdistan Region.
export function flag() {
  const [c, g] = canvas(192, 128);
  rect(g, '#d9262c', 0, 0, 192, 43);
  rect(g, '#ffffff', 0, 43, 192, 42);
  rect(g, '#278e43', 0, 85, 192, 43);
  g.fillStyle = '#f9bf16';
  g.beginPath();
  for (let i = 0; i < 42; i++) { // 21 rays
    const r = i % 2 ? 14 : 27;
    const a = (i / 42) * Math.PI * 2 - Math.PI / 2;
    g.lineTo(96 + Math.cos(a) * r, 64 + Math.sin(a) * r);
  }
  g.fill();
  return toTexture(c);
}

// A soft dark patch that sits under cars and people.
export function blob() {
  const [c, g] = canvas(64, 64);
  const fade = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  fade.addColorStop(0, 'rgba(0,0,0,0.55)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  rect(g, fade, 0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
