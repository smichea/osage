// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';

// Four shaded pixels per output pixel. Resolve the four display samples
// in linear light and re-encode once on the screen triangle.
export function detailView(renderer, control, signal) {
  const size = new THREE.Vector2();
  const limit = Math.min(renderer.capabilities.maxTextureSize,
      renderer.getContext().getParameter(renderer.getContext().MAX_RENDERBUFFER_SIZE));
  let target, screen, camera;

  function release() {
    target?.dispose();
    screen?.geometry.dispose();
    screen?.material.dispose();
    target = screen = camera = undefined;
  }

  function allocate(width, height) {
    target = new THREE.WebGLRenderTarget(width, height, {
      samples: Math.min(4, renderer.capabilities.maxSamples),
      colorSpace: THREE.SRGBColorSpace, internalFormat: 'RGBA8', resolveDepthBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    // r187 uses this flag to select display output (including fog uniforms)
    // for an offscreen framebuffer. Store the encoded samples in RGBA8.
    target.isXRRenderTarget = true;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0], 3));
    screen = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      uniforms: {pixels: {value: target.texture}},
      depthTest: false, depthWrite: false, toneMapped: false,
      vertexShader: 'void main() { gl_Position = vec4(position,1.); }',
      fragmentShader: `
        uniform sampler2D pixels;
        void main() {
          ivec2 origin = ivec2(gl_FragCoord.xy) * 2;
          vec4 total = vec4(0.);
          for (int y=0; y<2; ++y)
            for (int x=0; x<2; ++x)
              total += sRGBTransferEOTF(texelFetch(pixels, origin + ivec2(x,y), 0));
          gl_FragColor = total * .25;
          #include <colorspace_fragment>
        }`,
    }));
    screen.frustumCulled = false;
    camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  signal.addEventListener('abort', release, {once:true});
  control.addEventListener('change', () => { if (!control.checked) release(); }, {signal});
  return (scene, view, reduced) => {
    renderer.getDrawingBufferSize(size);
    const w = size.x*2, h = size.y*2;
    const oversized = w>limit || h>limit || w*h>4*1920*1080;
    if (control.disabled !== oversized) {
      control.disabled = oversized;
      control.parentElement.title = oversized ? 'Réduisez la fenêtre pour activer le suréchantillonnage.' : '';
    }
    if (!control.checked || oversized || reduced || !w || !h) {
      if (oversized && target) release();
      renderer.render(scene, view);
      return;
    }
    if (!target) allocate(w,h);
    else target.setSize(w,h);
    const auto = renderer.info.autoReset;
    try {
      renderer.setRenderTarget(target);
      renderer.render(scene, view);
      renderer.info.autoReset = false;
      renderer.setRenderTarget(null);
      renderer.render(screen, camera);
    } finally {
      renderer.info.autoReset = auto;
      renderer.setRenderTarget(null);
    }
  };
}
