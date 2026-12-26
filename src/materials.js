// What the surfaces are made of: how rough or glossy each part is, its bumps, the grime on
// it, and so how it catches the sun and mirrors the sky.
import * as THREE from 'three';
import * as paint from './textures.js';
import { SIGNS } from './text.js';

// Changes a piece of three.js's shader code, and says so loudly if that piece is gone.
export function swap(source, find, text) {
  if (!source.includes(find)) throw new Error(`The shader has no "${find}"`);
  return source.replace(find, text);
}

// Adds changes to a material's shader. Materials with the same changes share one shader.
export function patched(material, ...changes) {
  material.onBeforeCompile = (shader) => changes.forEach((change) => change.apply(shader));
  material.customProgramCacheKey = () => changes.map((change) => change.key).join(' ');
  return material;
}

// The far towers take less of the haze, so they still show from the other end.
const lessHaze = {
  key: 'less-haze',
  apply(shader) {
    shader.vertexShader = swap(shader.vertexShader, '#include <fog_vertex>',
      '#include <fog_vertex>\n#ifdef USE_FOG\n  vFogDepth *= 0.45;\n#endif');
  },
};

// Less sky light reaches the foot of a wall, so shade it there. `lift` is the height above
// the ground (see builder.js).
const foot = {
  key: 'foot',
  apply(shader) {
    shader.vertexShader = 'attribute float lift;\nvarying float vLift;\n'
      + swap(shader.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\nvLift = lift;');
    shader.fragmentShader = 'varying float vLift;\n' + swap(shader.fragmentShader, '#include <aomap_fragment>', /* glsl */`#include <aomap_fragment>
      {
        float upright = 1.0 - abs(inverseTransformDirection(normal, viewMatrix).y);
        float reach = mix(1.0, 0.38 + 0.62 * smoothstep(0.0, 1.8, vLift), smoothstep(0.3, 0.8, upright));
        reflectedLight.indirectDiffuse *= reach;
        reflectedLight.indirectSpecular *= reach;
      }`);
  },
};

// Patchy wear over every square metre, and rain streaks down walls, so that no surface is
// one flat colour and the repeating textures do not show.
function grime(grain, amount) {
  return {
    key: 'grime',
    apply(shader) {
      shader.uniforms.grimeMap = { value: grain };
      shader.uniforms.grimeAmount = { value: amount };
      shader.vertexShader = 'varying vec3 vPlace;\n' + swap(shader.vertexShader, '#include <project_vertex>', /* glsl */`#include <project_vertex>
        {
          vec4 place = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            place = instanceMatrix * place;
          #endif
          vPlace = (modelMatrix * place).xyz;
        }`);
      let fragment = swap(shader.fragmentShader, '#include <color_fragment>', /* glsl */`#include <color_fragment>
        vec3 facing = abs(normalize(cross(dFdx(vPlace), dFdy(vPlace))));
        vec2 at = facing.y > 0.6 ? vPlace.xz : (facing.x > facing.z ? vPlace.zy : vPlace.xy); // along the wall
        float wide = texture2D(grimeMap, at * 0.031).r - 0.5;
        float fine = texture2D(grimeMap, at * 0.27).g - 0.5;
        diffuseColor.rgb *= 1.0 + grimeAmount * (0.6 * wide + 0.35 * fine);
        if (facing.y < 0.6) { // where rain has run down
          float streak = texture2D(grimeMap, vec2(at.x * 0.4, at.y * 0.025)).b;
          diffuseColor.rgb *= 1.0 - grimeAmount * 0.3 * smoothstep(0.55, 0.78, streak);
        }`);
      if (fragment.includes('#include <roughnessmap_fragment>'))
        fragment = swap(fragment, '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + grimeAmount * fine * 0.7, 0.04, 1.0);');
      shader.fragmentShader = 'uniform sampler2D grimeMap;\nuniform float grimeAmount;\nvarying vec3 vPlace;\n' + fragment;
    },
  };
}

// Car paint and glass, shared by moving and parked cars.
export const carMaterials = () => ({
  paint: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.24, metalness: 0.35 }),
  glass: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.02, metalness: 0.75 }),
  details: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 }),
});

// One material for each key the street and town are built with (see builder.js).
export function sceneryMaterials(names) {
  const grain = paint.noise();
  const surface = (map, { rough = 0.9, bump, grimy = 0.55, ...more } = {}, ...changes) => {
    const finish = map?.userData.finish ?? null;
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map,
      normalMap: bump ?? null,
      roughnessMap: finish,
      metalnessMap: finish,
      roughness: finish ? 1 : rough,
      metalness: finish ? 1 : 0,
      ...more,
    });
    return patched(material, ...(grimy ? [grime(grain, grimy)] : []), foot, ...changes);
  };
  const asphalt = paint.asphalt();
  const paving = paint.paving();
  const dirt = paint.dirt();
  const stone = paint.stoneWall();
  const plaster = paint.plasterWall();
  const glass = paint.glassWall();
  const car = carMaterials();
  // The road's roughness comes from its own sheet; it is not metal.
  const road = surface(asphalt, { bump: paint.relief(asphalt, 1.4, 0.5), grimy: 0.5 });
  road.metalnessMap = null;
  road.metalness = 0;

  return {
    plain: surface(null, { rough: 0.82, grimy: 0.65 }),
    dirt: surface(dirt, { bump: paint.relief(dirt, 2.5), rough: 1, grimy: 0.8 }),
    asphalt: road,
    paving: surface(paving, { bump: paint.relief(paving, 2), rough: 0.78 }),
    stone: surface(stone, { bump: paint.relief(stone, 3) }),
    plaster: surface(plaster, { bump: paint.relief(plaster, 2) }),
    glass: surface(glass, { grimy: 0.25 }),
    shops: surface(paint.shopFronts(SIGNS), { grimy: 0.25 }),
    street: surface(paint.streetSigns(names), { rough: 0.35, grimy: 0.2 }),
    tower: surface(glass, { grimy: 0.25 }, lessHaze),
    'tower-trim': surface(null, {}, lessHaze),
    'car-paint': car.paint,
    'car-glass': car.glass,
  };
}
