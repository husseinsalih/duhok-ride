// The low morning sun, the sky around it, the haze that takes the sky's colour, and the
// light that sky and ground throw back onto everything (a cheap stand-in for bounced light).
import * as THREE from 'three';

// Early morning: the ride heads east into a low sun, so shadows are long, walls turn gold
// and leaves glow. Azimuth is in degrees clockwise from north.
const AZIMUTH = THREE.MathUtils.degToRad(92);
const ELEVATION = THREE.MathUtils.degToRad(19);
export const SUN_DIRECTION = new THREE.Vector3(
  Math.sin(AZIMUTH) * Math.cos(ELEVATION),
  Math.sin(ELEVATION),
  -Math.cos(AZIMUTH) * Math.cos(ELEVATION),
);
export const SUN_COLOR = '#ffb470';
export const SUN_STRENGTH = 4.3;

const vec3 = (values) => `vec3(${values.map((v) => v.toFixed(5)).join(', ')})`;
const rgb = (hex, scale = 1) => vec3(new THREE.Color(hex).multiplyScalar(scale).toArray());

// The sky's colour in direction d, without the sun's disc. The haze uses this same
// function, so far things fade into exactly the sky behind them.
const SKY = /* glsl */`
const vec3 SUN_DIRECTION = ${vec3(SUN_DIRECTION.toArray())};
vec3 skyColor(vec3 d) {
  float up = clamp(d.y, 0.0, 1.0);
  vec2 around = d.xz / max(length(d.xz), 1e-4);
  float sunward = 0.5 + 0.5 * dot(around, normalize(SUN_DIRECTION.xz));
  vec3 horizon = mix(${rgb('#cbbac6')}, ${rgb('#ffc28a')}, pow(sunward, 3.0));
  vec3 sky = mix(horizon, ${rgb('#93b4de')}, smoothstep(0.0, 0.22, up));
  sky = mix(sky, ${rgb('#3f6cb2')}, smoothstep(0.1, 0.8, up));
  float close = max(dot(d, SUN_DIRECTION), 0.0);
  return sky + ${rgb('#ffa850')} * (0.25 * pow(close, 8.0) + 0.6 * pow(close, 90.0) + 2.5 * pow(close, 900.0));
}
`;

const CLOUDS = /* glsl */`
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
}
vec3 clouds(vec3 sky, vec3 d) {
  if (d.y <= 0.0) return sky;
  vec2 p = d.xz / (d.y + 0.14) * vec2(1.1, 2.3) + vec2(3.1, 7.7);
  float n = 0.0, a = 0.55;
  for (int i = 0; i < 5; i++) { n += a * noise(p); p = p * 2.03 + 11.7; a *= 0.52; }
  float cover = smoothstep(0.6, 0.98, n) * smoothstep(0.03, 0.22, d.y);
  float close = max(dot(d, SUN_DIRECTION), 0.0);
  vec3 lit = mix(${rgb('#c9c2d6')}, ${rgb('#ffe1bd', 1.25)}, close * close);
  return mix(sky, lit, cover * 0.8);
}
`;

// Haze that takes the sky's colour in the direction you look, and thins higher up. It
// replaces three.js's flat fog for every material, and is added to the light before tone
// mapping so that the horizon has no seam.
export function installHaze() {
  const chunk = THREE.ShaderChunk;
  chunk.fog_pars_vertex = /* glsl */`
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogRay;
#endif
`;
  chunk.fog_vertex = /* glsl */`
#ifdef USE_FOG
  vFogDepth = 1.0; // how much of the haze to feel; the distance is measured for each pixel
  vFogRay = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz; // from the eye, in world directions
#endif
`;
  chunk.fog_pars_fragment = /* glsl */`
#ifdef USE_FOG
  uniform float fogNear;
  uniform float fogFar;
  varying float vFogDepth;
  varying vec3 vFogRay;
  ${SKY}
#endif
`;
  chunk.tonemapping_fragment = /* glsl */`
#ifdef USE_FOG
  {
    vec3 ray = normalize(vFogRay);
    float dist = length(vFogRay) * vFogDepth;
    float thin = exp(-max(cameraPosition.y + vFogRay.y - 10.0, 0.0) / 160.0);
    float far = dist < 200.0 ? dist : 200.0 + (dist - 200.0) * 0.08; // eases off, so mountains show
    float thickness = max(far - fogNear, 0.0) / (fogFar - fogNear) * thin;
    vec3 through = exp(-thickness * vec3(0.85, 1.0, 1.2)); // blue is scattered away first
    // The air between is blue to look through away from the sun, and warm towards it.
    vec3 air = skyColor(normalize(vec3(ray.x, 0.015, ray.z)));
    float aside = 1.0 - max(dot(ray, SUN_DIRECTION), 0.0);
    air = mix(air, ${rgb('#8ea6cc')}, clamp(aside, 0.0, 1.0) * 0.7 * through.g);
    gl_FragColor.rgb = mix(air, gl_FragColor.rgb, through);
  }
#endif
` + chunk.tonemapping_fragment;
  chunk.fog_fragment = '';
}

// Shadows fade out towards the edge of the area the sun covers, so there is no hard line
// where they stop.
export function fadeShadowEdges() {
  const chunk = THREE.ShaderChunk;
  const find = 'return mix( 1.0, shadow, shadowIntensity );'; // the first is the soft filter's
  if (!chunk.shadowmap_pars_fragment.includes(find)) throw new Error('The shadow shader has changed');
  chunk.shadowmap_pars_fragment = chunk.shadowmap_pars_fragment.replace(find, /* glsl */`
    vec2 edge = abs(shadowCoord.xy * 2.0 - 1.0);
    return mix(1.0, shadow, shadowIntensity * (1.0 - smoothstep(0.8, 1.0, max(edge.x, edge.y))));`);
}

function dome(forLight) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    dithering: true,
    defines: forLight ? { FOR_LIGHT: '' } : {},
    vertexShader: /* glsl */`
      varying vec3 vRay;
      void main() {
        vRay = position;
        gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0)).xyww; // always furthest
      }`,
    fragmentShader: /* glsl */`
      #include <common>
      #include <dithering_pars_fragment>
      varying vec3 vRay;
      ${SKY}
      ${CLOUDS}
      void main() {
        vec3 d = normalize(vRay);
        #ifdef FOR_LIGHT
          // Below the horizon: the light bouncing up off sunlit ground and walls. No disc,
          // as the sun itself is a separate light.
          vec3 above = skyColor(d);
          above = mix(above, vec3(dot(above, vec3(0.2126, 0.7152, 0.0722))), 0.35); // shade reads grey, not navy
          vec3 color = mix(${rgb('#a3825f')}, above * 1.2, smoothstep(-0.08, 0.08, d.y));
        #else
          float disc = smoothstep(0.99984, 0.99993, dot(d, SUN_DIRECTION));
          vec3 color = clouds(skyColor(d), d) + ${rgb('#ffe0b0', 14)} * disc;
        #endif
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <dithering_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), material);
  mesh.frustumCulled = false; // it is drawn around the eye, wherever that is
  mesh.renderOrder = 1; // after the solid things, so only the sky that shows is worked out
  return mesh;
}

export const createSky = () => dome(false);

// The sky and ground as a light source for every surface.
export function createEnvironment(renderer) {
  const scene = new THREE.Scene();
  scene.add(dome(true));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const { texture } = pmrem.fromScene(scene, 0, 0.1, 10);
  pmrem.dispose();
  return texture;
}
