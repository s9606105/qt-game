/**
 * MODULE: Renderer
 * Purpose: WebGL2 renderer + post stack: depth-based ink outline → bloom → tone-map/sRGB → SMAA.
 * Use case: One owner for every GPU-wide setting so quality presets are changed in one place.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { QUALITY, LOW, type QualityPreset } from '../core/quality';

const OutlineShader = {
  uniforms: {
    tScene: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    resolution: { value: new THREE.Vector2(1, 1) },
    cameraNear: { value: 0.1 }, cameraFar: { value: 1000 },
    inkColor: { value: new THREE.Color('#3a2a3f') },
    thickness: { value: 1.0 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    #include <packing>
    uniform sampler2D tScene; uniform sampler2D tDepth; uniform vec2 resolution;
    uniform float cameraNear; uniform float cameraFar; uniform vec3 inkColor; uniform float thickness;
    varying vec2 vUv;
    float lin(vec2 uv){ float d = texture2D(tDepth, uv).x; return perspectiveDepthToViewZ(d, cameraNear, cameraFar) * -1.0; }
    void main(){
      vec4 col = texture2D(tScene, vUv);
      vec2 px = thickness / resolution;
      float c = lin(vUv);
      float l = lin(vUv - vec2(px.x,0.)), r = lin(vUv + vec2(px.x,0.));
      float u = lin(vUv + vec2(0.,px.y)), d = lin(vUv - vec2(0.,px.y));
      // Why relative depth: grass blades sit ~1% in front of the ground and must NOT ink, characters (>8%) must.
      float edge = max(max(abs(l-c), abs(r-c)), max(abs(u-c), abs(d-c))) / max(c, 0.001);
      float e = smoothstep(0.06, 0.14, edge);
      // Fade ink with distance so far hills stay painterly instead of noisy.
      e *= 1.0 - smoothstep(60.0, 160.0, c);
      gl_FragColor = vec4(mix(col.rgb, inkColor * col.rgb * 0.55, e * 0.85), 1.0);
    }`,
};

export class Renderer {
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  sceneRT: THREE.WebGLRenderTarget;
  outline: ShaderPass;
  bloom: UnrealBloomPass;
  smaa: SMAAPass;

  constructor(public canvas: HTMLCanvasElement) {
    const r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    r.setPixelRatio(QUALITY.pixelRatio);
    // Shadow map stays enabled outside ?q=low so auto quality can toggle the sun's castShadow without a renderer rebuild.
    r.shadowMap.enabled = !LOW;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.95;
    r.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer = r;

    const size = r.getDrawingBufferSize(new THREE.Vector2());
    this.sceneRT = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType });
    this.sceneRT.depthTexture = new THREE.DepthTexture(size.x, size.y);
    this.sceneRT.depthTexture.type = THREE.UnsignedIntType;

    this.composer = new EffectComposer(r, new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType }));
    this.outline = new ShaderPass(OutlineShader, 'tUnused');
    this.outline.uniforms.tScene.value = this.sceneRT.texture;
    this.outline.uniforms.tDepth.value = this.sceneRT.depthTexture;
    this.composer.addPass(this.outline);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.45, 0.55, 0.9);
    this.bloom.enabled = QUALITY.post;
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.smaa = new SMAAPass();
    this.smaa.enabled = QUALITY.post;
    this.composer.addPass(this.smaa);
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.sceneRT.setSize(s.x, s.y);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    this.outline.uniforms.resolution.value.set(s.x, s.y);
  }

  /** Live quality change (pixel ratio + post). Time: O(1) + render-target reallocation */
  applyQuality(p: QualityPreset) {
    this.bloom.enabled = p.bloom;
    this.smaa.enabled = p.smaa;
    if (Math.abs(this.renderer.getPixelRatio() - p.pixelRatio) > 1e-3) { this.renderer.setPixelRatio(p.pixelRatio); this.resize(); }
  }

  /** @param scene THREE.Scene @param camera THREE.PerspectiveCamera. Time: O(draw calls) */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.outline.uniforms.cameraNear.value = camera.near;
    this.outline.uniforms.cameraFar.value = camera.far;
    this.renderer.setRenderTarget(this.sceneRT);
    this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(null);
    this.composer.render();
  }
}
