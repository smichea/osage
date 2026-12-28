// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {Color, Group, Mesh, Vector3} from 'three';
import {arborLevel, arborLOD, arborTransition, derive, foliage, material, sweep} from '../../../../crates/osage-procedural/web/arbor.mjs';
import {barkMip, stemSurface} from '../../../../crates/osage-procedural/web/stem-surface.mjs';
import {barkDetail, barkView, budgetBark} from '../../../../crates/osage-procedural/web/bark-budget.mjs';
import {habits, skeleton, stemBounds} from './habit.mjs';
import {distantLeaf, leaf} from './leaves.mjs';
import {bark} from './bark.mjs';

const closure = {oak: .082, beech: .11, birch: .125, fir: .078, willow: .14};
const lightSize = 256;

function section({stem, height}, y) {
  const t = Math.min(1, y / height) * (stem.points.length - 1);
  const i = Math.min(stem.points.length - 2, Math.floor(t)), f = t - i;
  return {
    focus: stem.points[i].clone().lerp(stem.points[i + 1], f).toArray(),
    radius: stem.radii[i] * (1 - f) + stem.radii[i + 1] * f,
  };
}

export function trunkMap(model, tile, history, year, textureMip = 0) {
  const {height, seed, species} = model;
  return stemSurface(tile, {
    height, seed, history, year, textureMip, closure: closure[species], foot: species === 'birch' ? .74 : 0,
    radiusAt: y => section(model, y).radius,
  });
}

// Lay a comb of needles on the fir. Give the broad blades a range of
// sky-facing orientations. The willow's narrow blades follow its shoots.
function placement({species, height, spread}) {
  const green = new Color(habits[species].green);
  const x = new Vector3(), y = new Vector3(), z = new Vector3(), size = new Vector3();
  const sky = new Vector3(0, 1, 0), right = new Vector3(1, 0, 0);
  const needle = species === 'fir', pendant = species === 'willow';
  const base = {oak: 1.35, beech: 1.64, birch: 1.36, willow: 1.62, fir: 3.65}[species];
  return (matrix, color, origin, tangent, random, index, shoot) => {
    const theta = derive(shoot.seed, 0) * 1.462918e-9 + 2.399963 * index + random(-.23, .23);
    if (needle) {
      y.crossVectors(sky, tangent).normalize().multiplyScalar(index % 2 ? 1 : -1);
      y.addScaledVector(tangent, random(.24, .93));
      y.y += random(-.22, .45);
    } else {
      y.set(Math.sin(theta), pendant ? random(-2.2, -.65) : random(-.92, .63), Math.cos(theta));
      y.addScaledVector(tangent, random(.16, .64));
    }
    y.normalize();
    x.crossVectors(y, Math.abs(y.y) < .99 ? sky : right).normalize();
    x.applyAxisAngle(y, random(-.86, .86));
    z.crossVectors(x, y);
    const scale = base * random(.72, 1.24);
    size.set(scale * (needle ? 2.05 : 1), scale, scale);
    matrix.makeBasis(x, y, z).scale(size).setPosition(origin);
    const exposed = Math.min(1, .56 * origin.y / height + .49 * Math.hypot(origin.x, origin.z) / spread);
    const shade = .39 + .72 * exposed;
    color.copy(green).multiplyScalar(shade * random(.67, 1.17));
    color.r *= random(.78, 1.21);
    color.b *= random(.81, 1.23);
  };
}

export function tree(species, seed, detail = 1, history = [], year = 0) {
  if (detail !== 0 && detail !== 1) throw new RangeError('Bad tree detail');
  return assemble(skeleton(species, seed), detail, history, year);
}

function checkMode(mode) {
  if (mode !== 'original' && mode !== 'two-triangle') throw new RangeError('Unknown distant blade mode');
}

function treeDemand(entries, camera, {width, height}) {
  if (!Array.isArray(entries)) throw new RangeError('Invalid tree cell');
  const project = barkView(camera, width, height);
  return entries.map(entry => {
    const {id, species, seed, position} = entry ?? {};
    const {height, circumference, reach} = stemBounds(species, seed);
    return {id, height, circumference, pixelsPerMetre: project(position, height, reach)};
  });
}

/** Describe the maps of upright treeLevel instances for a mixed plan.
 * The selected key is the textureMip to apply to each tree by id. */
export function treeDetails(entries, camera, view = {}) {
  return treeDemand(entries, camera, view).map(entry => barkDetail(entry, lightSize));
}

/** Plan the bark of upright treeLevel instances at world positions
 * [x,y,z] in metres. Call after updating the camera projection. Join
 * levels back by id, never by seed or input order. */
export function planTreeCell(entries, camera, {width, height, maxBytes, maxTextureSize} = {}) {
  const demand = treeDemand(entries, camera, {width, height});
  return budgetBark(demand, {maxBytes, maxTextureSize, size: lightSize});
}

/** Generate just the selected static level for a distant cell or export.
 * The optional band.textureMip (0..3) reduces the six bark maps. */
export function treeLevel(species, seed, band, history = [], year = 0, mode = 'two-triangle') {
  checkMode(mode);
  return assemble(skeleton(species, seed), 0, history, year, {band, mode});
}

/** A light tree and its more distant representations, all from one skeleton. */
export function treeLOD(species, seed, bands, history = [], year = 0, mode = 'original') {
  checkMode(mode);
  const model = skeleton(species, seed);
  const base = assemble(model, 0, history, year);
  const blade = mode === 'two-triangle' ? distantLeaf(base.getObjectByName('foliage').geometry) : undefined;
  return arborLOD(model.axes, base, bands, blade);
}

/** Runtime view. Add group to the scene and call update(camera) before
 * rendering. Use treeLevel for a static export of a reduced level. */
export function treeTransition(species, seed, bands, history = [], year = 0, steps = 16) {
  const model = skeleton(species, seed);
  const base = assemble(model, 0, history, year);
  const blade = distantLeaf(base.getObjectByName('foliage').geometry);
  return arborTransition(model.axes, base, bands, blade, steps);
}

function assemble(model, detail, history, year, single) {
  const {species, seed} = model;
  const tile = bark(species, seed, detail ? 512 : lightSize);
  const {textureMip = 0} = single?.band ?? {};
  const chart = trunkMap(model, tile, history, year, textureMip);
  const group = new Group();
  group.name = species;
  group.userData = {schema: 'osage.tree/1', species, seed, detail, year};
  const tint = (colour, a, i) => {
    const r = a.radii[i];
    if (species === 'birch' && r < .09 && a !== model.stem) {
      const t = .072 + .86 * (r / .09) ** 2;
      colour.setRGB(t, .84 * t, .78 * t);
    } else colour.setScalar(a.root ? .55 : 1);
  };
  const trunk = new Mesh(sweep([model.stem], detail, tint, model.height), material(chart, 1.12));
  trunk.name = 'trunk';
  trunk.userData = section(model, 1.8);
  // Three r187 sorts opaque draws by material id. Preserve the same
  // wood-before-leaves ordering at coincident samples in both builders.
  const woodMaterial = material(barkMip(tile, textureMip), .81);
  const blade = leaf(species, seed, detail), pose = placement(model);
  const level = single && arborLevel(model.axes, {
    band: single.band, blade, detail, pose, tint,
    distantBlade: single.mode === 'two-triangle' ? distantLeaf(blade) : undefined,
  });
  if (level) group.userData.reduction = level.reduction;
  if (textureMip) group.userData.reduction.textureMip = textureMip;
  const branches = new Mesh(level?.wood ?? sweep(model.axes, detail, tint), woodMaterial);
  branches.name = 'branches';
  const crown = level?.crown ?? foliage(model.axes, blade, detail, pose);
  for (const mesh of [trunk, branches, crown]) {
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
