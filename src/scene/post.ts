import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { VignetteShader } from 'three/examples/jsm/shaders/VignetteShader.js';

export interface PostPipeline {
  render(): void;
  setSize(width: number, height: number): void;
  /** Fast mode (P3.7 build reveal): skips the 16-sample GTAO pass while the camera moves fast. */
  setFast(on: boolean): void;
  dispose(): void;
}

/** Restrained post values: bloom only kisses true emitters, vignette stays gentle. */
const BLOOM_STRENGTH = 0.17;
const BLOOM_RADIUS = 0.26;
const BLOOM_THRESHOLD = 1.0;
const VIGNETTE_OFFSET = 0.94;
const VIGNETTE_DARKNESS = 1.0;

function pixelRatio(): number {
  return Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);
}

/**
 * Post chain (§6.4): RenderPass (linear HDR) -> UnrealBloomPass (half-res, threshold 0.82
 * so only emissive > 1.0 blooms) -> OutputPass (ACESFilmic + exposure + sRGB from renderer)
 * -> final VignetteShader (offset 0.94, darkness 1.05). Four passes max.
 */
export function createPostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): PostPipeline {
  try {
    const composer = new EffectComposer(renderer);
    composer.setPixelRatio(pixelRatio());
    composer.setSize(width, height);

    const renderPass = new RenderPass(scene, camera);
    // Ground-truth ambient occlusion: contact shade under machines, walls, rail and
    // trusses. Radius is in world metres, tuned for the 18 m slab.
    const gtaoPass = new GTAOPass(scene, camera, width, height);
    gtaoPass.output = GTAOPass.OUTPUT.Default;
    gtaoPass.blendIntensity = 0.9;
    gtaoPass.updateGtaoMaterial({
      radius: 0.55,
      distanceExponent: 1.4,
      thickness: 1.1,
      scale: 1.15,
      samples: 16,
      distanceFallOff: 1.0,
      screenSpaceRadius: false,
    });
    gtaoPass.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 4, radiusExponent: 1, rings: 2, samples: 16 });
    // UnrealBloomPass renders its bright-pass + mip chain at half resolution internally.
    const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD);
    const outputPass = new OutputPass();
    const vignettePass = new ShaderPass(VignetteShader);
    vignettePass.uniforms['offset'].value = VIGNETTE_OFFSET;
    vignettePass.uniforms['darkness'].value = VIGNETTE_DARKNESS;

    // Photo grade: gentle S-curve + fine film grain, so the render reads as a camera
    // frame and not a flat vector diagram. Runs after tone-mapping (sRGB values).
    const gradePass = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, seed: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        uniform sampler2D tDiffuse; uniform float seed; varying vec2 vUv;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        void main() {
          vec4 c = texture2D(tDiffuse, vUv);
          vec3 col = c.rgb;
          col = mix(col, col * col * (3.0 - 2.0 * col), 0.2);
          // Gentle warm/cool split: warm highlights, cool shadows (photographic grade).
          float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col += vec3(0.012, 0.004, -0.008) * smoothstep(0.35, 0.95, lum);
          col += vec3(-0.006, 0.0, 0.01) * (1.0 - smoothstep(0.0, 0.4, lum));
          float g = hash(floor(vUv * vec2(1440.0, 900.0)) + seed) - 0.5;
          col += g * 0.032;
          gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a);
        }`,
    });

    composer.addPass(renderPass);
    composer.addPass(gtaoPass);
    composer.addPass(bloomPass);
    composer.addPass(outputPass);
    composer.addPass(vignettePass);
    composer.addPass(gradePass);

    return {
      render() {
        // OutputPass reads renderer.toneMapping (ACESFilmic), toneMappingExposure and
        // outputColorSpace each frame, so twin.ts keeps ownership of those settings.
        gradePass.uniforms['seed'].value = (gradePass.uniforms['seed'].value + 17.0) % 1000.0;
        composer.render();
      },
      setFast(on: boolean) {
        // GTAO is the heaviest pass (16 samples); skip it during the fast reveal dolly.
        gtaoPass.enabled = !on;
      },
      setSize(w: number, h: number) {
        const safeW = Math.max(1, Math.floor(w));
        const safeH = Math.max(1, Math.floor(h));
        // EffectComposer.setSize forwards pixel-ratio-scaled dimensions to every pass
        // (including UnrealBloomPass, which halves internally) — do not re-size bloom here.
        composer.setPixelRatio(pixelRatio());
        composer.setSize(safeW, safeH);
      },
      dispose() {
        renderPass.dispose();
        gtaoPass.dispose();
        bloomPass.dispose();
        outputPass.dispose();
        vignettePass.dispose();
        gradePass.dispose();
        composer.dispose();
      },
    };
  } catch {
    return {
      render() {
        renderer.render(scene, camera);
      },
      setFast() {
        /* no post passes in the fallback path */
      },
      setSize() {
        /* handled by renderer.setSize */
      },
      dispose() {
        /* noop */
      },
    };
  }
}
