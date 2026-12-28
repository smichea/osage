// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
const installed = new WeakMap();
const tone = '#include <tonemapping_fragment>';
const fog = '#include <fog_fragment>';

// vViewPosition points back to the current eye. Column one of the rigid
// view matrix expresses world up in that eye's frame, including a mirror.
const curve = `
    weight += weight * (1.0 - weight) * mix(osageFogSlopes.x, osageFogSlopes.y, weight);
`;

const haze = calibrated => `
#if defined(USE_FOG) && defined(FOG_EXP2)
  if (!isOrthographic) {
    vec3 ray = -vViewPosition;
    float range2 = dot(ray, ray);
    float elevation = clamp(dot(ray, viewMatrix[1].xyz) * inversesqrt(max(range2, 1e-12)), 0.0, 1.0);
    vec3 sky = mix(osageFogHorizon, osageFogZenith, 1.0 - exp(-osageFogFalloff * elevation));
    float weight = 1.0 - exp(-fogDensity * fogDensity * range2);${calibrated ? curve : ''}
    gl_FragColor.rgb = mix(gl_FragColor.rgb, sky, weight);
  }
#endif
`;

const ordinary = `
#ifdef FOG_EXP2
  if (isOrthographic)
#endif
  {
    #include <fog_fragment>
  }
`;

function linearColour(value) {
  return value?.isColor && [value.r, value.g, value.b].every(Number.isFinite);
}

// On the power branch of sRGB, the linear weight needed to match a
// displayed blend w of a neutral patch r against white is
// ((u + (1-u)w)^2.4 - r)/(1-r), where u = r^(1/2.4).
// Fit both endpoint slopes, keeping the clear and opaque limits exact.
function contrastSlopes(r) {
  const log = Math.log(r) / 2.4;
  const end = -2.4 * Math.expm1(log) / (1 - r);
  return {x: end * Math.exp(1.4 * log) - 1, y: 1 - end};
}

/** Match FogExp2 to the caller's Y-up gradient sky. Pass live linear
 * THREE.Color objects and update them in place before drawing. Install
 * before forwarding the source hooks to lighting copies. Dispose the
 * copies and remove later hooks before calling the returned function.
 * A shared contrastReference in [.01, 1) calibrates the curve against
 * that linear grey on white. Use 1 for the original radial law. */
export function useSkyFog(material, {horizon, zenith, falloff = 5.5, contrastReference = 1} = {}) {
  if (!material?.isMeshStandardMaterial || material.transparent || material.transmission || installed.has(material))
    throw new TypeError('Expected an opaque standard material without sky fog');
  if (!linearColour(horizon) || !linearColour(zenith))
    throw new TypeError('Expected linear horizon and zenith colours');
  if (!Number.isFinite(falloff) || falloff < 0 || !Number.isFinite(Math.fround(falloff)))
    throw new RangeError('Expected a finite nonnegative sky falloff');
  if (!Number.isFinite(contrastReference) || contrastReference < .01 || contrastReference > 1)
    throw new RangeError('Expected a linear grey from .01 to 1');

  const compile = material.onBeforeCompile, key = material.customProgramCacheKey;
  const calibrated = contrastReference !== 1;
  const name = key.call(material) + '-osage-sky-fog-v1' + (calibrated ? '-contrast' : '');
  const uniforms = {
    osageFogHorizon: {value: horizon},
    osageFogZenith: {value: zenith},
    osageFogFalloff: {value: falloff},
  };
  if (calibrated) uniforms.osageFogSlopes = {value: contrastSlopes(contrastReference)};
  let bound = false;
  function released() {
    bound = false;
    material.removeEventListener('dispose', released);
  }
  function patch(shader, renderer) {
    compile.call(this, shader, renderer);
    const source = shader.fragmentShader;
    const start = source.indexOf(tone), end = source.indexOf(fog);
    if (!source.includes('varying vec3 vViewPosition;') || !source.includes('#include <fog_pars_fragment>') ||
        start < 0 || end <= start || start !== source.lastIndexOf(tone) || end !== source.lastIndexOf(fog))
      throw new Error('Unsupported sky fog shader');
    // Three can reuse a cached program with the last uniform dictionary.
    // Keep these slots even when this particular pass has no fog.
    Object.assign(shader.uniforms, uniforms);
    // Three supplies fogColor in the target colour space. The live colours
    // above are scene-linear and go through the ordinary output path once.
    shader.fragmentShader = `
      uniform vec3 osageFogHorizon, osageFogZenith;
      uniform float osageFogFalloff;
    ` + (calibrated ? 'uniform vec2 osageFogSlopes;\n' : '') +
      source.replace(tone, haze(calibrated) + tone).replace(fog, ordinary);
    if (this === material && !bound && installed.get(material) === released) {
      bound = true;
      material.addEventListener('dispose', released);
    }
  }
  const cacheKey = () => name;
  material.onBeforeCompile = patch;
  material.customProgramCacheKey = cacheKey;
  material.needsUpdate = true;
  installed.set(material, released);
  return () => {
    if (installed.get(material) !== released) return;
    if (material.onBeforeCompile !== patch || material.customProgramCacheKey !== cacheKey)
      throw new Error('Remove the outer material hook before sky fog');
    installed.delete(material);
    material.onBeforeCompile = compile;
    material.customProgramCacheKey = key;
    material.needsUpdate = true;
    // Drop cached programs before a later installation with other colours.
    if (bound) material.dispose();
  };
}
