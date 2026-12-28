// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


import type { MeshBasicMaterial, Vector4 } from "three";

// Moving a corner can change texture interpolation if rasterization
// rounds its position without the matching change of UV and depth.
// Integer viewport origins and half-integer centres lie on this grid.
const align = `
    // Align in framebuffer pixels, then intersect that ray with the
    // original plane. Correct UV and clip W together for interpolation.
    vec2 grid = osageViewport.zw * 8.0;
    if (gl_Position.w > 0.0 && all(greaterThan(grid, vec2(0.0)))) {
      vec2 ndc = round(gl_Position.xy * grid / gl_Position.w) / grid;
      mat4 mvp = projectionMatrix * modelViewMatrix * instanceMatrix;
      mat2 axes = mat2(mvp[0].xy - ndc * mvp[0].w, mvp[1].xy - ndc * mvp[1].w);
      if (abs(determinant(axes)) > 1e-8) {
        vec2 shift = inverse(axes) * (ndc * gl_Position.w - gl_Position.xy);
        vec2 cell = cropped + shift / osageSide;
        if (all(lessThanEqual(abs(shift), vec2(0.5 * osageSide * osageTexel))) &&
            all(greaterThanEqual(cell, vec2(0.0))) && all(lessThanEqual(cell, vec2(1.0)))) {
          transformed.xy += shift;
          vMapUv = (cell + osageCell) / osageGrid;
          mvPosition = modelViewMatrix * (instanceMatrix * vec4(transformed, 1.0));
          gl_Position = projectionMatrix * mvPosition;
        }
      }
    }
`;

/** Move the vertices in local coordinates so normal axes remain rigid.
 * Install last so the depth path sees the corrected projection. */
export function installWindow(shader: Parameters<MeshBasicMaterial["onBeforeCompile"]>[0],
  side: number, tile: number, trim: boolean, viewport?: Vector4) {
  const project = "#include <project_vertex>", begin = "#include <begin_vertex>";
  if (!shader.vertexShader.includes("#include <uv_vertex>") ||
      !shader.vertexShader.includes(begin) || !shader.vertexShader.includes(project)) {
    throw new Error("missing Three.js card projection chunks");
  }
  let declarations = "attribute vec2 osageCell; uniform vec2 osageGrid;\n";
  let local = "";
  if (trim || viewport) {
    shader.uniforms.osageSide = { value: side };
    declarations += "uniform float osageSide;\n";
    if (trim) declarations += "attribute vec4 osageWindow;\n";
    if (viewport) {
      declarations += "uniform vec4 osageViewport; uniform float osageTexel;\n";
      shader.uniforms.osageViewport = { value: viewport };
      shader.uniforms.osageTexel = { value: 1 / tile };
    }
    // Leave room inside the transparent border for the alignment step.
    local = `
      vec2 cropped = ${trim ? "mix(osageWindow.xy, osageWindow.zw, uv)" : "uv"};
      ${viewport ? "cropped = clamp(cropped, vec2(0.25 * osageTexel), vec2(1.0 - 0.25 * osageTexel));" : ""}
      transformed.xy += (cropped - uv) * osageSide;
      vMapUv = cropped;
    `;
  }
  shader.vertexShader = declarations + shader.vertexShader.replace(begin, begin + local)
    .replace(project, "vMapUv = (vMapUv + osageCell) / osageGrid;\n" + project + (viewport ? align : ""));
}
