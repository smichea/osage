// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


import { Color, type MeshStandardMaterial, type Texture } from "three";

type Shader = Parameters<MeshStandardMaterial["onBeforeCompile"]>[0];
const black = new Color(0);
const normalMaps = "#include <normal_fragment_maps>";

// Reflect the negative hemisphere across the edge of the octahedron.
// Choose the positive half at zero so an axis never collapses.
const fold = `
  vec2 osageFold(vec2 v) {
    return (1.0 - abs(v.yx)) * (2.0 * step(vec2(0.0), v) - 1.0);
  }
`;

/** Keep the skin vertex transform and material maps on a temporary batch. */
export function captureSurface(material: MeshStandardMaterial) {
  if ("isMeshPhysicalMaterial" in material || material.lightMap || material.aoMap || material.envMap ||
      material.emissiveMap || !material.emissive.equals(black) || material.alphaHash ||
      material.wireframe || !material.colorWrite || !material.depthWrite) {
    throw new Error("expected an opaque standard surface without extra lighting");
  }
  const skin = material.onBeforeCompile;
  material.customProgramCacheKey = () => "osage-capture-surface-v1";
  material.onBeforeCompile = function (shader, renderer) {
    skin.call(this, shader, renderer);
    const end = shader.fragmentShader.indexOf(normalMaps);
    if (end < 0) throw new Error("missing Three.js normal maps");
    // Attachment 0 is sRGB with a coverage channel. Attachment 1 is
    // linear data. Stop before any lighting, fog or tone mapping.
    shader.fragmentShader = `
      layout(location = 1) out highp vec4 osageSurface;
      ${fold}
      ${shader.fragmentShader.slice(0, end + normalMaps.length)}
      vec2 xy = normal.xy / dot(abs(normal), vec3(1.0));
      if (normal.z < 0.0) xy = osageFold(xy);
      gl_FragColor = vec4(diffuseColor.rgb, 1.0);
      osageSurface = vec4(0.5 * (xy + 1.0), roughnessFactor, metalnessFactor);
    }`;
  };
}

/** Feed the sampled surface to the same Three.js lighting as a nearby skin. */
export function shadeSurface(shader: Shader, surface: Texture) {
  const project = "#include <project_vertex>";
  if (!shader.vertexShader.includes(project) || !shader.fragmentShader.includes(normalMaps)) {
    throw new Error("missing Three.js surface chunks");
  }
  shader.uniforms.osageSurfaceMap = { value: surface };
  // Capture looks down -Z. The upright card's rigid transform takes
  // its axes into the current camera frame, including camera pitch.
  const basis = "varying highp mat3 osageBasis;\n";
  shader.vertexShader = basis + shader.vertexShader.replace(project, project + `
    osageBasis = mat3(modelViewMatrix) * mat3(instanceMatrix);
  `);
  shader.fragmentShader = basis + fold + "uniform highp sampler2D osageSurfaceMap;\n" +
    shader.fragmentShader.replace(normalMaps, `
      vec4 properties = texture2D(osageSurfaceMap, vMapUv) / osageCoverage;
      vec2 xy = properties.xy * 2.0 - 1.0;
      vec3 direction = vec3(xy, 1.0 - dot(abs(xy), vec2(1.0)));
      if (direction.z < 0.0) direction.xy = osageFold(xy);
      normal = normalize(osageBasis * direction);
      nonPerturbedNormal = normal;
      roughnessFactor = properties.b;
      metalnessFactor = properties.a;
    `);
}
