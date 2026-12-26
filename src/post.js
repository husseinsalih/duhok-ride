// For computers only. The scene is drawn into a picture that keeps each pixel's distance,
// and from that come two more effects: soft shade where surfaces meet (ambient occlusion)
// and shafts of light streaming past whatever stands before the sun. Then the tone mapping.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { SUN_DIRECTION, SUN_COLOR } from './sky.js';

const pass = (uniforms, fragmentShader, settings) => new FullScreenQuad(new THREE.ShaderMaterial({
  uniforms: Object.fromEntries(Object.entries(uniforms).map(([name, value]) => [name, { value }])),
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `varying vec2 vUv;\n${fragmentShader}`,
  depthTest: false,
  depthWrite: false,
  ...settings,
}));

// Where a pixel is, as seen from the eye.
const PLACE = /* glsl */`
uniform sampler2D tDepth;
uniform mat4 unproject;
vec3 place(vec2 uv) {
  vec2 res = vec2(textureSize(tDepth, 0));
  uv = (floor(uv * res) + 0.5) / res; // the middle of a depth pixel, or flat ground comes out striped
  vec4 p = unproject * vec4(vec3(uv, texture2D(tDepth, uv).x) * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
`;

// How much of the light around a point its neighbours keep from it.
const SHADE = /* glsl */`
${PLACE}
uniform vec2 pixel;  // one depth pixel, in uv
uniform float zoom;  // pixels covered by one metre at one metre away
const float RADIUS = 0.7;
void main() {
  vec3 p = place(vUv);
  float far = -p.z;
  if (far > 60.0) { gl_FragColor = vec4(1.0, far, 0.0, 1.0); return; }
  // The surface's facing, from whichever neighbour on each side is on the same surface.
  vec3 right = place(vUv + vec2(pixel.x, 0.0)) - p, left = p - place(vUv - vec2(pixel.x, 0.0));
  vec3 up = place(vUv + vec2(0.0, pixel.y)) - p, down = p - place(vUv - vec2(0.0, pixel.y));
  vec3 n = normalize(cross(abs(right.z) < abs(left.z) ? right : left, abs(up.z) < abs(down.z) ? up : down));
  float reach = clamp(RADIUS * zoom / far, 4.0, 90.0);
  float turn = 6.2832 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float held = 0.0;
  for (int i = 0; i < 12; i++) {
    float f = (float(i) + 0.5) / 12.0, a = turn + float(i) * 2.39996;
    vec3 v = place(vUv + vec2(cos(a), sin(a)) * pixel * reach * f) - p;
    float d = length(v);
    held += max(dot(v, n) / max(d, 1e-4) - 0.08, 0.0) * max(1.0 - d * d / (RADIUS * RADIUS), 0.0);
  }
  float open = clamp(1.0 - held / 12.0 * 3.8, 0.0, 1.0);
  gl_FragColor = vec4(mix(open, 1.0, smoothstep(35.0, 60.0, far)), far, 0.0, 1.0);
}
`;

// Smooths the noise out of the shade, without bleeding across edges.
const SMOOTH = /* glsl */`
uniform sampler2D tShade;
uniform vec2 pixel;
void main() {
  vec2 here = texture2D(tShade, vUv).xy;
  float sum = 0.0, weight = 0.0;
  for (int x = -2; x < 2; x++)
    for (int y = -2; y < 2; y++) {
      vec2 s = texture2D(tShade, vUv + (vec2(x, y) + 0.5) * pixel).xy;
      float w = max(1.0 - abs(s.y - here.y) / (0.04 * here.y + 0.05), 0.0) + 1e-4;
      sum += s.x * w;
      weight += w;
    }
  gl_FragColor = vec4(sum / weight, here.y, 0.0, 1.0);
}
`;

// Light from the sky around the sun, smeared away from it: blocked where things stand.
const SHAFTS = /* glsl */`
uniform sampler2D tDepth;
uniform vec2 sun;     // where the sun is on the picture
uniform float shape;  // width over height
void main() {
  vec2 step_ = (sun - vUv) / 40.0;
  step_ *= min(1.0, 0.022 / max(length(step_), 1e-5));
  vec2 p = vUv + step_ * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float light = 0.0, weight = 1.0, all = 0.0;
  for (int i = 0; i < 40; i++) {
    vec2 away = (p - sun) * vec2(shape, 1.0);
    float open = step(0.999999, texture2D(tDepth, p).x);
    light += open * exp(-dot(away, away) * 90.0) * weight;
    all += weight;
    weight *= 0.96;
    p += step_;
  }
  vec2 from = (vUv - sun) * vec2(shape, 1.0);
  gl_FragColor = vec4(vec3(light / all * exp(-dot(from, from) * 4.0)), 1.0); // stays around the sun
}
`;

const FINISH = /* glsl */`
#include <common>
#include <dithering_pars_fragment>
uniform sampler2D tScene;
uniform sampler2D tShade;
uniform sampler2D tShafts;
uniform vec2 soft;   // one shaft pixel, in uv
uniform vec3 shaftColor;
void main() {
  vec3 color = texture2D(tScene, vUv).rgb;
  color *= mix(1.0, texture2D(tShade, vUv).x, 0.85);
  float light = texture2D(tShafts, vUv + soft).x + texture2D(tShafts, vUv - soft).x
    + texture2D(tShafts, vUv + vec2(soft.x, -soft.y)).x + texture2D(tShafts, vUv - vec2(soft.x, -soft.y)).x;
  color += shaftColor * light * 0.25;
  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <dithering_fragment>
}
`;

export function createPost(renderer, world, camera) {
  const depth = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  const scene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: depth });
  const small = (type = THREE.HalfFloatType) => new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
  const rough = small(), shade = small(), shafts = small();
  const unproject = camera.projectionMatrixInverse;
  const size = new THREE.Vector2(), sun = new THREE.Vector3(), view = new THREE.Vector3();

  const occlude = pass({ tDepth: depth, unproject, pixel: new THREE.Vector2(), zoom: 1 }, SHADE);
  const blur = pass({ tShade: rough.texture, pixel: new THREE.Vector2() }, SMOOTH);
  const streak = pass({ tDepth: depth, sun: new THREE.Vector2(), shape: 1 }, SHAFTS);
  const finish = pass({ tScene: scene.texture, tShade: shade.texture, tShafts: shafts.texture, soft: new THREE.Vector2(), shaftColor: new THREE.Color() }, FINISH);
  finish.material.dithering = true;
  const tint = new THREE.Color(SUN_COLOR);

  const draw = (quad, target) => {
    renderer.setRenderTarget(target);
    quad.render(renderer);
  };

  return {
    setSize() {
      renderer.getDrawingBufferSize(size);
      const w = size.x, h = size.y, hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
      scene.setSize(w, h);
      rough.setSize(hw, hh);
      shade.setSize(hw, hh);
      shafts.setSize(Math.ceil(w / 4), Math.ceil(h / 4));
      finish.material.uniforms.soft.value.set(4 / w, 4 / h);
      occlude.material.uniforms.pixel.value.set(2 / w, 2 / h);
      blur.material.uniforms.pixel.value.set(1 / hw, 1 / hh);
      streak.material.uniforms.shape.value = w / h;
    },
    render() {
      renderer.setRenderTarget(scene);
      renderer.render(world, camera);
      // One half-size pixel is two of the full picture's.
      occlude.material.uniforms.zoom.value = camera.projectionMatrix.elements[5] * size.y * 0.25;
      draw(occlude, rough);
      draw(blur, shade);
      // The shafts fade away as the sun leaves the view.
      const ahead = camera.getWorldDirection(view).dot(SUN_DIRECTION);
      const strength = THREE.MathUtils.smoothstep(ahead, 0.3, 0.75);
      finish.material.uniforms.shaftColor.value.copy(tint).multiplyScalar(strength * 0.7);
      if (strength > 0) {
        sun.copy(camera.getWorldPosition(view)).addScaledVector(SUN_DIRECTION, 100).project(camera);
        streak.material.uniforms.sun.value.set(sun.x * 0.5 + 0.5, sun.y * 0.5 + 0.5);
        draw(streak, shafts);
      }
      draw(finish, null);
    },
  };
}
