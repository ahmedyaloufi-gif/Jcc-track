import * as THREE from 'three';
import { makeRng } from '../util';
import { COMMON, G } from './shared';

const DEPTH = /* glsl */ `
  uniform sampler2D uDepth; uniform vec2 uNearFar;
  float sceneZ() { float d = texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r; return uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x)); }`;

function quads(count: number, seed: number) {
  const g = new THREE.InstancedBufferGeometry(), r = makeRng(seed), s = new Float32Array(count * 4);
  for (let i = 0; i < s.length; i++) s[i] = r();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(s, 4));
  return g;
}

/** Falling streaks in a box that wraps around the camera, plus splashes on the ground. */
export class Rain {
  group = new THREE.Group();
  streaks: THREE.InstancedBufferGeometry; splashes: THREE.InstancedBufferGeometry;
  uniforms = {
    ...G, uDepth: { value: null as THREE.Texture | null }, uNearFar: { value: new THREE.Vector2() },
    uCamVel: { value: new THREE.Vector3() }, uAspect: { value: 1.78 }, uShutter: { value: 0.016 }, uFovScale: { value: 1 }, uCentre: { value: new THREE.Vector3() },
  };
  constructor(readonly maxStreaks = 7000, readonly maxSplashes = 2600) {
    this.streaks = quads(maxStreaks, 3); this.splashes = quads(maxSplashes, 5);
    const opts = { uniforms: this.uniforms, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending };
    const streak = new THREE.Mesh(this.streaks, new THREE.ShaderMaterial({ ...opts,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; uniform float uTime, uShutter, uFovScale, uAspect; uniform vec3 uCamVel, uCentre;
        varying float vA, vZ, vX; varying vec3 vW;
        void main() {
          vec3 box = vec3(26.0, 15.0, 26.0), fall = vec3(1.8, -10.5 - aSeed.w * 2.5, 0.7);
          vec3 p = aSeed.xyz * box + fall * uTime;
          p = mod(p - uCentre + box * 0.5, box) - box * 0.5 + uCentre;
          vec3 q = p - (fall - uCamVel) * uShutter;      // where the drop was, seen from the moving camera
          vec4 a = viewMatrix * vec4(p, 1.0), b = viewMatrix * vec4(q, 1.0);
          vA = 0.0; vZ = vX = 0.0; vW = p; gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          if (a.z > -0.35 || b.z > -0.35) return;
          vec4 ca = projectionMatrix * a, cb = projectionMatrix * b;
          vec2 sa = ca.xy / ca.w, sb = cb.xy / cb.w, d = (sb - sa) * vec2(uAspect, 1.0); float len = length(d);
          vec2 nrm = len > 1e-5 ? vec2(-d.y, d.x) / len : vec2(1.0, 0.0);
          vec4 c = mix(ca, cb, position.y);
          float w = max(0.0021 * uFovScale / -a.z, 0.0011);
          c.xy += nrm / vec2(uAspect, 1.0) * position.x * w * c.w;
          vA = clamp(0.95 / (1.0 + len * 4.0), 0.12, 0.7) * smoothstep(0.35, 1.6, -a.z) * smoothstep(13.0, 8.0, length(p - uCentre));
          vZ = -a.z; vX = position.x; gl_Position = c;
        }`,
      fragmentShader: COMMON + DEPTH + /* glsl */ `
        varying float vA, vZ, vX; varying vec3 vW;
        void main() {
          if (sceneZ() < vZ) discard;
          vec3 f = flood(vW.xz);
          vec3 c = COLD * (0.08 + 0.4 * f.r) + headLight(vW, vec3(0.0), 1.0) * 0.22 + tailLight(vW, vec3(0.0), 1.0) * 0.3;
          gl_FragColor = vec4(c * vA * (1.0 - vX * vX), 1.0);
        }` }));
    const splash = new THREE.Mesh(this.splashes, new THREE.ShaderMaterial({ ...opts,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; uniform float uTime; uniform vec3 uCentre; varying float vT, vZ, vJet; varying vec2 vP; varying vec3 vW;
        void main() {
          float c = uTime * (2.6 + aSeed.w) + aSeed.z * 9.0, n = floor(c); vT = fract(c);
          vec2 box = vec2(34.0), q = fract(aSeed.xy + vec2(n * 0.618, n * 0.414) + aSeed.z) * box;
          q = mod(q - uCentre.xz + box * 0.5, box) - box * 0.5 + uCentre.xz;
          // Even drops spread as a ring on the surface, odd ones throw up a thin jet.
          vec2 o = vec2(position.x, position.y * 2.0 - 1.0); float jet = step(0.55, aSeed.w);
          vec3 p = vec3(q.x, 0.01, q.y); vW = p; vP = o; vJet = jet;
          if (jet < 0.5) p.xz += o * (0.015 + 0.05 * vT);
          vec4 v = viewMatrix * vec4(p, 1.0);
          if (jet > 0.5) v.xy += vec2(o.x * 0.006, position.y * 0.075 * vT * (1.0 - vT) * 4.0);
          vZ = -v.z;
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: COMMON + DEPTH + /* glsl */ `
        varying float vT, vZ, vJet; varying vec2 vP; varying vec3 vW;
        void main() {
          if (sceneZ() < vZ - 0.05) discard;
          float ring = smoothstep(0.3, 0.0, abs(length(vP) - 0.68)), jet = (1.0 - vP.x * vP.x) * smoothstep(1.0, -0.6, vP.y);
          float a = mix(ring * 0.42, jet * 0.6, vJet) * (1.0 - vT) * smoothstep(20.0, 7.0, vZ);
          vec3 c = COLD * (0.04 + 0.4 * flood(vW.xz).r) + headLight(vW, vec3(0.0), 1.0) * 0.2 + tailLight(vW, vec3(0.0), 1.0) * 0.2;
          gl_FragColor = vec4(c * a, 1.0);
        }` }));
    streak.frustumCulled = splash.frustumCulled = false;
    this.group.add(streak, splash);
  }
  set amount(k: number) { this.streaks.instanceCount = Math.floor(this.maxStreaks * k); this.splashes.instanceCount = Math.floor(this.maxSplashes * k); }
}
