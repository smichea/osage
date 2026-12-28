// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {Color} from 'three';

const installed = new WeakSet();
const project = '#include <project_vertex>';
const light = '#include <lights_fragment_end>';
const attribute = 'attribute float osageSkyGloss;';
const mask = 'varying float vOsageSkyGloss;\n';
const assign = 'vOsageSkyGloss = osageSkyGloss;';
const strip = 'uniform vec2 osageGlossAxis;\nvarying highp vec2 vOsageGlossSection;\n';

// Each ramp contributes its rise between consecutive stations. The sum
// is continuous at the joints and clamps to the outer elevations.
function section(count) {
  return `
  {
    vec4 p = vec4( transformed, 1.0 );
    #ifdef USE_BATCHING
      p = batchingMatrix * p;
    #endif
    #ifdef USE_INSTANCING
      p = instanceMatrix * p;
    #endif
    vec3 local = ( modelMatrix * p ).xyz - osageGlossStart;
    float along = dot( local.xz, osageGlossAxis ), height = -local.y;
    for ( int i = 0; i < ${count}; i++ ) {
      vec3 ramp = osageGlossRamps[i];
      height += clamp( ( along - ramp.x ) * ramp.y, 0.0, 1.0 ) * ramp.z;
    }
    vOsageGlossSection = vec2( dot( local.xz, vec2( -osageGlossAxis.y, osageGlossAxis.x ) ), height );
  }
`;
}

// Integrate the two sky wedges in transformed cosine space. Their
// horizon arcs together span pi. The other arcs lie on the two edge
// planes and the lobe horizon, respectively. All four angles here
// are atan2(positive, signed) in [0,pi]. Keep even an exactly
// transverse ray off the singular intersection of the three planes.
const clipped = `
    float visible = sky;
    if ( vOsageGlossSection.y > -0.02 ) {
      vec3 d = normalize( ray * mat3( viewMatrix ) );
      float x = max( abs( dot( d.xz, osageGlossAxis ) ), 1e-5 );
      float z = dot( d.xz, vec2( -osageGlossAxis.y, osageGlossAxis.x ) );
      float gap = max( vOsageGlossSection.y, 0.01 );
      vec2 side = vec2( z, -z );
      vec2 edge = osageGlossHalfWidth + vec2( -vOsageGlossSection.x, vOsageGlossSection.x );
      vec2 facing = gap * side - edge * d.y;
      float width = 2.0 * a / ( 1.0 + a );
      vec2 scale = sqrt( mix( facing * facing, gap * gap + edge * edge, width * width ) );
      vec2 arc = 1.570796327 + atan( ( gap * d.y + edge * side ) / ( x * scale ) );
      vec2 clipArc = 1.570796327 - atan( ( edge * ( x * x + z * z ) + gap * d.y * side ) / ( x * gap ) );
      float openSky = sky - 0.5 + 0.159154943 * ( dot( arc, facing / scale ) + clipArc.x + clipArc.y );
      visible = mix( sky, clamp( openSky, 0.0, sky ), smoothstep( -0.02, 0.0, vOsageGlossSection.y ) );
    }
`;

// Approximate the unsigned part of each wedge on the transformed
// cosine hemisphere. Interpolate the squared values on the bisector,
// its perpendicular and the roof axis. Reuse the horizon normalization.
const elliptic = `
    float visible = sky;
    if ( vOsageGlossSection.y > -0.02 ) {
      vec3 d = ray * mat3( viewMatrix );
      float x = dot( d.xz, osageGlossAxis );
      float z = dot( d.xz, vec2( -osageGlossAxis.y, osageGlossAxis.x ) );
      float gap = max( vOsageGlossSection.y, 0.01 );
      vec2 edge = osageGlossHalfWidth + vec2( -vOsageGlossSection.x, vOsageGlossSection.x );
      vec2 facing = gap * vec2( z, -z ) - edge * h;
      float w = 4.0 * a * a, t = ( 1.0 + a ) * ( 1.0 + a ), q = w * dot( ray, ray );
      float axial = 0.4 * w * x * x / max( 1e-12, w * x * x + t * ( h * h + z * z ) );
      vec2 invEdge = inversesqrt( max( vec2(1e-14), ( t - w ) * facing * facing + q * ( gap * gap + edge * edge ) ) );
      vec2 mutual = ( ( t - w ) * h * facing - q * edge ) * invUp * invEdge;
      vec2 b = sqrt( clamp( 0.5 - 0.5 * mutual, 0.0, 1.0 ) );
      vec2 j = 1.0 - b;
      float u = y * invUp;
      vec2 v = ( 1.0 + a ) * facing * invEdge;
      vec2 s = 0.5 * ( u + v );
      vec2 energy = sqrt( j * j + 2.0 * b * ( s * s / ( 1.0 + b ) + axial * j ) );
      vec2 wedge = s + min( energy, 1.0 - 0.5 * abs( u - v ) );
      float openSky = 0.5 * ( wedge.x + wedge.y );
      visible = mix( sky, clamp( openSky, 0.0, sky ), smoothstep( -0.02, 0.0, vOsageGlossSection.y ) );
    }
`;

// Approximate the fraction of a GGX lobe above a level horizon.
// Use r187's PMREM direction and a transition width 2r²/(1+r²).
// The direction need not be normalized when both terms in the
// denominator carry its squared length. World up is column 1 in view.
function contribution(masked, openings) {
  const radiance = openings
    ? '( osageGlossGround * ( 1.0 - sky ) + osageGlossSky * visible )'
    : 'mix( osageGlossGround, osageGlossSky, sky )';
  return `
#if defined( RE_IndirectSpecular ) && !defined( USE_ENVMAP )
  ${masked && openings ? 'if ( vOsageSkyGloss > 0.0 ) ' : ''}{
    float a = material.roughness * material.roughness;
    vec3 ray = mix( reflect( -geometryViewDir, geometryNormal ), geometryNormal, a * a );
    float h = dot( ray, viewMatrix[ 1 ].xyz );
    float y = h * ( 1.0 + a );
    float width2 = 4.0 * a * a * max( 0.0, dot( ray, ray ) - h * h );
    float invUp = inversesqrt( max( 1e-8, y * y + width2 ) );
    float sky = clamp( 0.5 + 0.5 * y * invUp, 0.0, 1.0 );
    ${openings}radiance += ${radiance}${masked ? ' * clamp( vOsageSkyGloss, 0.0, 1.0 )' : ''};
  }
#endif
`;
}

function unique(text, token) {
  return text.includes(token) && text.indexOf(token) === text.lastIndexOf(token);
}

function patch(shader, uniforms, masked, count, openings) {
  const {vertexShader, fragmentShader} = shader;
  const reserved = /\b(?:osageGloss|vOsageGloss)/;
  const shared = masked && /\b(?:osageSkyGloss|vOsageSkyGloss)\b/.test(vertexShader + '\n' + fragmentShader);
  if (!unique(fragmentShader, light) || ((masked || count) && !unique(vertexShader, project)) ||
      (shared && !(unique(vertexShader, attribute) && unique(vertexShader, mask) &&
        unique(vertexShader, assign) && unique(fragmentShader, mask))) ||
      reserved.test(fragmentShader) || reserved.test(vertexShader) ||
      Object.keys(uniforms).some(name => name in shader.uniforms))
    throw new Error('Unsupported or already modified sky gloss shader');

  // The paint grain hook uses the same face selection in either order.
  if (masked && !shared) {
    shader.vertexShader = attribute + '\n' + mask + vertexShader.replace(project, project + '\n ' + assign);
  }
  if (count) shader.vertexShader = strip + `uniform vec3 osageGlossStart, osageGlossRamps[${count}];\n` +
    shader.vertexShader.replace(project, project + section(count));
  Object.assign(shader.uniforms, uniforms);
  shader.fragmentShader = (masked && !shared ? mask : '') + 'uniform vec3 osageGlossGround, osageGlossSky;\n' +
    (count ? strip + 'uniform float osageGlossHalfWidth;\n' : '') +
    fragmentShader.replace(light, contribution(masked, openings) + light);
}

function shelterUniforms({halfWidth, centres}) {
  if (!(Number.isFinite(halfWidth) && halfWidth > 0 && Math.fround(halfWidth) > 0 &&
      Number.isFinite(Math.fround(halfWidth))) ||
      !Array.isArray(centres) || centres.length < 2 || centres.length > 17)
    throw new RangeError('Expected positive half-width and 2 to 17 roof stations');
  for (const p of centres)
    if (!p?.isVector3 || ![p.x,p.y,p.z].every(v => Number.isFinite(v) && Number.isFinite(Math.fround(v))))
      throw new TypeError('Expected finite Vector3 roof centres');
  const first = centres[0], axis = centres.at(-1).clone().sub(first).setY(0).normalize();
  const ramps = new Float32Array(3 * (centres.length - 1));
  let start = 0;
  for (let i=1; i<centres.length; i++) {
    const delta = centres[i].clone().sub(first), end = delta.dot(axis);
    if (!(end > start) || Math.abs(axis.x * delta.z - axis.z * delta.x) > .001)
      throw new RangeError('Expected increasing roof stations on one horizontal axis');
    ramps.set([start, 1 / (end - start), centres[i].y - centres[i-1].y], 3 * (i-1));
    start = end;
  }
  if (!ramps.every(Number.isFinite)) throw new RangeError('Roof exceeds uniform range');
  return {
    osageGlossAxis: {value: [axis.x, axis.z]}, osageGlossStart: {value: first.clone()},
    osageGlossHalfWidth: {value: halfWidth}, osageGlossRamps: {value: ramps},
  };
}

function valid(color, intensity) {
  return color?.isColor && [color.r, color.g, color.b].every(value =>
    Number.isFinite(value) && value >= 0 && Number.isFinite(Math.fround(value * intensity)));
}

/** Add a specular sky to an opaque standard material without an environment
 * map. Supply two linear Three colours and a nonnegative radiance scale.
 * With masked:true all geometries need the scalar attribute osageSkyGloss.
 * An optional shelter specifies halfWidth and 2 to 17 ordered centres
 * (Vector3s on a straight XZ axis along the underside, world metres).
 * For rough paint, shelter.quality 'light' approximates the two openings
 * without angular functions. The default 'full' integrates clipped arcs.
 * Split triangles at grade changes. The roof extends past both ends.
 * Install before creating lighting variants. Remove in reverse hook order.
 * Call release.update({sky,ground,intensity}) between frames to change the
 * lighting without recompilation. Mask and shelter are fixed until release. */
export function useSkyGloss(material, options) {
  if (!material?.isMeshStandardMaterial || material.isMeshPhysicalMaterial ||
      material.isNodeMaterial || material.envMap || material.transparent ||
      installed.has(material))
    throw new TypeError('Expected an unbound opaque standard material without an environment map');

  const {masked = false, shelter} = options;
  if (typeof masked !== 'boolean') throw new TypeError('Expected a boolean sky gloss mask');
  const uniforms = {osageGlossSky: {value: new Color()}, osageGlossGround: {value: new Color()}};
  if (shelter !== undefined) Object.assign(uniforms, shelterUniforms(shelter));
  const count = shelter ? shelter.centres.length - 1 : 0;
  const quality = shelter?.quality === undefined ? 'full' : shelter.quality;
  if (quality !== 'light' && quality !== 'full') throw new TypeError('Expected full or light shelter quality');
  const openings = !count ? '' : quality === 'light' ? elliptic : clipped;
  let active = true, compiled = false;
  function update({sky, ground, intensity, masked: choice = masked, shelter: roof = shelter}) {
    if (!active || choice !== masked || roof !== shelter)
      throw new Error('Inactive or incompatible sky gloss binding');
    if (!Number.isFinite(intensity) || intensity < 0 ||
        !valid(sky, intensity) || !valid(ground, intensity))
      throw new RangeError('Expected finite nonnegative linear colours and intensity');
    uniforms.osageGlossSky.value.copy(sky).multiplyScalar(intensity);
    uniforms.osageGlossGround.value.copy(ground).multiplyScalar(intensity);
  }
  update(options);

  const before = material.onBeforeCompile, key = material.customProgramCacheKey;
  // Three's default cache key uses the source text of the original hook.
  const name = key.call(material) + (masked ? '-osage-sky-gloss-mask-v1' : '-osage-sky-gloss-v1') +
    (count ? '-shelter-' + count + '-' + quality : '');
  const cacheKey = () => name;
  function disposed() {
    compiled = false;
    material.removeEventListener('dispose', disposed);
  }
  function compile(shader, renderer) {
    before.call(this, shader, renderer);
    patch(shader, uniforms, masked, count, openings);
    if (this === material && !compiled && active) {
      material.addEventListener('dispose', disposed);
      compiled = true;
    }
  }
  material.onBeforeCompile = compile;
  material.customProgramCacheKey = cacheKey;
  installed.add(material);
  material.needsUpdate = true;

  function release() {
    if (!active) return;
    if (material.onBeforeCompile !== compile || material.customProgramCacheKey !== cacheKey)
      throw new Error('Remove the outer material hook before sky gloss');
    active = false;
    installed.delete(material);
    material.onBeforeCompile = before;
    material.customProgramCacheKey = key;
    // A cached lighting copy can still refer to the old uniforms.
    uniforms.osageGlossSky.value.setScalar(0);
    uniforms.osageGlossGround.value.setScalar(0);
    material.needsUpdate = true;
    // r187 caches the program and uniform dictionary on the material.
    // Reattaching the same variant must bind the new uniforms.
    if (compiled) material.dispose();
  }
  release.update = update;
  return release;
}
