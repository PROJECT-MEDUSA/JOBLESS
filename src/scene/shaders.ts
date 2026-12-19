import * as THREE from 'three';

export const MAX_HEAT_NODES = 16;

export interface FloorHeatmapUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uLens: THREE.IUniform<number>;
  uCount: THREE.IUniform<number>;
  uFocusedIdx: THREE.IUniform<number>;
  uMachinePos: THREE.IUniform<THREE.Vector2[]>;
  uMachineHeat: THREE.IUniform<number[]>;
  uMachineColor: THREE.IUniform<THREE.Vector3[]>;
  /** Output opacity multiplier (1 = main heatmap, <1 = ghost "was" halo, 0 = hidden). */
  uAlpha: THREE.IUniform<number>;
}

/**
 * Continuous 2D Gaussian/RBF GLSL thermal floor overlay (alpha-blended, NOT additive):
 * a restrained tinted heat stain with thin isotherm contour lines — reads like a
 * CAD thermal-map decal on concrete rather than a glowing neon pool. Cools toward
 * a calm teal as node intensities drop (e.g. after a fix is applied).
 */
export function createFloorHeatmapMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: FloorHeatmapUniforms;
} {
  const posArr: THREE.Vector2[] = [];
  const heatArr: number[] = [];
  const colArr: THREE.Vector3[] = [];
  for (let i = 0; i < MAX_HEAT_NODES; i++) {
    posArr.push(new THREE.Vector2(9, 9));
    heatArr.push(0);
    // Linear-space calm green (#3DDC97).
    colArr.push(new THREE.Vector3(0.046, 0.72, 0.31));
  }

  const uniforms: FloorHeatmapUniforms = {
    uTime: { value: 0 },
    uLens: { value: 1 },
    uCount: { value: 0 },
    uFocusedIdx: { value: -1 },
    uMachinePos: { value: posArr },
    uMachineHeat: { value: heatArr },
    uMachineColor: { value: colArr },
    uAlpha: { value: 1 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    vertexShader: /* glsl */ `
      varying vec2 vWorldXZ;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldXZ = worldPos.xz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uLens;
      uniform float uAlpha;
      uniform int uCount;
      uniform int uFocusedIdx;
      uniform vec2 uMachinePos[${MAX_HEAT_NODES}];
      uniform float uMachineHeat[${MAX_HEAT_NODES}];
      uniform vec3 uMachineColor[${MAX_HEAT_NODES}];
      varying vec2 vWorldXZ;
      varying vec2 vUv;

      // Restrained engineering thermal ramp: teal -> amber -> orange -> red-orange.
      vec3 heatRamp(float t) {
        vec3 cCool = vec3(0.180, 0.620, 0.560);
        vec3 cAmber = vec3(0.960, 0.640, 0.140);
        vec3 cOrange = vec3(0.940, 0.360, 0.090);
        vec3 cRed = vec3(0.860, 0.250, 0.075);
        vec3 c = mix(cCool, cAmber, smoothstep(0.18, 0.46, t));
        c = mix(c, cOrange, smoothstep(0.46, 0.74, t));
        c = mix(c, cRed, smoothstep(0.78, 0.98, t));
        return c;
      }

      // Thermal-camera ramp (uLens > 2.5): indigo -> magenta -> orange -> white-hot.
      vec3 thermalRamp(float t) {
        vec3 cIndigo = vec3(0.105, 0.105, 0.294);
        vec3 cMagenta = vec3(0.478, 0.118, 0.549);
        vec3 cOrange = vec3(0.878, 0.271, 0.169);
        vec3 cAmber = vec3(1.0, 0.690, 0.227);
        vec3 cWhite = vec3(1.0, 0.953, 0.839);
        vec3 c = mix(cIndigo, cMagenta, smoothstep(0.04, 0.28, t));
        c = mix(c, cOrange, smoothstep(0.28, 0.55, t));
        c = mix(c, cAmber, smoothstep(0.55, 0.80, t));
        c = mix(c, cWhite, smoothstep(0.82, 1.0, t));
        return c;
      }

      void main() {
        if (uCount <= 0) discard;

        float totalField = 0.0;
        vec3 colorAcc = vec3(0.0);
        float hotAcc = 0.0;
        float focusMark = 0.0;

        for (int i = 0; i < ${MAX_HEAT_NODES}; i++) {
          if (i >= uCount) break;
          float h = uMachineHeat[i];
          if (h <= 0.005) continue;
          vec2 delta = vWorldXZ - uMachinePos[i];
          float d2 = dot(delta, delta);
          float d = sqrt(d2);

          // Compact footprint so the thermal zone stays near the machine pad.
          float sigma = 0.95 + h * 0.95;
          float g = exp(-d2 / (sigma * sigma)) * h;

          totalField += g;
          colorAcc += uMachineColor[i] * g;
          hotAcc += h * g;

          if (i == uFocusedIdx) {
            // Static thin CAD focus ring + soft inner halo — no pulsing rings.
            float ringR = 1.04;
            focusMark += smoothstep(0.030, 0.0, abs(d - ringR)) * 0.75;
            focusMark += smoothstep(0.022, 0.0, abs(d - ringR * 0.88)) * 0.22;
            focusMark += smoothstep(0.16, 0.0, abs(d - ringR)) * 0.05;
          }
        }

        if (totalField <= 0.004 && focusMark <= 0.004) discard;

        float invField = totalField > 0.0001 ? 1.0 / totalField : 0.0;
        vec3 nodeCol = totalField > 0.0001 ? colorAcc * invField : vec3(0.18, 0.62, 0.56);
        float hot = clamp(hotAcc * invField, 0.0, 1.0);

        vec3 rampCol = heatRamp(hot);
        vec3 baseCol = mix(rampCol, nodeCol, 0.32);
        // Thermal-camera lens: magenta/white-hot floor tint (branches for 0/1/2 untouched).
        if (uLens > 2.5) baseCol = thermalRamp(hot);

        float field = clamp(totalField, 0.0, 1.0);
        // Thin, static isotherm contour lines (engineering thermal-map feel).
        float iso = sin(totalField * 12.0);
        float contour = smoothstep(0.972, 0.999, iso) * smoothstep(0.10, 0.36, totalField);

        float lensScale = uLens < 0.5 ? 0.06 : (uLens > 2.5 ? 0.86 : (uLens > 1.5 ? 0.82 : 0.52));
        float edgeFade = smoothstep(0.0, 0.05, vUv.x) * smoothstep(1.0, 0.95, vUv.x)
                       * smoothstep(0.0, 0.05, vUv.y) * smoothstep(1.0, 0.95, vUv.y);

        // Tinted heat stain + faint contour + focus ring (no glow pools).
        float tintA = smoothstep(0.02, 0.78, field) * 0.24;
        float contourA = contour * 0.17;
        float focusA = focusMark * 0.58;
        float alpha = (tintA + contourA + focusA) * lensScale * edgeFade * uAlpha;

        vec3 contourTint = uLens > 2.5 ? vec3(1.0, 0.88, 0.96) : vec3(0.98, 0.86, 0.68);
        vec3 finalCol = mix(baseCol, contourTint, clamp(contour * 0.30 + focusMark * 0.28, 0.0, 0.5));
        gl_FragColor = vec4(finalCol, clamp(alpha, 0.0, 0.40));
      }
    `,
  });

  return { material, uniforms };
}

export interface VolumetricConeUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uColor: THREE.IUniform<THREE.Color>;
  uIntensity: THREE.IUniform<number>;
}

/**
 * Custom GLSL volumetric spotlight beam: warm #FFE7C4 soft light shaft with
 * noise-free cheap vertical falloff + fresnel edge fade. Additive, no depth write.
 */
export function createVolumetricConeMaterial(colorHex = '#FFE7C4', intensity = 0.10): {
  material: THREE.ShaderMaterial;
  uniforms: VolumetricConeUniforms;
} {
  const uniforms: VolumetricConeUniforms = {
    uTime: { value: 0 },
    uColor: { value: new THREE.Color(colorHex) },
    uIntensity: { value: intensity },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        // Lamp at the top (uv.y = 1) brightest, feathering softly to the floor.
        float topFade = smoothstep(1.0, 0.84, vUv.y);
        float bottomFade = smoothstep(0.0, 0.44, vUv.y);
        float vert = topFade * bottomFade;
        // Gentle cone shoulder: narrower near lamp, softer at base.
        float shoulder = mix(1.0, 0.72, vUv.y);
        vert *= shoulder;

        float ndv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float fresnel = pow(ndv, 1.9);
        float core = pow(ndv, 5.0) * 0.55;

        // Cheap noise-free shaft streak modulation.
        float shafts = 0.86 + 0.14 * sin(vUv.x * 18.8496 + sin(vUv.y * 5.0 + uTime * 0.3) * 1.4);

        float alpha = vert * (fresnel * 0.82 + core) * shafts * uIntensity;
        gl_FragColor = vec4(uColor, clamp(alpha, 0.0, 0.30));
      }
    `,
  });

  return { material, uniforms };
}

export interface SteamSource {
  assetId: number;
  x: number;
  y: number;
  z: number;
  w: number;
  d: number;
  heat: number;
  isHot: boolean;
}

export interface SteamPlumeSystem {
  points: THREE.Points;
  update(time: number): void;
  setSourceHeat(assetId: number, heat: number, isHot: boolean): void;
  dispose(): void;
}

/**
 * Single-draw-call custom GLSL rising steam / heat-plume particle system (THREE.Points).
 * Soft additive sprites with a heat-distortion feel: warm bone haze when warm, amber ->
 * vermilion shimmer when hot. Intensity and size scale with source heat; no blue.
 */
export function createSteamPlumeSystem(sources: SteamSource[], particlesPerSource = 30): SteamPlumeSystem {
  const count = Math.max(1, sources.length * particlesPerSource);
  const positions = new Float32Array(count * 3);
  const origins = new Float32Array(count * 3);
  const phases = new Float32Array(count);
  const speeds = new Float32Array(count);
  const scales = new Float32Array(count);
  const heats = new Float32Array(count);
  const warmMix = new Float32Array(count);

  const sourceSlice = new Map<number, { start: number; len: number }>();

  let idx = 0;
  sources.forEach((src, si) => {
    const start = idx;
    for (let k = 0; k < particlesPerSource; k++) {
      const i3 = idx * 3;
      const a = k * 2.39996 + si * 1.7;
      const r = 0.16 * ((k % 5) / 4);
      const ox = src.x + Math.cos(a) * src.w * r;
      const oy = src.y;
      const oz = src.z + Math.sin(a) * src.d * r;
      positions[i3] = ox;
      positions[i3 + 1] = oy;
      positions[i3 + 2] = oz;
      origins[i3] = ox;
      origins[i3 + 1] = oy;
      origins[i3 + 2] = oz;
      phases[idx] = (k / particlesPerSource + si * 0.19) % 1;
      speeds[idx] = 0.25 + (k % 7) * 0.025;
      scales[idx] = 0.8 + (k % 4) * 0.25;
      heats[idx] = src.heat;
      warmMix[idx] = src.isHot ? 1.0 : 0.0;
      idx++;
    }
    sourceSlice.set(src.assetId, { start, len: particlesPerSource });
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aOrigin', new THREE.BufferAttribute(origins, 3));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
  const heatAttr = new THREE.BufferAttribute(heats, 1);
  geo.setAttribute('aHeat', heatAttr);
  const warmAttr = new THREE.BufferAttribute(warmMix, 1);
  geo.setAttribute('aWarm', warmAttr);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(9, 2, 9), 22);

  const uniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPixelRatio;
      attribute vec3 aOrigin;
      attribute float aPhase;
      attribute float aSpeed;
      attribute float aScale;
      attribute float aHeat;
      attribute float aWarm;
      varying float vAge;
      varying float vHeat;
      varying float vWarm;
      varying float vPhase;

      void main() {
        float heat = clamp(aHeat, 0.0, 1.25);
        float age = fract(uTime * aSpeed * (0.75 + heat * 0.5) + aPhase);
        vAge = age;
        vHeat = heat;
        vWarm = aWarm;
        vPhase = aPhase;

        float rise = age * (1.25 + heat * 1.35);
        // Heat-distortion sway: tighter near the source, wider as the plume cools.
        float swayX = sin(age * 6.28318 + aPhase * 18.0) * (0.05 + age * 0.20);
        float swayZ = cos(age * 5.4 + aPhase * 14.0) * (0.045 + age * 0.17);
        float wobble = sin(age * 11.0 + aPhase * 31.0) * 0.035 * age;
        vec3 pos = aOrigin + vec3(swayX + wobble, rise, swayZ - wobble * 0.6);

        vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float size = (13.0 + age * 28.0) * aScale * (0.42 + 0.72 * heat);
        gl_PointSize = heat <= 0.02 ? 0.0 : clamp(size * uPixelRatio * (10.0 / max(1.0, -mvPosition.z)), 1.0, 44.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying float vAge;
      varying float vHeat;
      varying float vWarm;
      varying float vPhase;

      void main() {
        if (vHeat <= 0.02) discard;
        vec2 c = gl_PointCoord - vec2(0.5);
        // Subtle refractive wobble in the sprite footprint (heat-distortion feel).
        c.x += sin(c.y * 9.0 + uTime * 2.2 + vPhase * 17.0) * 0.022 * (0.4 + vAge);
        float d2 = dot(c, c) * 4.0;
        if (d2 > 1.0) discard;

        float soft = exp(-d2 * 2.6) * (1.0 - d2);
        // Bright thin rim = distorted edge halo, brighter as it rises.
        float rim = smoothstep(0.62, 0.20, d2) * smoothstep(0.95, 0.45, d2) * 0.55;
        float env = smoothstep(0.0, 0.15, vAge) * smoothstep(1.0, 0.24, vAge);

        // Cool-white process vapour with a restrained warm tint on hot sources.
        vec3 haze = vec3(0.84, 0.86, 0.88);
        vec3 warm = vec3(0.98, 0.80, 0.62);
        vec3 col = mix(haze, warm, clamp(vWarm * (0.25 + 0.45 * vHeat), 0.0, 0.55));

        float alpha = (soft * 0.62 + rim * 0.5) * env * clamp(vHeat, 0.0, 1.0) * 0.26;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.38));
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  return {
    points,
    update(time: number) {
      uniforms.uTime.value = time;
    },
    setSourceHeat(assetId: number, heat: number, isHot: boolean) {
      const slice = sourceSlice.get(assetId);
      if (!slice) return;
      const wVal = isHot ? 1.0 : 0.0;
      for (let i = slice.start; i < slice.start + slice.len; i++) {
        heats[i] = heat;
        warmMix[i] = wVal;
      }
      heatAttr.needsUpdate = true;
      warmAttr.needsUpdate = true;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
