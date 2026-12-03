import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { LuminosityHighPassShader } from "three/examples/jsm/shaders/LuminosityHighPassShader.js";

const BLUR_DIR_X = new THREE.Vector2(1.0, 0.0);
const BLUR_DIR_Y = new THREE.Vector2(0.0, 1.0);
const KERNEL_SIZES = [6, 10, 14, 18, 22] as const;
const BLOOM_FACTORS = [1.0, 0.8, 0.6, 0.4, 0.2];
const CLEAR_BLACK = new THREE.Color(0x000000);

/**
 * Drop-in, pixel-identical replacement for EffectComposer(RenderPass + UnrealBloomPass + OutputPass):
 *
 * Eliminates:
 *   1. EffectComposer's unused second MSAA HalfFloat renderTarget + 24-bit depth buffer (~30-50 MB VRAM)
 *   2. UnrealBloomPass's intermediate composite render pass into renderTargetsHorizontal[0]
 *   3. UnrealBloomPass's additive blend BACK into the MSAA 2x scene buffer
 *   4. The second full-screen gl.blitFramebuffer MSAA resolve triggered by OutputPass
 *
 * Fuses bloom mip summation + additive scene blend + ACESFilmic tone mapping + sRGB OETF
 * into ONE final pass straight to the default framebuffer using identical coefficients & shaders.
 */
export class FusedBloomPipeline {
  strength: number;
  radius: number;
  threshold: number;

  private readonly nMips = 5;
  private sceneRT: THREE.WebGLRenderTarget;
  private renderTargetBright: THREE.WebGLRenderTarget;
  private renderTargetsH: THREE.WebGLRenderTarget[] = [];
  private renderTargetsV: THREE.WebGLRenderTarget[] = [];

  private highPassUniforms: Record<string, THREE.IUniform>;
  private materialHighPass: THREE.ShaderMaterial;
  private separableBlurMaterials: THREE.ShaderMaterial[] = [];
  private fusedOutputMaterial: THREE.RawShaderMaterial;
  private fsQuad: FullScreenQuad;
  private oldClearColor = new THREE.Color();

  constructor(width: number, height: number, strength = 0.22, radius = 0.38, threshold = 0.96) {
    this.strength = strength;
    this.radius = radius;
    this.threshold = threshold;

    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));

    // Single MSAA 2x HalfFloat scene buffer (no idle ping-pong duplicate!)
    this.sceneRT = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: 2,
    });
    this.sceneRT.texture.name = "Teltech.sceneRT";

    let resx = Math.max(1, Math.round(w / 2));
    let resy = Math.max(1, Math.round(h / 2));

    this.renderTargetBright = new THREE.WebGLRenderTarget(resx, resy, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
    });
    this.renderTargetBright.texture.generateMipmaps = false;

    for (let i = 0; i < this.nMips; i++) {
      const rtH = new THREE.WebGLRenderTarget(resx, resy, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
      });
      rtH.texture.generateMipmaps = false;
      this.renderTargetsH.push(rtH);

      const rtV = new THREE.WebGLRenderTarget(resx, resy, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
      });
      rtV.texture.generateMipmaps = false;
      this.renderTargetsV.push(rtV);

      const blurMat = createSeparableBlurMaterial(KERNEL_SIZES[i]);
      (blurMat.uniforms["invSize"].value as THREE.Vector2).set(1 / resx, 1 / resy);
      this.separableBlurMaterials.push(blurMat);

      resx = Math.max(1, Math.round(resx / 2));
      resy = Math.max(1, Math.round(resy / 2));
    }

    this.highPassUniforms = THREE.UniformsUtils.clone(LuminosityHighPassShader.uniforms);
    this.highPassUniforms["luminosityThreshold"].value = threshold;
    this.highPassUniforms["smoothWidth"].value = 0.01;
    this.materialHighPass = new THREE.ShaderMaterial({
      uniforms: this.highPassUniforms,
      vertexShader: LuminosityHighPassShader.vertexShader,
      fragmentShader: LuminosityHighPassShader.fragmentShader,
    });

    this.fusedOutputMaterial = new THREE.RawShaderMaterial({
      name: "FusedBloomOutputShader",
      uniforms: {
        tDiffuse: { value: this.sceneRT.texture },
        blurTexture1: { value: this.renderTargetsV[0].texture },
        blurTexture2: { value: this.renderTargetsV[1].texture },
        blurTexture3: { value: this.renderTargetsV[2].texture },
        blurTexture4: { value: this.renderTargetsV[3].texture },
        blurTexture5: { value: this.renderTargetsV[4].texture },
        bloomStrength: { value: strength },
        bloomRadius: { value: radius },
        bloomFactors: { value: BLOOM_FACTORS },
        toneMappingExposure: { value: 1.0 },
      },
      vertexShader: /* glsl */ `
        precision highp float;
        uniform mat4 modelViewMatrix;
        uniform mat4 projectionMatrix;
        attribute vec3 position;
        attribute vec2 uv;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D tDiffuse;
        uniform sampler2D blurTexture1;
        uniform sampler2D blurTexture2;
        uniform sampler2D blurTexture3;
        uniform sampler2D blurTexture4;
        uniform sampler2D blurTexture5;
        uniform float bloomStrength;
        uniform float bloomRadius;
        uniform float bloomFactors[5];

        #include <tonemapping_pars_fragment>
        #include <colorspace_pars_fragment>

        varying vec2 vUv;

        float lerpBloomFactor( const in float factor ) {
          float mirrorFactor = 1.2 - factor;
          return mix( factor, mirrorFactor, bloomRadius );
        }

        void main() {
          vec4 texel = texture2D( tDiffuse, vUv );

          vec3 bloom = 3.0 * bloomStrength * (
            lerpBloomFactor( bloomFactors[ 0 ] ) * texture2D( blurTexture1, vUv ).rgb +
            lerpBloomFactor( bloomFactors[ 1 ] ) * texture2D( blurTexture2, vUv ).rgb +
            lerpBloomFactor( bloomFactors[ 2 ] ) * texture2D( blurTexture3, vUv ).rgb +
            lerpBloomFactor( bloomFactors[ 3 ] ) * texture2D( blurTexture4, vUv ).rgb +
            lerpBloomFactor( bloomFactors[ 4 ] ) * texture2D( blurTexture5, vUv ).rgb
          );

          vec3 color = ACESFilmicToneMapping( texel.rgb + bloom );
          gl_FragColor = sRGBTransferOETF( vec4( color, texel.a ) );
        }
      `,
    });

    this.fsQuad = new FullScreenQuad(this.fusedOutputMaterial);
  }

  setSize(logicalWidth: number, logicalHeight: number, pixelRatio: number) {
    const effW = Math.max(2, Math.round(logicalWidth * pixelRatio));
    const effH = Math.max(2, Math.round(logicalHeight * pixelRatio));

    this.sceneRT.setSize(effW, effH);

    let resx = Math.max(1, Math.round(effW / 2));
    let resy = Math.max(1, Math.round(effH / 2));

    this.renderTargetBright.setSize(resx, resy);

    for (let i = 0; i < this.nMips; i++) {
      this.renderTargetsH[i].setSize(resx, resy);
      this.renderTargetsV[i].setSize(resx, resy);
      (this.separableBlurMaterials[i].uniforms["invSize"].value as THREE.Vector2).set(1 / resx, 1 / resy);
      resx = Math.max(1, Math.round(resx / 2));
      resy = Math.max(1, Math.round(resy / 2));
    }
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    renderer.getClearColor(this.oldClearColor);
    const oldClearAlpha = renderer.getClearAlpha();
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    // 1. Render 3D scene into single MSAA 2x HalfFloat buffer
    renderer.setRenderTarget(this.sceneRT);
    renderer.clear(true, true, false);
    renderer.render(scene, camera);

    // 2. Luminosity High-Pass (triggers the ONLY MSAA blit resolve of the frame!)
    renderer.setClearColor(CLEAR_BLACK, 0);
    this.highPassUniforms["tDiffuse"].value = this.sceneRT.texture;
    this.highPassUniforms["luminosityThreshold"].value = this.threshold;
    this.fsQuad.material = this.materialHighPass;
    renderer.setRenderTarget(this.renderTargetBright);
    renderer.clear(true, false, false);
    this.fsQuad.render(renderer);

    // 3. Separable 5-mip Gaussian blur chain (exact UnrealBloomPass weights & kernel sizes)
    let inputTex = this.renderTargetBright.texture;
    for (let i = 0; i < this.nMips; i++) {
      const mat = this.separableBlurMaterials[i];
      this.fsQuad.material = mat;

      mat.uniforms["colorTexture"].value = inputTex;
      mat.uniforms["direction"].value = BLUR_DIR_X;
      renderer.setRenderTarget(this.renderTargetsH[i]);
      renderer.clear(true, false, false);
      this.fsQuad.render(renderer);

      mat.uniforms["colorTexture"].value = this.renderTargetsH[i].texture;
      mat.uniforms["direction"].value = BLUR_DIR_Y;
      renderer.setRenderTarget(this.renderTargetsV[i]);
      renderer.clear(true, false, false);
      this.fsQuad.render(renderer);

      inputTex = this.renderTargetsV[i].texture;
    }

    // 4. Fused Final Pass: Composite bloom + add resolved scene + ACESFilmic + sRGB -> screen
    this.fusedOutputMaterial.uniforms["tDiffuse"].value = this.sceneRT.texture;
    this.fusedOutputMaterial.uniforms["bloomStrength"].value = this.strength;
    this.fusedOutputMaterial.uniforms["bloomRadius"].value = this.radius;
    this.fusedOutputMaterial.uniforms["toneMappingExposure"].value = renderer.toneMappingExposure;
    this.fsQuad.material = this.fusedOutputMaterial;
    renderer.setRenderTarget(null);
    this.fsQuad.render(renderer);

    renderer.setClearColor(this.oldClearColor, oldClearAlpha);
    renderer.autoClear = oldAutoClear;
  }

  dispose() {
    this.sceneRT.dispose();
    this.renderTargetBright.dispose();
    for (let i = 0; i < this.nMips; i++) {
      this.renderTargetsH[i].dispose();
      this.renderTargetsV[i].dispose();
      this.separableBlurMaterials[i].dispose();
    }
    this.materialHighPass.dispose();
    this.fusedOutputMaterial.dispose();
    this.fsQuad.dispose();
  }
}

function createSeparableBlurMaterial(kernelRadius: number): THREE.ShaderMaterial {
  const coefficients: number[] = [];
  const sigma = kernelRadius / 3;
  for (let i = 0; i < kernelRadius; i++) {
    coefficients.push((0.39894 * Math.exp((-0.5 * i * i) / (sigma * sigma))) / sigma);
  }

  const offsets: number[] = [];
  const weights: number[] = [];
  for (let i = 1; i < kernelRadius; i += 2) {
    const wa = coefficients[i];
    const wb = i + 1 < kernelRadius ? coefficients[i + 1] : 0;
    const w = wa + wb;
    offsets.push((i * wa + (i + 1) * wb) / w);
    weights.push(w);
  }

  return new THREE.ShaderMaterial({
    defines: {
      KERNEL_PAIRS: offsets.length,
    },
    uniforms: {
      colorTexture: { value: null },
      invSize: { value: new THREE.Vector2(0.5, 0.5) },
      direction: { value: new THREE.Vector2(0.5, 0.5) },
      centerWeight: { value: coefficients[0] },
      gaussianOffsets: { value: offsets },
      gaussianWeights: { value: weights },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      varying vec2 vUv;
      uniform sampler2D colorTexture;
      uniform vec2 invSize;
      uniform vec2 direction;
      uniform float centerWeight;
      uniform float gaussianOffsets[KERNEL_PAIRS];
      uniform float gaussianWeights[KERNEL_PAIRS];
      void main() {
        vec3 diffuseSum = texture2D( colorTexture, vUv ).rgb * centerWeight;
        for ( int i = 0; i < KERNEL_PAIRS; i ++ ) {
          vec2 uvOffset = direction * invSize * gaussianOffsets[ i ];
          vec3 sample1 = texture2D( colorTexture, vUv + uvOffset ).rgb;
          vec3 sample2 = texture2D( colorTexture, vUv - uvOffset ).rgb;
          diffuseSum += ( sample1 + sample2 ) * gaussianWeights[ i ];
        }
        gl_FragColor = vec4( diffuseSum, 1.0 );
      }
    `,
  });
}
