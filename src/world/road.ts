import * as THREE from 'three';
import { HALF_WIDTH, KERB_WIDTH, type Track } from '../sim/track';
import { COMMON, G } from '../gfx/shared';
import { asphaltTexture } from '../gfx/textures';

export const roadUniforms = {
  ...G,
  uAsphalt: { value: null as THREE.Texture | null },
  uMirror: { value: null as THREE.Texture | null },
  uMirrorV: { value: null as THREE.Texture | null },
  uRes: { value: new THREE.Vector2(1, 1) },
  uLen: { value: 1 },
};

/** One ribbon from barrier to barrier: tarmac, lines, kerbs, painted run-off, gravel and grass in a single wet shader. */
export function buildRoad(t: Track) {
  roadUniforms.uAsphalt.value = asphaltTexture(); roadUniforms.uLen.value = t.length;
  const W = HALF_WIDTH, K = W + KERB_WIDTH;
  const cols = (bar: number, pit: number) => [W * 0.5, W, W + 0.35, W + 1.0, K, Math.max(K + 0.1, Math.min(bar, K + 4)), Math.max(K + 0.2, bar + 0.4), Math.max(K + 0.3, bar + 0.4 + pit * 17)];
  const N = t.count, step = 2, rows = Math.floor(N / step), per = 17;
  const pos = new Float32Array((rows + 1) * per * 3), info = new Float32Array((rows + 1) * per * 4), mark = new Float32Array((rows + 1) * per * 4);
  for (let r = 0; r <= rows; r++) {
    const i = r === rows ? 0 : r * step, lc = cols(t.barL[i], 0), rc = cols(t.barR[i], t.pit[i]);
    const off = [...lc.slice().reverse(), 0, ...rc.map(v => -v)];
    off.forEach((n, c) => {
      const left = n > 0, kerb = (left ? t.kerbL : t.kerbR)[i], a = Math.abs(n), o = r * per + c;
      const h = a > W && a < K ? kerb * (a < W + 0.5 ? 0.028 : 0.05) : 0;
      pos.set([t.x[i] + t.tz[i] * n, h, t.z[i] - t.tx[i] * n], o * 3);
      info.set([kerb, (left ? t.greenL : t.greenR)[i], (left ? t.gravelL : t.gravelR)[i], left ? 0 : t.pit[i]], o * 4);
      mark.set([n, r === rows ? t.length : i * (t.length / N), t.line[i], Math.min(1, Math.abs(t.k[(i + 30) % N]) * 60 + Math.abs(t.k[i]) * 40)], o * 4);
    });
  }
  const idx: number[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < per - 1; c++) { const a = r * per + c; idx.push(a, a + per, a + 1, a + 1, a + per, a + per + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aInfo', new THREE.BufferAttribute(info, 4)); g.setAttribute('aMark', new THREE.BufferAttribute(mark, 4));
  g.setIndex(idx); g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: roadUniforms, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec4 aInfo, aMark; varying vec4 vInfo, vMark; varying vec3 vW;
      void main() { vInfo = aInfo; vMark = aMark; vW = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
    fragmentShader: COMMON + /* glsl */ `
      uniform sampler2D uAsphalt, uMirror, uMirrorV; uniform vec2 uRes; uniform float uLen;
      varying vec4 vInfo, vMark; varying vec3 vW;
      const float W = ${W.toFixed(2)}, K = ${K.toFixed(2)};
      float band(float a, float lo, float hi, float fw) { return smoothstep(lo - fw, lo + fw, a) * (1.0 - smoothstep(hi - fw, hi + fw, a)); }
      vec2 h2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(vec2(p.x * p.y, p.x + p.y * 7.1)); }
      // Rings from rain drops landing in standing water.
      vec2 ripples(vec2 p, float t) {
        vec2 sum = vec2(0.0);
        for (int k = 0; k < 2; k++) {
          vec2 q = p * (k == 0 ? 3.1 : 5.3) + float(k) * 7.7, c = floor(q), f = fract(q) - 0.5;
          vec2 r = h2(c + 0.5); float ph = fract(t * (1.1 + r.x * 0.7) + r.y);
          vec2 d = f - (r - 0.5) * 0.45; float l = length(d);
          float w = sin((l - ph * 0.5) * 48.0) * smoothstep(0.09, 0.0, abs(l - ph * 0.5)) * (1.0 - ph);
          sum += d / max(l, 0.02) * w;
        }
        return sum;
      }
      void main() {
        float n = vMark.x, s = vMark.y, a = abs(n), dist = distance(vW, cameraPosition);
        float fw = clamp(fwidth(a), 0.004, 0.6);
        vec2 wp = vW.xz;
        vec4 as1 = texture2D(uAsphalt, wp * 0.42), as2 = texture2D(uAsphalt, wp * 0.093 + 0.3);
        vec4 n1 = texture2D(uNoise, wp * 0.011), n2 = texture2D(uNoise, wp * 0.047 + 0.17), n3 = texture2D(uNoise, vec2(n * 0.05, s * 0.006));
        float grain = as1.b * 0.7 + as2.b * 0.3;

        // --- what is painted here
        vec3 tar = vec3(0.030, 0.033, 0.038) * (0.55 + grain) * (0.75 + 0.5 * n1.g);
        float lineD = (n - vMark.z) / 1.5;
        float rubber = exp(-lineD * lineD) * (0.35 + 0.65 * vMark.w) * (0.6 + 0.8 * n3.a);
        float twin = exp(-pow((abs(n - vMark.z) - 0.8) / 0.16, 2.0)) * smoothstep(0.35, 0.8, vMark.w) * smoothstep(0.42, 0.62, n3.r);
        tar *= 1.0 - 0.55 * clamp(rubber + twin, 0.0, 1.0);
        vec3 alb = tar; float rough = 0.5, wetness = 1.0, soft = 0.0;
        float paintNoise = 0.75 + 0.35 * n2.b;
        float grid = 0.0;
        float back = uLen - s; // metres before the line
        if (back < 82.0 && back > 1.5) {
          float slot = mod(back - 2.0, 16.0), lane = n > 0.0 ? 0.0 : 8.0, q = mod(slot - lane + 16.0, 16.0);
          float bx = a - 3.0; grid = (step(q, 0.22) * step(abs(bx), 1.3) + step(q, 1.6) * step(abs(abs(bx) - 1.22), 0.08));
        }
        float edge = band(a, W - 0.32, W - 0.12, fw);
        float white = max(edge, grid * step(a, W)); 
        float fwS = clamp(fwidth(s), 0.0, 2.0);
        float lineZone = step(s, 1.8) * step(a, W);
        if (lineZone > 0.5) { vec2 q = floor(vec2(n / 0.6, s / 0.6)); float ch = mod(q.x + q.y, 2.0); alb = mix(vec3(0.02), vec3(0.6), mix(ch, 0.5, smoothstep(0.3, 1.2, fwS + fw))); rough = 0.35; }
        alb = mix(alb, vec3(0.5) * paintNoise, white); 

        float out1 = smoothstep(W - fw, W + fw, a);
        float kerb = vInfo.x * band(a, W, K, fw);
        float green = vInfo.y * band(a, W, K + 4.0, fw) , gravel = vInfo.z * smoothstep(K + 3.8, K + 4.2, a), pit = vInfo.w;
        // grass: blades broken up with noise
        vec4 g1 = texture2D(uNoise, wp * 0.35), g2 = texture2D(uNoise, wp * 1.7);
        vec3 grass = mix(vec3(0.010, 0.022, 0.007), vec3(0.030, 0.052, 0.014), g1.g * 0.6 + g2.b * 0.6) * (0.6 + 0.8 * n1.g);
        vec3 stones = mix(vec3(0.07, 0.062, 0.05), vec3(0.2, 0.18, 0.15), g2.b * g2.g * 1.6) * (0.7 + 0.5 * g1.r);
        vec3 paint = mix(vec3(0.012, 0.125, 0.05), vec3(0.02, 0.17, 0.075), n2.g) * paintNoise * (0.7 + 0.5 * grain);
        float natural = out1 * (1.0 - max(max(kerb, step(0.5, green)), pit));
        vec3 side = mix(grass, stones, smoothstep(0.4, 0.6, gravel));
        alb = mix(alb, side, natural); alb = mix(alb, paint, step(0.5, green) * out1 * (1.0 - step(0.5, kerb)));
        alb = mix(alb, tar * 1.5, pit * out1);
        float blocks = fract(s / 2.6), fk = clamp(fwS / 2.6, 0.0, 0.5);
        float red = mix(smoothstep(0.5 - fk, 0.5 + fk, blocks) * (1.0 - smoothstep(1.0 - fk, 1.0, blocks)) + (1.0 - smoothstep(0.0, fk + 1e-4, blocks)) * 0.5, 0.5, smoothstep(0.3, 0.5, fk));
        vec3 kc = mix(vec3(0.55), vec3(0.42, 0.012, 0.01), red) * paintNoise * (1.0 - 0.45 * smoothstep(0.5, 0.7, n3.g));
        alb = mix(alb, kc, step(0.5, kerb));
        wetness = 1.0 - natural * 0.93; soft = natural;
        rough = mix(rough, 0.34, max(max(white, step(0.5, kerb)), step(0.5, green) * out1));

        // --- water: noise-driven puddles, a little less on the racing line
        float low = n1.r * 0.62 + n2.r * 0.28 + n2.g * 0.18 + 0.05 * smoothstep(3.0, 6.4, a) - 0.05 * exp(-lineD * lineD);
        float film = smoothstep(0.42, 0.58, low), puddle = smoothstep(0.565, 0.635, low) * wetness * (1.0 - step(0.5, kerb) * 0.8);
        vec2 slope = ((as1.rg + as2.rg * 0.6) - vec2(0.8 * 1.004)) * mix(0.42, 0.14, film) * smoothstep(90.0, 6.0, dist);
        slope = mix(slope, ripples(wp, uTime) * 0.09 * smoothstep(26.0, 6.0, dist) + (n2.ba - 0.5) * 0.012, puddle);
        rough = mix(rough * mix(1.0, 0.62, film), 0.03, puddle);
        vec3 nrm = normalize(vec3(slope.x, 1.0, slope.y)), v = normalize(cameraPosition - vW);

        // --- light on the surface
        vec3 f = flood(wp);
        float shade = 1.0;
        for (int i = 0; i < 2; i++) {            // soft contact shadow under each car
          vec3 c = (uHeadPos[i] + uTailPos[i]) * 0.5, d = vW - c;
          float x = dot(d, uCarSide[i]), z = dot(d, uHeadDir[i]);
          shade *= 1.0 - 0.86 * smoothstep(1.35, 0.6, abs(x)) * smoothstep(3.1, 1.9, abs(z));
        }
        vec3 lit = COLD * (f.r * 0.95 + 0.03) * shade + headLight(vW, nrm, 0.12) * 1.3 + tailLight(vW, nrm, 0.25);
        vec3 col = alb * lit * mix(1.0, 0.45, puddle);

        // --- reflection: sharp in puddles, smeared vertically where the wet stone is rough
        vec2 uv = gl_FragCoord.xy / uRes; uv.x = 1.0 - uv.x;
        float cosV = max(0.0, dot(nrm, v)), fres = 0.025 + 0.975 * pow(1.0 - max(cosV, 0.02), 5.0);
        vec2 bump = vec2(-dot(slope, vec2(viewMatrix[0][0], viewMatrix[2][0])), dot(slope, vec2(viewMatrix[0][2], viewMatrix[2][2])));
        float amp = mix(0.05, 0.11, clamp(8.0 / dist, 0.0, 1.0));
        vec2 u1 = uv + bump * vec2(amp, amp * 2.2);
        vec3 sharp = textureLod(uMirror, clamp(u1, 0.002, 0.998), 1.2 * (1.0 - puddle)).rgb;
        float st = rough * 0.16;
        vec3 sm = textureLod(uMirrorV, clamp(u1, 0.002, 0.998), 1.0).rgb * 0.4
          + textureLod(uMirrorV, clamp(u1 + vec2(bump.x * 0.05, st * (0.5 + as1.a * 0.6)), 0.002, 0.998), 2.0).rgb * 0.32
          + textureLod(uMirrorV, clamp(u1 - vec2(bump.x * 0.05, st * (0.4 + as1.b * 0.6)), 0.002, 0.998), 2.0).rgb * 0.28;
        vec3 refl = mix(sm, sharp, smoothstep(0.35, 0.06, rough));
        float gloss = mix(0.62, 1.0, puddle) * mix(1.0, 0.62 + 0.75 * as1.a, 1.0 - puddle) * wetness;
        col += refl * min(1.0, fres * 1.55 + 0.03) * gloss;
        col += alb * soft * COLD * f.r * 0.25 * pow(1.0 - cosV, 3.0);
        gl_FragColor = vec4(haze(col, vW), 1.0);
      }`,
  }));
  mesh.frustumCulled = false;
  return mesh;
}
