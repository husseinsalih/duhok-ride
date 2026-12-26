// Trees, grass and flags. Each is grown in code, drawn as many copies of one small shape, and
// moved by the wind on the graphics chip. Leaves let the sun through from behind.
import * as THREE from 'three';
import * as paint from './textures.js';
import { patched, swap } from './materials.js';
import { createBuilder } from './builder.js';
import { seeded } from './area.js';
import { SUN_DIRECTION } from './sky.js';

const GOLDEN = Math.PI * (3 - Math.sqrt(5)); // turns that spread points evenly round a circle

// Moves a copy with the wind. `move` is GLSL that changes `world`, given the copy's `root`.
const wind = (key, time, move) => ({
  key,
  apply(shader) {
    shader.uniforms.windTime = time;
    shader.vertexShader = 'uniform float windTime;\n' + swap(shader.vertexShader, '#include <project_vertex>', /* glsl */`
      vec4 world = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
      {
        vec3 root = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float gust = 0.65 + 0.35 * sin(windTime * 0.43 + root.x * 0.05 + root.z * 0.08); // comes and goes
        ${move}
      }
      vec4 mvPosition = viewMatrix * world;
      gl_Position = projectionMatrix * mvPosition;`);
  },
});

// Thin things let light through, so they glow when the sun is behind them.
const translucent = (amount) => ({
  key: `translucent ${amount}`,
  apply(shader) {
    const find = 'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );';
    shader.fragmentShader = swap(shader.fragmentShader, '#include <lights_lambert_pars_fragment>',
      swap(THREE.ShaderChunk.lights_lambert_pars_fragment, find, /* glsl */`${find}
        float behind = pow(saturate(dot(geometryViewDir, -directLight.direction)), 4.0) * 1.5
          + saturate(-dot(geometryNormal, directLight.direction)) * 0.6;
        reflectedLight.directDiffuse += behind * ${amount.toFixed(2)} * directLight.color * BRDF_Lambert(material.diffuseColor * vec3(1.0, 1.1, 0.45));`));
  },
});

// A canopy is lit by where each leaf sits on it, from whichever side the leaf is seen.
const roundShading = {
  key: 'round-shading',
  apply(shader) {
    shader.fragmentShader = swap(shader.fragmentShader, '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
  },
};

// A leaf looks for shadows beyond its own tree. Otherwise the tree shades its whole far side,
// and no sun would ever show through it; walls and buildings still shade it.
const pastOwnTree = {
  key: 'past-own-tree',
  apply(shader) {
    const sun = SUN_DIRECTION.toArray().map((v) => (v * 2.8).toFixed(3)).join(', ');
    shader.vertexShader = swap(shader.vertexShader, '#include <worldpos_vertex>',
      `#include <worldpos_vertex>\n#ifdef USE_SHADOWMAP\n  worldPosition.xyz += vec3(${sun});\n#endif`);
  },
};

// The flag's surface tilts as it ripples, so its shading should too.
const ripples = {
  key: 'ripple-shading',
  apply(shader) {
    shader.vertexShader = swap(shader.vertexShader, '#include <beginnormal_vertex>', /* glsl */`#include <beginnormal_vertex>
      {
        float ripple = position.x * 9.0 - windTime * 7.5 + instanceMatrix[3].x + position.y * 2.0;
        objectNormal = normalize(vec3(-0.09 * (sin(ripple) + position.x * 9.0 * cos(ripple)), 0.0, 1.0));
      }`);
  },
};

// A tuft of blades, darker at the foot.
function tuftShape(random) {
  const position = [], color = [], normal = [];
  const foot = new THREE.Color('#55702e'), tip = new THREE.Color('#b9c96a');
  for (let i = 0; i < 5; i++) {
    const a = i * GOLDEN, out = random(0.02, 0.11), lean = random(0.04, 0.16), high = random(0.14, 0.34), wide = random(0.012, 0.022);
    const x = Math.cos(a) * out, z = Math.sin(a) * out;
    const sx = -Math.sin(a) * wide, sz = Math.cos(a) * wide; // across the blade
    const bend = [x + Math.cos(a) * lean * 0.35, high * 0.62, z + Math.sin(a) * lean * 0.35];
    const point = [x + Math.cos(a) * lean, high, z + Math.sin(a) * lean];
    const middle = foot.clone().lerp(tip, 0.6);
    const corners = [
      [[x - sx, 0, z - sz], foot], [[x + sx, 0, z + sz], foot], [[bend[0] + sx * 0.6, bend[1], bend[2] + sz * 0.6], middle],
      [[x - sx, 0, z - sz], foot], [[bend[0] + sx * 0.6, bend[1], bend[2] + sz * 0.6], middle], [[bend[0] - sx * 0.6, bend[1], bend[2] - sz * 0.6], middle],
      [[bend[0] - sx * 0.6, bend[1], bend[2] - sz * 0.6], middle], [[bend[0] + sx * 0.6, bend[1], bend[2] + sz * 0.6], middle], [point, tip],
    ];
    for (const [p, c] of corners) {
      position.push(...p);
      color.push(c.r, c.g, c.b);
      normal.push(Math.cos(a) * 0.45, 0.89, Math.sin(a) * 0.45); // lit mostly from above
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  return g;
}

// Leaves, grass and flags are gathered into patches: the few flags once, and trees and grass
// near the rider as they come into reach. All patches share their materials and shapes.
export function createFoliage({ lite = false } = {}) {
  const time = { value: 0 };
  const density = lite ? 0.55 : 1;
  const size = lite ? 0.64 : 0.5; // fewer leaf cards are each a bit larger
  const up = new THREE.Vector3(0, 1, 0), ahead = new THREE.Vector3(0, 0, 1);

  let shared = null;
  const made = () => {
    if (shared) return shared;
    const card = paint.leafCard();
    const leafy = patched(
      new THREE.MeshLambertMaterial({ map: card.map, alphaMap: card.alpha, alphaTest: 0.38, side: THREE.DoubleSide, alphaToCoverage: true }),
      wind('leaf-wind', time, /* glsl */`
        world.xyz += gust * 0.055 * vec3(sin(windTime * 1.7 + root.x * 1.3 + root.y), 0.4 * sin(windTime * 2.9 + root.z * 2.1), cos(windTime * 1.4 + root.z * 1.1));
        world.xyz += gust * 0.035 * position.x * sin(windTime * 6.5 + root.x * 9.0 + root.y * 7.0) * vec3(1.0, 0.7, 1.0); // fluttering`),
      roundShading,
      translucent(0.55),
      pastOwnTree,
    );
    const blades = patched(
      new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
      wind('grass-wind', time, /* glsl */`
        float high = max(world.y - root.y, 0.0);
        world.xz += gust * high * high * 0.9 * vec2(sin(windTime * 2.1 + root.x * 0.8 + root.z), cos(windTime * 1.6 + root.z * 0.6));`),
      roundShading,
      translucent(0.4),
    );
    const flying = patched(
      new THREE.MeshLambertMaterial({ map: paint.flag(), side: THREE.DoubleSide }),
      wind('flag-wind', time, /* glsl */`
        float ripple = position.x * 9.0 - windTime * 7.5 + root.x + position.y * 2.0;
        vec3 sideways = normalize(mat3(modelMatrix) * vec3(instanceMatrix[2]));
        world.xyz += sideways * position.x * (0.07 + 0.05 * gust) * sin(ripple);
        world.y -= position.x * position.x * 0.09 * (1.2 - gust); // droops when the wind drops`),
      ripples,
      translucent(0.35),
    );
    return (shared = {
      leafy, blades, flying,
      square: new THREE.PlaneGeometry(1, 1),
      tuft: tuftShape(seeded(41)),
      cloth: new THREE.PlaneGeometry(0.96, 0.64, 16, 6).translate(0.48, 0.32, 0),
      shade: new THREE.MeshBasicMaterial(),
    });
  };

  // One patch of green. Trunks and the dark hearts of the canopies go into `build`.
  function patch(build, seed) {
    const random = seeded(seed);
    const leaves = [], tufts = [], flags = [];
    const shade = createBuilder(); // simple canopies that only cast shadows, on phones

    function leaf(at, out, scale, tint) {
      const turn = new THREE.Quaternion().setFromUnitVectors(ahead, out)
        .multiply(new THREE.Quaternion().setFromAxisAngle(ahead, random(0, Math.PI * 2)));
      leaves.push({ at, turn, scale, tint });
    }

    // A tapering branch from one point to another.
    function limb(from, to, thick, thin, color = '#6b4c33') {
      const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
      const g = new THREE.CylinderGeometry(thin, thick, a.distanceTo(b), lite ? 5 : 7);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, b.clone().sub(a).normalize()));
      const middle = a.add(b).multiplyScalar(0.5);
      build.add('plain', g.translate(middle.x, middle.y, middle.z), color);
    }

    // A broad tree: a trunk forking into a branch for each clump of leaves.
    function round(x, y, z, clumps) {
      // Each grows its own way: turned, bigger or smaller, taller or shorter in the trunk.
      const spin = random(0, Math.PI * 2), grown = random(0.85, 1.2), tall = random(0.92, 1.18);
      const cos = Math.cos(spin), sin = Math.sin(spin);
      clumps = clumps.map((c) => {
        const dx = (c.x - x) * grown, dz = (c.z - z) * grown, r = c.r * grown * random(0.9, 1.1);
        const up = Math.max((c.y - y) * tall * random(0.95, 1.06), 1.95 + r * 0.85); // clear of heads
        return { ...c, x: x + dx * cos - dz * sin, y: y + up, z: z + dx * sin + dz * cos, r };
      });
      limb([x, y, z], [x, y + 1.75 * tall, z], 0.15 * grown, 0.1 * grown);
      for (const c of clumps) {
        const fork = [x, y + (1.6 + random(0, 0.3)) * tall, z];
        const end = [c.x + random(-0.15, 0.15), c.y + random(0, 0.3), c.z + random(-0.15, 0.15)];
        limb(fork, end, 0.075, 0.03);
        const half = fork.map((v, i) => (v + end[i]) / 2);
        for (let i = 0; i < 2; i++)
          limb(half, [c.x + random(-c.r, c.r) * 0.8, c.y + random(-0.1, c.r * 0.7), c.z + random(-c.r, c.r) * 0.8], 0.035, 0.012);
        // A dark heart inside the leaves, so the canopy is not see-through.
        for (let i = 0; i < 2; i++) // two small ones turned differently, for a ragged outline
          build.add('plain', new THREE.IcosahedronGeometry(c.r * 0.46, 0).rotateX(random(0, 6)).rotateY(random(0, 6))
            .translate(c.x + random(-0.22, 0.22) * c.r, c.y + random(-0.15, 0.15) * c.r, c.z + random(-0.22, 0.22) * c.r), '#31481f');
        const count = Math.round(c.r * c.r * 135 * density);
        for (let i = 0; i < count; i++) { // spread evenly over the clump, mostly near its skin
          const h = 1 - (2 * (i + 0.5)) / count, around = c.turn + i * GOLDEN, flat = Math.sqrt(1 - h * h);
          const out = new THREE.Vector3(flat * Math.cos(around), h, flat * Math.sin(around));
          const reach = c.r * (1.02 - random() ** 2 * 0.4);
          const at = new THREE.Vector3(c.x + out.x * reach, c.y + out.y * reach * 0.85, c.z + out.z * reach);
          out.x += random(-0.35, 0.35);
          out.y += random(-0.2, 0.45);
          out.z += random(-0.35, 0.35);
          leaf(at, out.normalize(), size * random(0.8, 1.25), c.tint);
        }
        if (lite) shade.add('shade', new THREE.IcosahedronGeometry(c.r * 0.95, 0).scale(1, 0.85, 1).translate(c.x, c.y, c.z));
      }
    }

    // A tall narrow cypress.
    function cypress(x, y, z, k, turn) {
      const outline = [[0.05, 0.5], [0.45, 1.1], [0.56, 2.3], [0.38, 3.9], [0.03, 5.4]];
      const wide = (h) => {
        const i = outline.findIndex(([, top]) => top >= h);
        const [r0, h0] = outline[i - 1], [r1, h1] = outline[i];
        return r0 + ((r1 - r0) * (h - h0)) / (h1 - h0);
      };
      limb([x, y, z], [x, y + 0.9, z], 0.11, 0.08, '#5d4632');
      const heart = outline.map(([r, h]) => new THREE.Vector2(r * 0.72, h));
      build.add('plain', new THREE.LatheGeometry(heart, 8).scale(k, k, k).translate(x, y, z), '#22381c');
      const count = Math.round(320 * density);
      for (let i = 0; i < count; i++) {
        const h = 0.55 + 4.8 * ((i + 0.5) / count) ** 1.15, around = turn + i * GOLDEN;
        const r = wide(h) * k * (1 - random() ** 2 * 0.35);
        const at = new THREE.Vector3(x + Math.cos(around) * r, y + h * k, z + Math.sin(around) * r);
        leaf(at, new THREE.Vector3(Math.cos(around), 0.55, Math.sin(around)).normalize(), size * 0.72 * k, '#7c9c6c');
      }
      if (lite) shade.add('shade', new THREE.LatheGeometry(outline.map(([r, h]) => new THREE.Vector2(r, h)), 7).scale(k, k, k).translate(x, y, z));
    }

    const grass = (x, y, z, scale, tint) => tufts.push({
      at: new THREE.Vector3(x, y, z),
      turn: new THREE.Quaternion().setFromAxisAngle(up, random(0, Math.PI * 2)),
      scale: scale * random(0.7, 1.3),
      tint,
    });

    // A flag flying from a pole: `across` points away from the pole and `back` faces the rider.
    const flag = (at, across, back) => flags.push(new THREE.Matrix4().makeBasis(across, up, back).setPosition(at));

    // Copies of `shape`, as one mesh.
    function copies(list, shape, material, casts) {
      const matrix = new THREE.Matrix4(), scale = new THREE.Vector3(), color = new THREE.Color();
      const mesh = new THREE.InstancedMesh(shape, material, list.length);
      list.forEach((item, i) => {
        mesh.setMatrixAt(i, matrix.compose(item.at, item.turn, scale.setScalar(item.scale)));
        mesh.setColorAt(i, color.set(item.tint));
      });
      mesh.castShadow = casts;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      return mesh;
    }

    // The patch's meshes, to add to the scene.
    function objects() {
      const { leafy, blades, flying, square, tuft, cloth, shade: unseen } = made();
      const list = [];
      if (leaves.length) list.push(copies(leaves, square, leafy, !lite));
      if (tufts.length) list.push(copies(tufts, tuft, blades, false));
      if (flags.length) {
        const banners = new THREE.InstancedMesh(cloth, flying, flags.length);
        flags.forEach((m, i) => banners.setMatrixAt(i, m));
        banners.castShadow = banners.receiveShadow = true;
        banners.computeBoundingSphere();
        list.push(banners);
      }
      if (lite && shade.keys().length) {
        const caster = new THREE.Mesh(shade.geometry('shade'), unseen);
        caster.castShadow = true;
        caster.layers.set(1); // the sun's camera sees it, the rider's does not
        list.push(caster);
      }
      return list;
    }

    return { round, cypress, grass, flag, random, objects };
  }

  return { patch, time };
}
