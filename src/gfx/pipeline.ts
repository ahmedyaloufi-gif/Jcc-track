import * as THREE from 'three';
import type { Spray } from './spray';
import type { Rain } from './rain';
import { roadUniforms } from '../world/road';

export type Quality = 'low' | 'medium' | 'high';
export const QUALITY = {
  low: { mirror: 0.35, msaa: 0, spray: 0.3, rain: 0.35, dof: 8, blur: 6, density: 0.55, pixels: 1.0e6 },
  medium: { mirror: 0.5, msaa: 0, spray: 0.4, rain: 0.65, dof: 14, blur: 9, density: 0.8, pixels: 2.1e6 },
  high: { mirror: 0.6, msaa: 4, spray: 0.5, rain: 1, dof: 24, blur: 12, density: 1, pixels: 2.6e6 },
} as const;

export interface View {
  camera: THREE.PerspectiveCamera;
  focus: number;     // metres
  aperture: number;  // blur strength, 0 = everything sharp
  lens: number;      // droplets on the lens, 0..1
  shutter: number;   // seconds of motion blur
  exposure: number;
  velocity: THREE.Vector3;
  cut: boolean;      // first frame of a new shot
}

/** Layer 1 is skipped by the mirrored render (crowd, fences, distant trees). */
export const NO_MIRROR = 1;

const VERT = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const HDR = { type: THREE.HalfFloatType, depthBuffer: false } as const;

export class Pipeline {
  renderScale = 1;
  quality: Quality = 'high';
  private W = 2; private H = 2;
  private main!: THREE.WebGLRenderTarget; private mirror!: THREE.WebGLRenderTarget; private mirrorV!: THREE.WebGLRenderTarget; private mirrorT!: THREE.WebGLRenderTarget;
  private spray!: THREE.WebGLRenderTarget; private vel!: THREE.WebGLRenderTarget;
  private a!: THREE.WebGLRenderTarget; private b!: THREE.WebGLRenderTarget; private ldr!: THREE.WebGLRenderTarget;
  private bloom: THREE.WebGLRenderTarget[] = [];
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mirrorCam = new THREE.PerspectiveCamera();
  private prevVP = new THREE.Matrix4(); private vp = new THREE.Matrix4(); private tmp = new THREE.Matrix4();
  private frame = 0; private clock = 0;
  private overlay = new THREE.Scene(); private sprayScene = new THREE.Scene();
  private pass: Record<string, THREE.ShaderMaterial>;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private velScene: THREE.Scene, private sprayFx: Spray, private rain: Rain) {
    this.overlay.add(rain.group); this.sprayScene.add(sprayFx.mesh);
    this.quad.frustumCulled = false;
    const mk = (uniforms: Record<string, THREE.IUniform>, fragmentShader: string) => new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: 'varying vec2 vUv;\n' + fragmentShader, depthTest: false, depthWrite: false });
    const u = (...names: string[]) => Object.fromEntries(names.map(n => [n, { value: null as unknown }])) as Record<string, THREE.IUniform>;
    const Z = `uniform vec2 uNearFar; float linZ(float d) { return uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x)); }`;
    this.pass = {
      vblur: mk({ ...u('t'), uStep: { value: 0 } }, `uniform sampler2D t; uniform float uStep;
        void main() { vec3 c = vec3(0.0); float w = 0.0;
          for (int i = -7; i <= 7; i++) { float x = float(i), g = exp(-x * x / 22.0); c += min(texture2D(t, vUv + vec2(0.0, x * uStep)).rgb, vec3(60.0)) * g; w += g; }
          gl_FragColor = vec4(c / w, 1.0); }`),
      mix: mk(u('t', 'tSpray'), `uniform sampler2D t, tSpray; void main() { vec4 s = texture2D(tSpray, vUv); vec3 c = min(texture2D(t, vUv).rgb, vec3(80.0)); gl_FragColor = vec4(c * (1.0 - s.a) + s.rgb, 1.0); }`),
      motion: mk({ ...u('t', 'tDepth', 'tVel', 'uReproj', 'uRes'), uAmount: { value: 1 }, uTaps: { value: 12 }, uFrame: { value: 0 } }, `
        uniform sampler2D t, tDepth, tVel; uniform mat4 uReproj; uniform vec2 uRes; uniform float uAmount, uFrame; uniform int uTaps;
        vec4 velAt(vec2 uv) {
          vec4 v = texture2D(tVel, uv); if (v.b > 0.5) return v;
          float d = texture2D(tDepth, uv).r; vec4 c = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0), p = uReproj * c;
          return vec4((c.xy - p.xy / p.w) * 0.5, 0.0, 1.0);
        }
        void main() {
          vec4 me = velAt(vUv); float car = step(0.5, me.b); vec2 v = me.xy;
          // Let a moving car smear over its own outline.
          if (car < 0.5) for (int i = 0; i < 8; i++) { float a = float(i) * 0.785; vec4 q = texture2D(tVel, vUv + vec2(cos(a), sin(a) * 1.7) * 0.012); if (q.b > 0.5 && dot(q.xy, q.xy) > dot(v, v) * 1.2) v = q.xy; }
          v *= uAmount; float l = length(v); if (l > 0.09) v *= 0.09 / l;
          vec3 base = texture2D(t, vUv).rgb;
          if (length(v * uRes) < 0.7) { gl_FragColor = vec4(base, 1.0); return; }
          float j = fract(52.98 * fract(dot(gl_FragCoord.xy + uFrame * 5.6, vec2(0.0671, 0.00584)))) - 0.5;
          vec3 sum = base; float w = 1.0;
          for (int i = 0; i < uTaps; i++) {
            vec2 p = vUv + v * ((float(i) + 0.5 + j) / float(uTaps) - 0.5);
            if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) continue;
            float isCar = step(0.5, texture2D(tVel, p).b), k = 1.0;
            if (isCar > car) k = min(1.0, length(texture2D(tVel, p).xy * uAmount) / max(l, 1e-4)); // a tracked car stays crisp
            if (isCar < car) k = 0.35;
            sum += min(texture2D(t, p).rgb, vec3(40.0)) * k; w += k;
          }
          gl_FragColor = vec4(sum / w, 1.0);
        }`),
      dof: mk({ ...u('t', 'tDepth', 'uNearFar', 'uRes'), uFocus: { value: 10 }, uAperture: { value: 0 }, uTaps: { value: 24 } }, `
        uniform sampler2D t, tDepth; uniform vec2 uRes; uniform float uFocus, uAperture; uniform int uTaps; ${Z}
        float coc(float z) { return clamp((z - uFocus) / z * uAperture, -1.0, 1.0); }
        void main() {
          float z = linZ(texture2D(tDepth, vUv).r), c = coc(z), R = uRes.y * 0.013;
          vec3 sum = texture2D(t, vUv).rgb; float w = 1.0;
          float rot = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5) * 6.283;
          for (int i = 0; i < uTaps; i++) {
            float r = sqrt((float(i) + 0.5) / float(uTaps)), a = float(i) * 2.39996 + rot;
            vec2 p = vUv + vec2(cos(a), sin(a)) * r * R / uRes;
            float zs = linZ(texture2D(tDepth, p).r), cs = coc(zs), reach = zs < z ? abs(cs) : min(abs(cs), abs(c));
            float k = smoothstep(r - 0.15, r + 0.1, reach);
            sum += min(texture2D(t, p).rgb, vec3(30.0)) * k; w += k;
          }
          gl_FragColor = vec4(sum / w, 1.0);
        }`),
      down: mk({ ...u('t', 'uPx'), uFirst: { value: 0 } }, `uniform sampler2D t; uniform vec2 uPx; uniform float uFirst;
        vec3 s(vec2 o) { vec3 c = texture2D(t, vUv + o * uPx).rgb; if (uFirst > 0.5) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(0.5, 2.2, l) / (1.0 + l * 0.035); } return c; }
        void main() { gl_FragColor = vec4(s(vec2(0.0)) * 0.25 + (s(vec2(1.0)) + s(vec2(-1.0)) + s(vec2(1.0, -1.0)) + s(vec2(-1.0, 1.0))) * 0.125
          + (s(vec2(2.0, 0.0)) + s(vec2(-2.0, 0.0)) + s(vec2(0.0, 2.0)) + s(vec2(0.0, -2.0))) * 0.0625, 1.0); }`),
      up: mk({ ...u('t', 'uPx') }, `uniform sampler2D t; uniform vec2 uPx; vec3 s(float x, float y) { return texture2D(t, vUv + vec2(x, y) * uPx).rgb; }
        void main() { gl_FragColor = vec4((s(0.0, 0.0) * 4.0 + (s(1.0, 0.0) + s(-1.0, 0.0) + s(0.0, 1.0) + s(0.0, -1.0)) * 2.0 + s(1.0, 1.0) + s(-1.0, 1.0) + s(1.0, -1.0) + s(-1.0, -1.0)) / 16.0, 1.0); }`),
      final: mk({ ...u('t', 'tBloom', 'uRes'), uTime: { value: 0 }, uLens: { value: 0 }, uExposure: { value: 1 } }, `
        uniform sampler2D t, tBloom; uniform vec2 uRes; uniform float uTime, uLens, uExposure;
        vec3 h3(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
        // Returns the refraction offset of beads stuck to and running over the lens.
        vec3 beads(vec2 p, float size, float run, float seed) {
          vec2 q = p * size; float col = floor(q.x); vec3 hc = h3(vec2(col, seed));
          q.y += run * uTime * (0.35 + hc.x) + hc.y * 9.0;
          vec2 id = floor(q), f = fract(q) - 0.5; vec3 h = h3(id + seed);
          float life = fract(uTime * (0.10 + 0.12 * h.z) + h.x), on = step(run > 0.0 ? 0.72 : 0.45, h.y) * smoothstep(0.0, 0.06, life) * smoothstep(1.0, 0.55, life);
          vec2 c = (h.xz - 0.5) * 0.55; f -= c; f.x += sin(q.y * 5.0 + h.x * 6.0) * 0.03; f.y *= run > 0.0 ? 0.62 : 0.9;
          f += vec2(sin(f.y * 17.0 + h.z * 9.0), cos(f.x * 15.0 + h.x * 9.0)) * 0.022; float r = 0.08 + 0.2 * h.z * h.z, d = length(f) / r, m = smoothstep(1.0, 0.8, d) * on;
          float trail = run > 0.0 ? smoothstep(0.05, 0.0, abs(f.x)) * smoothstep(0.0, 0.4, f.y) * smoothstep(0.55, 0.3, f.y) * on * 0.4 : 0.0;
          return vec3(-f / r * (0.25 + 0.75 * d) * m, max(m, trail));
        }
        vec3 aces(vec3 v) {
          v = mat3(0.59719, 0.076, 0.0284, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * v;
          v = (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
          return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * v, 0.0, 1.0);
        }
        void main() {
          vec2 uv = vUv, p = vec2((uv.x - 0.5) * uRes.x / uRes.y, uv.y - 0.5); float bead = 0.0;
          if (uLens > 0.01) {
            vec3 b = beads(p, 15.0, 0.0, 3.0) * 0.9; vec3 b2 = beads(p + 3.3, 31.0, 0.0, 8.0); vec3 b3 = beads(p * vec2(1.0, 0.8), 13.0, 1.6, 5.0);
            vec3 q = b3.z > 0.05 ? b3 : b.z > 0.05 ? b : b2 * vec3(0.5, 0.5, 0.8);
            uv += q.xy * 0.085 * uLens; bead = q.z * uLens;
          }
          vec3 c = texture2D(t, uv).rgb, bl = texture2D(tBloom, uv).rgb;
          c = mix(c, c * 0.72 + bl * 0.4, bead);
          c += bl * 0.36;
          vec2 e = vUv - 0.5; c *= 1.0 - dot(e, e) * 0.95;
          c = aces(c * uExposure * 1.75);
          c = mix(c, c * vec3(0.94, 1.0, 1.05), 0.5);
          c = mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
          float g = h3(gl_FragCoord.xy + fract(uTime * 7.31) * 640.0).x - 0.5;
          c += g * 0.045 * (1.0 - 0.6 * dot(c, vec3(0.33)));
          gl_FragColor = vec4(c, 1.0);
        }`),
      fxaa: mk(u('t', 'uPx'), `uniform sampler2D t; uniform vec2 uPx; float L(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
        void main() {
          vec3 m = texture2D(t, vUv).rgb; float a = L(texture2D(t, vUv + vec2(-1.0, -1.0) * uPx).rgb), b = L(texture2D(t, vUv + vec2(1.0, -1.0) * uPx).rgb),
            c = L(texture2D(t, vUv + vec2(-1.0, 1.0) * uPx).rgb), d = L(texture2D(t, vUv + uPx).rgb), l = L(m);
          float lo = min(l, min(min(a, b), min(c, d))), hi = max(l, max(max(a, b), max(c, d)));
          vec2 dir = vec2(-((a + b) - (c + d)), (a + c) - (b + d));
          float k = 1.0 / (min(abs(dir.x), abs(dir.y)) + max((a + b + c + d) * 0.03125, 0.0078));
          dir = clamp(dir * k, -8.0, 8.0) * uPx;
          vec3 A = 0.5 * (texture2D(t, vUv + dir * (1.0 / 3.0 - 0.5)).rgb + texture2D(t, vUv + dir * (2.0 / 3.0 - 0.5)).rgb);
          vec3 B = A * 0.5 + 0.25 * (texture2D(t, vUv - dir * 0.5).rgb + texture2D(t, vUv + dir * 0.5).rgb); float q = L(B);
          gl_FragColor = vec4(hi - lo < 0.06 ? m : (q < lo || q > hi ? A : B), 1.0);
        }`),
    };
    this.pass.up.blending = THREE.AdditiveBlending; this.pass.up.transparent = true;
  }

  /** Allocates buffers for a window of w x h real pixels. */
  resize(w: number, h: number) {
    const q = QUALITY[this.quality], fit = Math.min(1, Math.sqrt(q.pixels / (w * h))) * this.renderScale;
    this.W = Math.max(64, Math.round(w * fit)); this.H = Math.max(64, Math.round(h * fit));
    [this.main, this.mirror, this.mirrorV, this.mirrorT, this.spray, this.vel, this.a, this.b, this.ldr, ...this.bloom].forEach(t => { t?.depthTexture?.dispose(); t?.dispose(); });
    const { W, H } = this, rt = (sx: number, o: THREE.RenderTargetOptions = {}) => new THREE.WebGLRenderTarget(Math.max(2, Math.round(W * sx)), Math.max(2, Math.round(H * sx)), { ...HDR, ...o });
    const depth = new THREE.DepthTexture(W, H, THREE.UnsignedIntType); depth.minFilter = depth.magFilter = THREE.NearestFilter;
    this.main = rt(1, { depthBuffer: true, samples: q.msaa, depthTexture: depth });
    const mip = { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter };
    this.mirror = rt(q.mirror, { depthBuffer: true, ...mip }); this.mirrorT = rt(q.mirror * 0.7); this.mirrorV = rt(q.mirror * 0.7, mip);
    this.spray = rt(q.spray); this.vel = rt(0.5, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.a = rt(1); this.b = rt(1); this.ldr = rt(1, { type: THREE.UnsignedByteType });
    this.bloom = [0.5, 0.25, 0.125, 0.0625, 0.03125, 0.0156].map(s => rt(s));
    this.sprayFx.scale = W / this.spray.width; this.sprayFx.density = q.density;
    this.rain.amount = q.rain;
  }

  get size() { return [this.W, this.H]; }

  private run(name: string, target: THREE.WebGLRenderTarget | null, set: Record<string, unknown>) {
    const m = this.pass[name];
    for (const k in set) m.uniforms[k].value = set[k];
    this.quad.material = m;
    this.renderer.setRenderTarget(target); this.renderer.render(this.quad, this.quadCam);
  }

  render(v: View, frameDt: number) {
    const r = this.renderer, cam = v.camera, q = QUALITY[this.quality], res = new THREE.Vector2(this.W, this.H);
    this.frame = (this.frame + 1) % 1024; this.clock += Math.min(0.1, frameDt);
    cam.aspect = this.W / this.H; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
    cam.layers.enableAll();
    r.autoClear = false;

    // 1. The world mirrored in the wet ground. Flipping x keeps triangle winding intact; the road shader flips it back.
    const mc = this.mirrorCam;
    mc.matrixAutoUpdate = mc.matrixWorldAutoUpdate = false;
    mc.projectionMatrix.copy(cam.projectionMatrix); mc.projectionMatrixInverse.copy(cam.projectionMatrixInverse);
    mc.matrixWorldInverse.makeScale(-1, 1, 1).multiply(cam.matrixWorldInverse).multiply(this.tmp.makeScale(1, -1, 1));
    mc.matrixWorld.copy(mc.matrixWorldInverse).invert();
    mc.layers.set(0);
    const ground = this.scene.getObjectByName('ground')!;
    ground.visible = false;
    r.setRenderTarget(this.mirror); r.clear(); r.render(this.scene, mc);
    ground.visible = true;
    this.run('vblur', this.mirrorT, { t: this.mirror.texture, uStep: 0.0035 });
    this.run('vblur', this.mirrorV, { t: this.mirrorT.texture, uStep: 0.0125 });
    roadUniforms.uMirror.value = this.mirror.texture; roadUniforms.uMirrorV.value = this.mirrorV.texture; roadUniforms.uRes.value.copy(res);

    // 2. The scene itself.
    r.setRenderTarget(this.main); r.clear(); r.render(this.scene, cam);
    const depth = this.main.depthTexture!, nf = new THREE.Vector2(cam.near, cam.far);

    // 3. Spray at reduced resolution, faded against scene depth, then rain on top.
    this.sprayFx.uniforms.uDepth.value = depth; this.sprayFx.uniforms.uNearFar.value.copy(nf);
    r.setRenderTarget(this.spray); r.setClearColor(0, 0); r.clear(); r.render(this.sprayScene, cam);
    this.run('mix', this.a, { t: this.main.texture, tSpray: this.spray.texture });
    const ru = this.rain.uniforms;
    ru.uDepth.value = depth; ru.uNearFar.value.copy(nf); ru.uCamVel.value.copy(v.velocity); ru.uAspect.value = cam.aspect;
    ru.uFovScale.value = 1 / Math.tan((cam.fov * Math.PI) / 360); ru.uCentre.value.copy(cam.position);
    const fwd = new THREE.Vector3(); cam.getWorldDirection(fwd); ru.uCentre.value.addScaledVector(fwd, Math.min(30, 6 * ru.uFovScale.value));
    r.render(this.overlay, cam);

    // 4. Motion vectors: cars from their own movement, everything else from the camera.
    this.vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    if (v.cut) this.prevVP.copy(this.vp);
    this.velScene.traverse(o => {
      const m = (o as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
      if (m) { m.uniforms.uPrevVP.value = this.prevVP; m.uniforms.tDepth.value = depth; m.uniforms.uScale.value = this.W / this.vel.width; }
    });
    r.setRenderTarget(this.vel); r.clear(); r.render(this.velScene, cam);
    const amount = v.cut ? 0 : Math.min(2, v.shutter / Math.max(0.002, frameDt));
    this.run('motion', this.b, { t: this.a.texture, tDepth: depth, tVel: this.vel.texture, uReproj: this.tmp.copy(this.vp).invert().premultiply(this.prevVP).clone(), uRes: res, uAmount: amount, uTaps: q.blur, uFrame: this.frame });
    this.prevVP.copy(this.vp);
    let out = this.b;
    if (v.aperture > 0.01) { this.run('dof', this.a, { t: out.texture, tDepth: depth, uNearFar: nf, uRes: res, uFocus: v.focus, uAperture: v.aperture, uTaps: q.dof }); out = this.a; }

    // 5. Bloom, grade, anti-alias.
    let src = out;
    this.bloom.forEach((b, i) => { this.run('down', b, { t: src.texture, uPx: new THREE.Vector2(1 / src.width, 1 / src.height), uFirst: i ? 0 : 1 }); src = b; });
    for (let i = this.bloom.length - 1; i > 0; i--) this.run('up', this.bloom[i - 1], { t: this.bloom[i].texture, uPx: new THREE.Vector2(1 / this.bloom[i].width, 1 / this.bloom[i].height) });
    this.run('final', this.ldr, { t: out.texture, tBloom: this.bloom[0].texture, uRes: res, uTime: this.clock, uLens: v.lens, uExposure: v.exposure });
    this.run('fxaa', null, { t: this.ldr.texture, uPx: new THREE.Vector2(1 / this.W, 1 / this.H) });
  }
}

/** Velocity-only stand-in for a car part, using its own previous transform. */
export function velocityMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uPrevVP: { value: new THREE.Matrix4() }, uPrevModel: { value: new THREE.Matrix4() }, tDepth: { value: null }, uScale: { value: 2 } },
    vertexShader: `uniform mat4 uPrevVP, uPrevModel; varying vec4 vA, vB;
      void main() { vA = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); vB = uPrevVP * uPrevModel * vec4(position, 1.0); gl_Position = vA; }`,
    fragmentShader: `uniform sampler2D tDepth; uniform float uScale; varying vec4 vA, vB;
      void main() { float d = texelFetch(tDepth, ivec2(gl_FragCoord.xy * uScale), 0).r; if (gl_FragCoord.z > d + 0.0004) discard;
        gl_FragColor = vec4((vA.xy / vA.w - vB.xy / vB.w) * 0.5, 1.0, 1.0); }`,
    side: THREE.DoubleSide,
  });
}
