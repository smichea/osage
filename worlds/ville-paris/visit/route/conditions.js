// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';

const wetSurfaces = new Set(['collider/road', 'collider/quay', 'collider/courtyard-floor']);
const palette = {
  day: [0xafc4d3, 0xfff4dd, 0x96a6ad, 2.3, 0xfff0d6, 2.2],
  rain: [0x82929c, 0xd0dfec, 0x75858a, 1.45, 0xc9d5df, .62],
  night: [0x222c46, 0x9db4da, 0x525b70, .56, 0xc2cee8, .31],
};

// Catch vertical rainfall on the highest collision surface in each XZ column. A roof or
// bridge deck therefore catches the drops before they can appear in its sheltered passage.
function surfaceHeights(shapes) {
  const bins = new Map(), wide = [], cell = 8;
  const key = (x, z) => x + ',' + z;
  for (const {positions, indices} of shapes)
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
      const x = positions[a], y = positions[a + 1], z = positions[a + 2];
      const ux = positions[b] - x, uz = positions[b + 2] - z, vx = positions[c] - x,
            vz = positions[c + 2] - z;
      const det = ux * vz - uz * vx;
      if (Math.abs(det) < 1e-9) continue;
      const face = {x, y, z, ux, uz, vx, vz, uy: positions[b + 1] - y, vy: positions[c + 1] - y, det};
      const x0 = Math.floor(Math.min(x, x + ux, x + vx) / cell),
            x1 = Math.floor(Math.max(x, x + ux, x + vx) / cell);
      const z0 = Math.floor(Math.min(z, z + uz, z + vz) / cell),
            z1 = Math.floor(Math.max(z, z + uz, z + vz) / cell);
      // A single large deck should cost one record rather than an unbounded grid allocation.
      if ((x1 - x0 + 1) * (z1 - z0 + 1) > 256) {
        wide.push(face);
        continue;
      }
      for (let row = z0; row <= z1; row++)
        for (let col = x0; col <= x1; col++) {
          const k = key(col, row);
          if (!bins.has(k)) bins.set(k, []);
          bins.get(k).push(face);
        }
    }
  return (x, z) => {
    let highest = -Infinity, face;
    for (const set of [wide, bins.get(key(Math.floor(x / cell), Math.floor(z / cell))) ?? []])
      for (const f of set) {
        const dx = x - f.x, dz = z - f.z;
        const u = (dx * f.vz - dz * f.vx) / f.det, v = (f.ux * dz - f.uz * dx) / f.det;
        if (u >= 0 && v >= 0 && u + v <= 1) {
          const y = f.y + u * f.uy + v * f.vy;
          if (y > highest) {
            highest = y;
            face = f;
          }
        }
      }
    if (face)
      return {
        floor: highest,
        dx: (face.uy * face.vz - face.vy * face.uz) / face.det,
        dz: (face.ux * face.vy - face.vx * face.uy) / face.det
      };
  };
}

function rainfall(scene, shapes) {
  const height = surfaceHeights(shapes);
  const side = 23, spacing = .95, count = side * side, columns = [];
  const ring = Array.from({length: 7}, (_, i) => [Math.cos(i * Math.PI / 3), Math.sin(i * Math.PI / 3)]);
  const coords =
      new THREE.BufferAttribute(new Float32Array(count * 14 * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const geo = new THREE.BufferGeometry().setAttribute('position', coords);
  const material =
      new THREE.LineBasicMaterial({color: 0xb8d3e3, transparent: true, opacity: .60, depthWrite: false});
  const mesh = new THREE.LineSegments(geo, material);
  mesh.name = 'visit-rain';
  mesh.frustumCulled = false;
  scene.add(mesh);
  let lastX, lastZ, lastSeconds;
  const noise = (x, z, salt) => {
    const h = Math.sin(x * 127.1 + z * 311.7 + salt) * 43758.5453123;
    return h - Math.floor(h);
  };
  return {
    mesh,
    draw(camera, seconds) {
      const cx = Math.floor(camera.x / spacing), cz = Math.floor(camera.z / spacing);
      if (cx === lastX && cz === lastZ && seconds === lastSeconds) return;
      lastSeconds = seconds;
      if (cx !== lastX || cz !== lastZ) {
        lastX = cx;
        lastZ = cz;
        columns.length = 0;
        for (let r = 0; r < side; r++)
          for (let c = 0; c < side; c++) {
            const gx = cx + c - (side >> 1), gz = cz + r - (side >> 1);
            const x = (gx + noise(gx, gz, 1)) * spacing, z = (gz + noise(gx, gz, 2)) * spacing;
            const support = height(x, z);
            if (support)
              columns.push({x, z, ...support, phase: noise(gx, gz, 3), speed: 5.4 + noise(gx, gz, 4) * 2});
          }
      }
      let next = columns.length * 2;
      columns.forEach(({x, z, floor, dx, dz, phase, speed}, i) => {
        const fall = seconds * speed / 7 + phase;
        const y = floor + 7 * (1 - (fall - Math.floor(fall)));
        coords.setXYZ(i * 2, x, y, z);
        coords.setXYZ(i * 2 + 1, x, Math.max(floor, y - .25), z);
        // A short expanding ripple marks the previous drop's impact on its actual surface.
        const age = (fall - Math.floor(fall)) * 7 / speed;
        if (age < .20 && Math.hypot(dx, dz) < 1) {
          const radius = .015 + .43 * age;
          for (let k = 0; k < 6; k++)
            for (let j = k; j <= k + 1; j++) {
              const sx = radius * ring[j][0], sz = radius * ring[j][1];
              coords.setXYZ(next++, x + sx, floor + dx * sx + dz * sz + .008, z + sz);
            }
        }
      });
      geo.setDrawRange(0, next);
      mesh.userData.rainColumns = columns.length;
      coords.needsUpdate = true;
    },
    dispose() {
      geo.dispose();
      material.dispose();
    }
  };
}

// Each authored lantern has a small disconnected linen panel. Group its face corners
// in world space to recover the light position, including the glTF node placement.
function panelCentres(mesh) {
  const points = mesh.geometry.getAttribute('position'), clusters = [];
  const p = new THREE.Vector3();
  for (let i = 0; i < points.count; i++) {
    p.fromBufferAttribute(points, i).applyMatrix4(mesh.matrixWorld);
    let box = clusters.find(c => c.distanceToPoint(p) < .25);
    if (!box) {
      box = new THREE.Box3();
      clusters.push(box);
    }
    box.expandByPoint(p);
  }
  return clusters.map(box => box.getCenter(new THREE.Vector3()));
}

export function visitConditions(scene, contact, initial, select, signal) {
  const sky = new THREE.HemisphereLight(), sun = new THREE.DirectionalLight();
  sun.position.set(-80, 140, 35);
  scene.background = new THREE.Color();
  scene.add(sky, sun);
  const lamps = [], glass = [], paving = [];
  let condition, rain;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function apply(value) {
    if (!Object.hasOwn(palette, value)) value = 'day';
    condition = select.value = value;
    const [bg, up, down, hemi, direct, power] = palette[value];
    scene.background.setHex(bg);
    sky.color.setHex(up);
    sky.groundColor.setHex(down);
    sky.intensity = hemi;
    sun.color.setHex(direct);
    sun.intensity = power;
    for (const light of lamps) light.visible = value === 'night';
    for (const row of glass) row.mesh.material = value === 'night' ? row.lit : row.original;
    for (const row of paving) row.mesh.material = value === 'rain' ? row.wet : row.original;
    if (value === 'rain' && !rain) rain = rainfall(scene, contact.shapes);
    if (rain) rain.mesh.visible = value === 'rain';
  }
  select.addEventListener('change', () => apply(select.value), {signal});
  apply(initial);
  select.disabled = false;
  signal.addEventListener('abort', () => {
    rain?.dispose();
    for (const row of glass) row.lit.dispose();
    for (const row of paving) row.wet.dispose();
    for (const light of lamps) scene.remove(light);
    if (rain) scene.remove(rain.mesh);
  }, {once: true});
  return {
    visual(root) {
      root.updateMatrixWorld(true);
      root.traverse(node => {
        const name = node.userData.name;
        if (wetSurfaces.has(name))
          node.traverse(mesh => {
            if (!mesh.isMesh || !mesh.material.isMeshStandardMaterial) return;
            const original = mesh.material, wet = original.clone();
            wet.roughness = Math.min(.28, original.roughness);
            wet.color.multiplyScalar(.63);
            paving.push({mesh, original, wet});
          });
        if (name === 'furnish/porte-cochere')
          node.traverse(mesh => {
            if (!mesh.isMesh || mesh.material.name !== 'Courtyard linen') return;
            const original = mesh.material, lit = original.clone();
            lit.emissive.setHex(0xffc177);
            lit.emissiveIntensity = 2.2;
            glass.push({mesh, original, lit});
            for (const centre of panelCentres(mesh)) {
              const lamp = new THREE.PointLight(0xffbd76, 6.5, 7, 2);
              lamp.name = 'courtyard-lantern';
              lamp.position.copy(centre);
              scene.add(lamp);
              lamps.push(lamp);
            }
          });
      });
      apply(condition);
    },
    draw(camera) {
      if (rain?.mesh.visible) rain.draw(camera.position, reduced.matches ? 0 : performance.now() * .001);
    },
  };
}
