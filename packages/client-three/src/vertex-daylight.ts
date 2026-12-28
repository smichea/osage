// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


import { MeshStandardMaterial } from "three";

const varyings = `
  varying vec3 osageFront;
  #ifdef DOUBLE_SIDED
    varying vec3 osageBack;
  #endif
`;

// Reuse the installed Three.js light equations and DFG table. For a
// plane with a constant normal the geometry roughness term is zero.
const evaluate = `
  #include <lights_pars_begin>
  #include <lights_physical_pars_fragment>
  uniform vec3 diffuse;
  uniform float roughness;

  vec3 osageDaylight(vec3 normal) {
    PhysicalMaterial material;
    material.diffuseColor = diffuse;
    #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA) || defined(USE_INSTANCING_COLOR) || defined(USE_BATCHING_COLOR)
      material.diffuseColor *= vColor.rgb;
    #endif
    material.diffuseContribution = material.diffuseColor;
    material.metalness = 0.0;
    material.roughness = roughness;
    material.specularColor = vec3(0.04);
    material.specularColorBlended = material.specularColor;
    material.specularF90 = 1.0;
    ReflectedLight reflectedLight = ReflectedLight(vec3(0.0), vec3(0.0), vec3(0.0), vec3(0.0));
    #include <lights_fragment_begin>
    #include <lights_fragment_end>
    return reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + reflectedLight.directSpecular;
  }
`;

/** Clone a plain, opaque dielectric for approximate daylight on broad
 * planar faces with explicit normals. Keep material features fixed.
 * Caller owns the clone. Point lights, shadows and IBL use stock shading. */
export function vertexDaylight(source: MeshStandardMaterial): MeshStandardMaterial {
  if (source.constructor !== MeshStandardMaterial || source.onBeforeCompile !== MeshStandardMaterial.prototype.onBeforeCompile ||
      source.transparent || source.opacity !== 1 || source.alphaHash || source.alphaTest || source.flatShading ||
      source.metalness !== 0 || !(source.roughness >= 0.6 && source.roughness <= 1) ||
      source.map || source.alphaMap || source.normalMap || source.bumpMap || source.displacementMap ||
      source.emissiveMap || source.lightMap || source.aoMap || source.envMap || source.roughnessMap ||
      source.metalnessMap || source.wireframe) {
    throw new RangeError("vertex daylight needs a plain opaque matte surface");
  }
  const material = source.clone();
  material.customProgramCacheKey = () => "osage-vertex-daylight-v1";
  material.onBeforeCompile = (shader) => {
    if (shader.envMap || shader.shadowMapEnabled || shader.numLightProbes || shader.numLightProbeGrids ||
        shader.numSunLights || shader.numSpotLights || shader.numPointLights || shader.numRectAreaLights) return;

    const main = "void main() {", world = "#include <worldpos_vertex>";
    const { vertexShader: vertex, fragmentShader: fragment } = shader;
    const start = fragment.indexOf("#include <normal_fragment_begin>");
    const end = fragment.indexOf("#include <opaque_fragment>");
    if (!vertex.includes(main) || !vertex.includes(world) || start < 0 || end <= start) {
      throw new Error("unexpected Three.js daylight shader");
    }
    shader.vertexShader = varyings + vertex.replace(main, evaluate + main).replace(world, `
      osageFront = osageDaylight(vNormal);
      #ifdef DOUBLE_SIDED
        osageBack = osageDaylight(-vNormal);
      #endif
      ${world}
    `);
    shader.fragmentShader = varyings + fragment.slice(0, start) + `
      vec3 outgoingLight = osageFront;
      #ifdef DOUBLE_SIDED
        if (!gl_FrontFacing) outgoingLight = osageBack;
      #endif
      outgoingLight += totalEmissiveRadiance;
    ` + fragment.slice(end);
  };
  return material;
}
