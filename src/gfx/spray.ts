import * as THREE from 'three';
import { makeRng, smooth } from '../util';
import type { Race } from '../sim/race';
import { CAR } from '../sim/constants';
import { COMMON, G } from './shared';
import { puffTexture } from './textures';

const MAX = 4096;

/**
 * Tyre spray. A ring buffer of particles is written once at birth and then
 * animated entirely in the vertex shader as a function of time, so moving the
 * clock backwards replays the cloud exactly (used by the slow-motion replay).
 */
export class Spray {
  mesh: THREE.Mesh;
  density = 1;
  private a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); // xyz, birth
  private b = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); // velocity, life
  private c = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); // size0, size1, alpha, seed + kind + owner
  private head = 0; private dirty = 0; private clearAll = true;
  private carry = [0, 0]; private carry2 = [0, 0];
  private rng = makeRng(77);
  uniforms = {
    ...G, uPuff: { value: puffTexture() }, uDepth: { value: null as THREE.Texture | null },
    uNearFar: { value: new THREE.Vector2(0.1, 2000) }, uOwner: { value: new THREE.Vector2(1, 1) }, uNearFade: { value: 1 },
  };

  constructor() {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    [this.a, this.b, this.c].forEach((x, i) => { x.setUsage(THREE.DynamicDrawUsage); g.setAttribute('a' + 'ABC'[i], x); });
    g.instanceCount = MAX;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, depthTest: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: /* glsl */ `
        attribute vec4 aA, aB, aC; uniform float uTime, uNearFade; uniform vec2 uOwner;
        varying vec2 vUv, vP; varying vec3 vW, vRight, vUp; varying float vAlpha, vKind, vZ, vSize, vShade;
        void main() {
          float age = uTime - aA.w, t = age / aB.w;
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          vAlpha = 0.0; vUv = vP = vec2(0.0); vW = vRight = vUp = vec3(0.0); vKind = vZ = vSize = vShade = 0.0;
          if (age < 0.0 || t >= 1.0) return;
          float code = floor(aC.w), seed = fract(aC.w), kind = mod(code, 2.0), owner = floor(code / 2.0);
          float k = mix(1.5, 2.6, kind), e = (1.0 - exp(-k * age)) / k;
          vec3 p = aA.xyz + aB.xyz * e;
          p.y -= mix(0.45, 3.2, kind) * age * age * 0.5;
          float sw = uTime * 0.9 + seed * 60.0;
          p += vec3(sin(sw + p.z * 0.2), 0.35 * sin(sw * 1.3), cos(sw * 0.8 + p.x * 0.2)) * 0.55 * age * (1.0 - kind * 0.7);
          p.x += 0.9 * age;
          float size = mix(aC.x, aC.y, 1.0 - exp(-t * 2.6));
          p.y = max(p.y, size * 0.28);
          vec4 v = viewMatrix * vec4(p, 1.0); vZ = -v.z; vSize = size;
          float rot = seed * 6.283 + (seed - 0.5) * age * 1.4, cs = cos(rot), sn = sin(rot);
          vec2 q = position.xy; vec2 r = vec2(q.x * cs - q.y * sn, q.x * sn + q.y * cs);
          // Rooster tails are drawn out along their flight path.
          vec2 dir = (viewMatrix * vec4(aB.xyz, 0.0)).xy; float dl = length(dir);
          if (kind > 0.5 && dl > 0.01) { dir /= dl; r += dir * dot(r, dir) * min(1.1, dl * 0.05); }
          v.xy += r * size;
          vRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]); vUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vW = p + (vRight * r.x + vUp * r.y) * size;
          vP = q; vKind = kind; vShade = mix(0.55, 1.35, fract(seed * 57.0)) * mix(0.6, 1.15, smoothstep(0.2, 3.6, p.y));
          vec2 cell = vec2(mod(floor(seed * 40.0), 2.0), mod(floor(seed * 80.0), 2.0));
          vUv = (q * 0.49 + 0.5 + cell) * 0.5;
          float near = smoothstep(0.4, 1.5 + size * 1.6 * uNearFade, vZ);
          vAlpha = aC.z * smoothstep(0.0, 0.07, t) * pow(1.0 - t, 1.35) * near * mix(uOwner.x, uOwner.y, owner);
          if (vAlpha < 0.002) return;
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: COMMON + /* glsl */ `
        uniform sampler2D uPuff, uDepth; uniform vec2 uNearFar; uniform vec4 uScreen;
        varying vec2 vUv, vP; varying vec3 vW, vRight, vUp; varying float vAlpha, vKind, vZ, vSize, vShade;
        void main() {
          vec4 t = texture2D(uPuff, vUv);
          float a = t.a * vAlpha;
          if (a < 0.003) discard;
          a *= mix(1.0, 0.45 + 1.5 * t.b, vKind);
          float d = texelFetch(uDepth, ivec2(gl_FragCoord.xy * uScreen.xy), 0).r;
          float z = uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x));
          a *= clamp((z - vZ) / (0.15 + vSize * 0.55), 0.0, 1.0);
          if (a < 0.002) discard;
          vec2 q = t.rg * 2.0 - 1.0;
          vec3 n = normalize(vRight * q.x + vUp * q.y + cross(vRight, vUp) * 0.6);
          vec3 view = normalize(cameraPosition - vW), f = flood(vW.xz);
          vec3 l = normalize(vec3(f.y, 0.9, f.z));
          // Water glows when the light is behind it.
          float through = pow(max(0.0, dot(-view, l)), 3.0);
          vec3 c = COLD * f.r * (0.2 + 0.24 * max(0.0, dot(n, l)) + 0.7 * through);
          for (int i = 0; i < 2; i++) {
            vec3 e = vW - uHeadPos[i]; float r2 = dot(e, e); e /= sqrt(r2 + 0.01);
            float cone = smoothstep(0.55, 0.97, dot(e, uHeadDir[i])) + 0.02;
            float hg = 0.32 + 2.1 * pow(max(0.0, dot(e, view)), 5.0);
            c += vec3(1.0, 0.985, 0.95) * cone * hg * (0.55 + 0.45 * dot(n, -e)) * 130.0 / (r2 + 60.0);
            vec3 g = vW - uTailPos[i]; float s2 = dot(g, g); g /= sqrt(s2 + 0.01);
            float back = smoothstep(-0.5, 0.35, dot(g, -uHeadDir[i]));
            c += RED * uTailOn[i] * back * (0.6 + 0.4 * dot(n, -g)) * 5.2 / (s2 + 3.6);
          }
          c *= vShade * (0.55 + 0.75 * t.a);
          c = haze(c, vW);
          gl_FragColor = vec4(c * a, a);
        }`,
    }));
    (this.mesh.material as THREE.ShaderMaterial).uniforms.uScreen = { value: new THREE.Vector4(2, 2, 0, 0) };
    this.mesh.frustumCulled = false;
    this.clear();
  }

  set scale(v: number) { (this.mesh.material as THREE.ShaderMaterial).uniforms.uScreen.value.set(v, v, 0, 0); }

  clear() { for (let i = 0; i < MAX; i++) this.a.setW(i, -1e6); this.clearAll = true; this.carry = [0, 0]; this.carry2 = [0, 0]; }

  private put(x: number, y: number, z: number, birth: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, alpha: number, code: number) {
    const i = this.head;
    this.a.setXYZW(i, x, y, z, birth); this.b.setXYZW(i, vx, vy, vz, life);
    this.c.setXYZW(i, s0, s1, alpha, code + this.rng() * 0.999);
    this.head = (i + 1) % MAX; this.dirty++;
  }

  emit(race: Race, dt: number) {
    const R = () => this.rng() * 2 - 1, r = this.rng;
    race.cars.forEach((c, i) => {
      const v = c.speed, k = smooth(6, 78, v); // how much water is moving
      if (v < 6) return;
      const sn = Math.sin(c.yaw), cs = Math.cos(c.yaw);
      const wx = c.u * sn + c.v * cs, wz = c.u * cs - c.v * sn;
      const at = (lx: number, lz: number, back: number) => [c.x + cs * lx + sn * lz - wx * back, c.z - sn * lx + cs * lz - wz * back];

      this.carry[i] += dt * (70 + v * 2.6) * this.density;
      while (this.carry[i] > 1) {
        this.carry[i]--;
        const rear = r() < 0.68, side = r() < 0.5 ? 1 : -1, back = r() * dt;
        const [x, z] = at(side * (rear ? CAR.trackR : CAR.trackF) + R() * 0.17, (rear ? -CAR.rear : CAR.front) - 0.33, back);
        const keep = 0.3 + r() * 0.42, out = side * (0.6 + r() * 2.2) * k + R() * 0.5;
        const up = (1.6 + r() * 6.4) * (0.25 + k * 0.85) * (rear ? 1 : 0.55);
        this.put(x, 0.1 + r() * 0.15, z, race.time - back, wx * keep + cs * out, up, wz * keep - sn * out,
          0.45 + r() * 0.55, 0.1 + r() * 0.08, (0.55 + r() * 0.8) * (0.4 + k * 0.8) * (rear ? 1 : 0.7), (0.13 + 0.36 * k) * (rear ? 1 : 0.7), 1 + i * 2);
      }
      this.carry2[i] += dt * (26 + v * 2.1) * (0.35 + 0.65 * k) * this.density;
      while (this.carry2[i] > 1) {
        this.carry2[i]--;
        const back = r() * dt, [x, z] = at(R() * 0.75, -2.35 - r() * 0.5, back);
        const keep = 0.12 + r() * 0.3, out = R() * (1.2 + 3 * k);
        this.put(x, 0.3 + r() * 0.75, z, race.time - back, wx * keep + cs * out, (0.7 + r() * 4.4) * (0.3 + k), wz * keep - sn * out,
          (1.1 + r() * 1.9) * (0.45 + 0.75 * k), 0.4 + r() * 0.3, (1.7 + r() * 3.3) * (0.32 + 1.0 * k), 0.035 + 0.27 * k * k + 0.05 * k, i * 2);
      }
    });
  }

  upload() {
    if (!this.dirty && !this.clearAll) return;
    const all = this.clearAll || this.dirty >= MAX, from = (this.head - this.dirty + MAX) % MAX;
    for (const x of [this.a, this.b, this.c]) {
      x.clearUpdateRanges();
      if (!all) {
        if (from + this.dirty <= MAX) x.addUpdateRange(from * 4, this.dirty * 4);
        else { x.addUpdateRange(from * 4, (MAX - from) * 4); x.addUpdateRange(0, this.head * 4); }
      }
      x.needsUpdate = true;
    }
    this.dirty = 0; this.clearAll = false;
  }
}
