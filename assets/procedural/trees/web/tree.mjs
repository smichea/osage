// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {Color, Group, Mesh, MeshStandardMaterial, Vector3} from 'three';
import {arborLevel, arborLOD, arborTransition, attachCrown, derive, foliage, material, sweep} from '../../../../crates/osage-procedural/web/arbor.mjs';
import {barkMip, stemSurface} from '../../../../crates/osage-procedural/web/stem-surface.mjs';
import {barkDetail, barkView, budgetBark} from '../../../../crates/osage-procedural/web/bark-budget.mjs';
import {habits, skeleton, stemBounds} from './habit.mjs';
import {distantLeaf, leaf} from './leaves.mjs';
import {bark} from './bark.mjs';
import {frondBlade, frondPlacement} from './frond-blades.mjs';
import {flowerLayers, seasonalGreen} from './flowers.mjs';
import {isFrond} from './fronds.mjs';

const closure = {oak: .082, beech: .11, birch: .125, fir: .078, willow: .14};
const lightSize = 256;

function section({stem, height, dna}, y) {
  const t = Math.min(1, y / height) * (stem.points.length - 1);
  let i = Math.min(stem.points.length - 2, Math.floor(t)), f = t - i;
  if (dna?.growth) {
    // The two runs of leader knots have different spacing. Look up
    // the actual ring pair at the wound's world height.
    i = 0;
    while (i + 2 < stem.points.length && stem.points[i + 1].y < y) ++i;
    f = (y - stem.points[i].y) / (stem.points[i + 1].y - stem.points[i].y);
  }
  return {
    focus: stem.points[i].clone().lerp(stem.points[i + 1], f).toArray(),
    radius: stem.radii[i] * (1 - f) + stem.radii[i + 1] * f,
  };
}

export function trunkMap(model, tile, history, year, textureMip = 0) {
  const {height, seed, species} = model;
  return stemSurface(tile, {
    height, seed, history, year, textureMip, closure: isFrond(species) ? .05 : closure[species],
    foot: (model.dna?.bark ?? species) === 'birch' ? .74 : 0,
    radiusAt: y => section(model, y).radius,
  });
}

// Lay a comb of needles on the fir. Give the broad blades a range of
// sky-facing orientations. The willow's narrow blades follow its shoots.
function placement({species: habit, height, spread, dna, scale: stature = 1}) {
  const species = dna?.leaf ?? habit;
  const green = dna?.bloom ? seasonalGreen(dna) : new Color(dna?.green ?? habits[species].green);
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
    const scale = base * random(.72, 1.24) * stature;
    size.set(scale * (needle ? 2.05 : 1), scale, scale);
    matrix.makeBasis(x, y, z).scale(size).setPosition(origin);
    const exposed = Math.min(1, .56 * origin.y / height + .49 * Math.hypot(origin.x, origin.z) / spread);
    const shade = .39 + .72 * exposed;
    color.copy(green).multiplyScalar(shade * random(.67, 1.17));
    color.r *= random(.78, 1.21);
    color.b *= random(.81, 1.23);
    // Reserve room for the blade's vertex tint (up to 1.13) so even
    // very bright user colours remain exportable as glTF COLOR_0.
    const peak = Math.max(color.r, color.g, color.b);
    if (dna && peak > .88) color.multiplyScalar(.88 / peak);
  };
}

// Use the same physical blade for the workshop, the instanced crown
// and the area-preserving distant representation.
export function treeBlade({species, seed, dna}, detail) {
  if (isFrond(species)) return frondBlade(species, seed, detail, dna?.frond?.density);
  const blade = leaf(dna?.leaf ?? species, seed, detail);
  const scale = dna?.leafScale ?? 1;
  if (scale !== 1) blade.scale(scale, scale, scale);
  return blade;
}

export function tree(species, seed, detail = 1, history = [], year = 0, dna) {
  if (detail !== 0 && detail !== 1) throw new RangeError('Bad tree detail');
  return assemble(skeleton(species, seed, dna), detail, history, year);
}

function checkMode(mode) {
  if (mode !== 'original' && mode !== 'two-triangle') throw new RangeError('Unknown distant blade mode');
}

function treeDemand(entries, camera, {width, height}) {
  if (!Array.isArray(entries)) throw new RangeError('Invalid tree cell');
  const project = barkView(camera, width, height);
  return entries.map(entry => {
    const {id, species, seed, position, dna} = entry ?? {};
    const {height, circumference, reach} = stemBounds(species, seed, dna);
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
export function treeLevel(species, seed, band, history = [], year = 0, mode = 'two-triangle', dna) {
  checkMode(mode);
  return assemble(skeleton(species, seed, dna), 0, history, year, {band, mode});
}

/** A light tree and its more distant representations, all from one skeleton. */
export function treeLOD(species, seed, bands, history = [], year = 0, mode = 'original', dna) {
  checkMode(mode);
  const model = skeleton(species, seed, dna);
  const base = assemble(model, 0, history, year, {deferLayers: true});
  const blade = mode === 'two-triangle' ? distantLeaf(base.getObjectByName('foliage').geometry) : undefined;
  return arborLOD(model.axes, base, bands, blade, flowerLayers(model, 0));
}

/** Runtime view. Add group to the scene and call update(camera) before
 * rendering. Use treeLevel for a static export of a reduced level. */
export function treeTransition(species, seed, bands, history = [], year = 0, steps = 16, dna) {
  const model = skeleton(species, seed, dna);
  const base = assemble(model, 0, history, year, {deferLayers: true});
  const blade = distantLeaf(base.getObjectByName('foliage').geometry);
  return arborTransition(model.axes, base, bands, blade, steps, flowerLayers(model, 0));
}

// The same light geometry for atlas construction and distant batches.
// Skip the six unique bark maps when only vertex tints are needed.
export function treeGeometry(species, seed, dna, band) {
  return assemble(skeleton(species, seed, dna), 0, [], 0,
    {plain: true, band, mode: 'two-triangle'});
}

function assemble(model, detail, history, year, single) {
  const {species, seed, dna} = model;
  const skin = dna?.bark ?? species, relief = dna?.relief ?? 1;
  const plain = single?.plain;
  const tile = plain ? null : bark(skin, seed, detail ? 512 : lightSize);
  const {textureMip = 0} = single?.band ?? {};
  const chart = plain ? null : trunkMap(model, tile, history, year, textureMip);
  const group = new Group();
  group.name = species;
  group.userData = {schema: 'osage.tree/1', species, seed, detail, year};
  if (dna) Object.assign(group.userData, {schema: dna.bloom ? 'osage.tree/5' : dna.frond ? 'osage.tree/4' : dna.growth ? 'osage.tree/3' : 'osage.tree/2', dna});
  const tint = (colour, a, i) => {
    const r = a.radii[i];
    if (dna?.frond && a !== model.stem) {
      // Green tissue on the supporting ribs, warmer on the oldest row.
      colour.setRGB(.58, .69 + .31 * a.age, .3);
    } else if (skin === 'birch' && r < .09 && a !== model.stem) {
      const t = .072 + .86 * (r / .09) ** 2;
      colour.setRGB(t, .84 * t, .78 * t);
    } else colour.setScalar(a.root ? .55 : 1);
  };
  const skinMaterial = plain ? new MeshStandardMaterial({vertexColors: true}) : material(chart, 1.12 * relief);
  const trunk = new Mesh(sweep([model.stem], detail, tint, model.height), skinMaterial);
  trunk.name = 'trunk';
  trunk.userData = section(model, 1.8);
  // Three r187 sorts opaque draws by material id. Preserve the same
  // wood-before-leaves ordering at coincident samples in both builders.
  const woodMaterial = plain ? skinMaterial : material(barkMip(tile, textureMip), .81 * relief);
  const blade = treeBlade(model, detail);
  const pose = dna?.frond ? frondPlacement(model, detail) : placement(model);
  const level = single && !single.deferLayers && (!plain || single.band) && arborLevel(model.axes, {
    band: single.band, blade, detail, pose, tint,
    woodError: plain ? single.band.woodError : 0,
    distantBlade: single.mode === 'two-triangle' ? distantLeaf(blade) : undefined,
  });
  if (level) group.userData.reduction = level.reduction;
  if (textureMip) group.userData.reduction.textureMip = textureMip;
  const branches = new Mesh(level?.wood ?? sweep(model.axes, detail, tint), woodMaterial);
  branches.name = 'branches';
  const crown = level?.crown ?? foliage(model.axes, blade, detail, pose);
  for (const mesh of [trunk, branches]) {
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  attachCrown(group, crown, level?.selected, single?.deferLayers ? undefined : flowerLayers(model, detail));
  return group;
}
