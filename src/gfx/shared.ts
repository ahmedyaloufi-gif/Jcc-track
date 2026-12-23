import * as THREE from 'three';

/** Uniforms shared by every custom material, so one write per frame updates them all. */
export const G = {
  uTime: { value: 0 },
  uLight: { value: null as THREE.Texture | null },
  uLightBox: { value: new THREE.Vector4() },
  uNoise: { value: null as THREE.Texture | null },
  uHeadPos: { value: [new THREE.Vector3(), new THREE.Vector3()] },
  uHeadDir: { value: [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1)] },
  uTailPos: { value: [new THREE.Vector3(), new THREE.Vector3()] },
  uTailOn: { value: new THREE.Vector2(1, 1) },
  uCarSide: { value: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0)] },
  uFog: { value: new THREE.Color(0.017, 0.021, 0.029) },
  uFogD: { value: 0.0021 },
};

export const COMMON = /* glsl */ `
uniform float uTime;
uniform sampler2D uLight, uNoise;
uniform vec4 uLightBox;
uniform vec3 uHeadPos[2], uHeadDir[2], uTailPos[2], uCarSide[2];
uniform vec2 uTailOn;
uniform vec3 uFog;
uniform float uFogD;
const vec3 COLD = vec3(0.84, 0.93, 1.0);
const vec3 RED = vec3(1.0, 0.035, 0.02);
// r: floodlight strength on the ground, gb: horizontal direction towards the light.
vec3 flood(vec2 xz) { return texture2D(uLight, (xz - uLightBox.xy) * uLightBox.zw).rgb; }
vec3 headLight(vec3 p, vec3 n, float wrap) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 2; i++) {
    vec3 d = p - uHeadPos[i]; float r2 = dot(d, d); vec3 l = d / sqrt(r2 + 0.01);
    float cone = smoothstep(0.72, 0.985, dot(l, uHeadDir[i]));
    sum += vec3(1.0, 0.98, 0.94) * cone * max(0.0, mix(dot(n, -l), 1.0, wrap)) * 60.0 / (r2 + 18.0);
  }
  return sum;
}
vec3 tailLight(vec3 p, vec3 n, float wrap) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 2; i++) {
    vec3 d = p - uTailPos[i]; float r2 = dot(d, d); vec3 l = d / sqrt(r2 + 0.01);
    float back = smoothstep(-0.25, 0.5, dot(l, -uHeadDir[i]));
    sum += RED * uTailOn[i] * back * max(0.0, mix(dot(n, -l), 1.0, wrap)) * 4.6 / (r2 + 1.6);
  }
  return sum;
}
vec3 haze(vec3 c, vec3 p) {
  float d = distance(p, cameraPosition), f = 1.0 - exp(-d * uFogD);
  float glow = 1.0 + 1.5 * min(1.5, flood(p.xz).r);
  return mix(c, uFog * glow, f);
}
`;

export interface WorldOpts {
  color?: THREE.ColorRepresentation; map?: THREE.Texture; emissiveMap?: THREE.Texture; emissive?: number;
  emissiveColor?: THREE.ColorRepresentation;
  instanced?: boolean; tint?: boolean; alpha?: boolean; opacity?: number; doubleSide?: boolean;
  crowd?: boolean; sheen?: number;
}

/** Cheap lit material for all scenery: baked floodlight map, car lights, haze, a little wet sheen. */
export function worldMaterial(o: WorldOpts = {}) {
  const defines: Record<string, number> = {};
  if (o.map) defines.HAS_MAP = 1;
  if (o.emissiveMap) defines.HAS_EMAP = 1;
  if (o.alpha) defines.HAS_ALPHA = 1;
  if (o.crowd) defines.CROWD = 1;
  return new THREE.ShaderMaterial({
    defines,
    transparent: !!o.alpha, depthWrite: !o.alpha, side: o.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    uniforms: {
      ...G,
      uColor: { value: new THREE.Color(o.color ?? '#ffffff') }, uMap: { value: o.map ?? null }, uEMap: { value: o.emissiveMap ?? null },
      uEmissive: { value: new THREE.Color(o.emissiveColor ?? '#ffffff').multiplyScalar(o.emissive ?? 0) },
      uOpacity: { value: o.opacity ?? 1 }, uSheen: { value: o.sheen ?? 0.25 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vW, vN, vTint; varying vec2 vUv; varying float vSeed;
      uniform float uTime;
      void main() {
        vec4 p = vec4(position, 1.0); vec3 n = normal; vTint = vec3(1.0); vSeed = 0.0;
        #ifdef USE_INSTANCING
          p = instanceMatrix * p; n = mat3(instanceMatrix) * n;
          vSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.98, 78.23))) * 43758.5);
        #endif
        #ifdef CROWD
          p.y += max(0.0, sin(uTime * (5.0 + vSeed * 4.0) + vSeed * 40.0)) * 0.12 * step(0.45, vSeed) * step(0.05, position.y);
          vSeed = position.y > 0.62 ? -1.0 : vSeed;
        #endif
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #endif
        p = modelMatrix * p; vW = p.xyz; vN = normalize(mat3(modelMatrix) * n); vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * p;
      }`,
    fragmentShader: COMMON + /* glsl */ `
      varying vec3 vW, vN, vTint; varying vec2 vUv; varying float vSeed;
      uniform vec3 uColor, uEmissive; uniform sampler2D uMap, uEMap; uniform float uOpacity, uSheen;
      void main() {
        vec3 a = uColor * vTint; float al = uOpacity;
        #ifdef CROWD
          if (vSeed < 0.0) a = vec3(0.42, 0.27, 0.2);
        #endif
        #ifdef HAS_MAP
          vec4 m = texture2D(uMap, vUv); a *= m.rgb; al *= m.a;
        #endif
        vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0), v = normalize(cameraPosition - vW);
        vec3 f = flood(vW.xz);
        vec3 l = normalize(vec3(f.y, 0.75, f.z));
        float nl = max(0.0, dot(n, l)) * 0.75 + 0.3;
        vec3 c = a * (COLD * (f.r * nl + 0.035) + headLight(vW, n, 0.15) + tailLight(vW, n, 0.2));
        vec3 h = normalize(l + v);
        c += COLD * f.r * uSheen * (pow(max(0.0, dot(n, h)), 50.0) * 0.9 + 0.05 * pow(1.0 - max(0.0, dot(n, v)), 4.0));
        vec3 e = uEmissive;
        #ifdef HAS_EMAP
          e *= texture2D(uEMap, vUv).rgb;
        #endif
        #ifdef CROWD
          e += vec3(9.0) * step(0.9993, fract(sin(vSeed * 91.7 + floor(uTime * 9.0)) * 4375.5)) * step(0.0, vSeed);
        #endif
        c = haze(c + e, vW);
        gl_FragColor = vec4(c, al);
      }`,
  });
}

/** Additive light glows (lamps, car lights) as camera-facing sprites. */
export class Glows {
  mesh: THREE.InstancedMesh;
  private color: THREE.InstancedBufferAttribute;
  private m = new THREE.Matrix4();
  constructor(count: number, private size: (i: number) => number, pull = 0.6) {
    const geo = new THREE.PlaneGeometry(1, 1);
    this.color = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    geo.setAttribute('aColor', this.color);
    this.mesh = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aColor; varying vec3 vC; varying vec2 vP;
        void main() {
          vec4 c = viewMatrix * vec4(instanceMatrix[3].xyz, 1.0); float s = instanceMatrix[0][0];
          c.xyz *= 1.0 - min(0.5, ${pull.toFixed(2)} / max(0.1, length(c.xyz)));
          c.xy += position.xy * s; vP = position.xy * 2.0; vC = aColor * exp(-length(c.xyz) * 0.0015);
          gl_Position = projectionMatrix * c;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vC; varying vec2 vP;
        void main() {
          float r = length(vP); if (r > 1.0) discard;
          float g = pow(1.0 - r, 3.0) * 0.35 + 0.02 / (r * r * 30.0 + 0.02) * (1.0 - r);
          gl_FragColor = vec4(vC * g, 1.0);
        }`,
    }), count);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
  }
  set(i: number, x: number, y: number, z: number, r: number, g: number, b: number) {
    this.m.makeScale(this.size(i), 1, 1).setPosition(x, y, z);
    this.mesh.setMatrixAt(i, this.m); this.color.setXYZ(i, r, g, b);
  }
  commit() { this.mesh.instanceMatrix.needsUpdate = true; this.color.needsUpdate = true; }
}
