// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {dnaLimits, habits, treeDNA} from '../../../assets/procedural/trees/web/habit.mjs';
import {bloomLimits, defaultBloom, seasons} from '../../../assets/procedural/trees/web/bloom.mjs';
import {defaultGrowth, growthLimits} from '../../../assets/procedural/trees/web/growth.mjs';
import {frondHabits, frondLimits, terminalLimits, isFrond} from '../../../assets/procedural/trees/web/fronds.mjs';
import {librarySchemas, provenance, readLibrary} from './library.mjs';
import {fittedDNA} from './presets.mjs';
import {readRecipe} from './recipe.mjs';

const $ = id => document.getElementById(id);
const forms = {base: 'Source', narrow: 'Resserré', broad: 'Étalé', q1: 'Tallo Q1', q3: 'Tallo Q3'};
const caption = p => p.name + ' · ' + forms[p.id.split('-')[1]];
const percent = new Intl.NumberFormat('fr-FR', {style: 'percent', maximumFractionDigits: 1});
const metres = new Intl.NumberFormat('fr-FR', {maximumFractionDigits: 2});

export function editor(state, update) {
  let library, saved;
  const sliders = [];
  const current = () => state.dna ?? treeDNA(state.species);

  function apply(dna, origin, species = state.species, detail = state.detail) {
    saved = undefined;
    if (isFrond(species)) dna ??= treeDNA(species);
    update({species, dna, origin, detail, schema: dna?.bloom ? 'osage.tree/5' : dna?.frond ? 'osage.tree/4' : dna?.growth ? 'osage.tree/3' : dna ? 'osage.tree/2' : 'osage.tree/1'});
  }

  function edit(patch) {
    apply(treeDNA(state.species, {...current(), ...patch}), state.origin);
  }

  function slider(container, label, key, index) {
    const row = document.createElement('label'), output = document.createElement('output');
    const input = document.createElement('input');
    const growth = container === 'growthSliders';
    const frond = container === 'frondSliders';
    const bloom = container === 'bloomSliders';
    const [min, max] = (bloom ? bloomLimits : growth ? growthLimits : frond ? frondLimits : dnaLimits)[key];
    const step = key === 'petals' || key === 'branches' ? 1 : key === 'height' ? .01 : 'any';
    Object.assign(input, {type: 'range', min, max, step, id: bloom ? 'bloom-' + key : key + (index ?? '')});
    const name = document.createTextNode(label);
    row.append(name, input, output);
    $(container).append(row);
    input.oninput = () => {
      const x = input.valueAsNumber;
      output.value = key === 'radius' ? metres.format(x * 100) + ' cm' : key === 'height' ? metres.format(x) + ' m' : ['branches', 'petals'].includes(key) ? String(x)
        : key === 'twist' ? Math.round((x - .5) * 360) + '°' : percent.format(x);
      input.setAttribute('aria-valuetext', output.value);
    };
    // Update the readout during a drag. Generate geometry on release.
    input.onchange = () => {
      if (bloom) changeBloom({[key]: input.valueAsNumber});
      else if (growth) edit({growth: {...current().growth, [key]: input.valueAsNumber}});
      else if (frond) edit({frond: {...current().frond, [key]: input.valueAsNumber}});
      else if (key !== 'crown') edit({[key]: input.valueAsNumber});
      else {
        const crown = [...current().crown];
        crown[index] = input.valueAsNumber;
        edit({crown});
      }
    };
    sliders.push(dna => {
      if (bloom && !dna.bloom || growth && !dna.growth || frond && !dna.frond) return;
      if (growth) {
        [input.min, input.max] = (dna.frond ? terminalLimits : growthLimits)[key];
        if (key === 'branches') name.data = dna.frond ? 'Frondes' : label;
      }
      if (!growth && !frond && !bloom && dna[key] === undefined) return;
      input.value = bloom ? dna.bloom[key] : growth ? dna.growth[key] : frond ? dna.frond[key] : key === 'crown' ? dna.crown[index] : dna[key];
      input.oninput();
    });
  }

  for (const [key, label] of Object.entries({height: 'Hauteur', start: 'Départ', branches: 'Branches',
    lift: 'Élévation', droop: 'Retombée', bend: 'Courbure', twist: 'Rotation'})) {
    slider('growthSliders', label, key);
  }
  for (const [key, label] of Object.entries({radius: 'Rayon', spread: 'Portée', lean: 'Inclinaison', density: 'Densité'}))
    slider('frondSliders', label, key);
  for (const [key, label] of Object.entries({density: 'Densité', size: 'Taille', petals: 'Divisions', cover: 'Feuilles'}))
    slider('bloomSliders', label, key);
  function changeBloom(patch) {
    edit({bloom: {...current().bloom, ...patch}});
  }
  const fields = {peak: 'peak', form: 'form', pose: 'pose', colour: 'colour', fallColour: 'autumn', habit: 'habit'};
  for (const [id, key] of Object.entries(fields)) $(id).onchange = e => {
    const value = e.target.value;
    changeBloom(key === 'peak' ? {peak: value, season: value} : {[key]: value});
  };
  for (const season of seasons) $(season).onclick = () => changeBloom({season});
  $('enableBloom').onclick = () => {
    $('bloomControls').open = true;
    edit({growth: current().growth ?? defaultGrowth(state.species), bloom: defaultBloom});
  };
  $('removeBloom').onclick = () => {
    const {bloom, ...woody} = current();
    apply(treeDNA(state.species, woody), state.origin);
  };
  $('columnSkin').onchange = e => edit({bark: e.target.value});
  $('enableGrowth').onclick = () => edit({growth: defaultGrowth(state.species)});
  ['Base', '¼', 'Milieu', '¾', 'Cime'].forEach((label, i) => slider('widths', label, 'crown', i));
  slider('wood', 'Rameaux', 'secondary');
  slider('wood', 'Tronc', 'girth');
  slider('bladeSize', 'Taille', 'leafScale');
  slider('surface', 'Relief', 'relief');
  for (const [id, label] of [['leafShape', 'leaf'], ['skin', 'bark']]) {
    const select = $(id);
    for (const species of Object.keys(habits)) select.add(new Option($(species).textContent, species));
    select.onchange = () => edit({[label]: select.value});
  }
  $('green').onchange = e => edit({green: e.target.value});
  for (const species of Object.keys(habits)) $(species).onclick = () => apply(undefined, undefined, species);
  for (const species of Object.keys(frondHabits)) $(species).onclick = () => {
    const example = library?.profiles.find(p => p.species === species);
    if (example) select(example);
    else apply(undefined, undefined, species);
  };
  $('fitted').onclick = () => apply(fittedDNA(state.species));
  $('clearDNA').onclick = () => apply();
  $('compare').onclick = () => {
    if (saved) {
      const restore = saved;
      saved = undefined;
      update(restore);
    } else {
      saved = {dna: state.dna, origin: state.origin, species: state.species, schema: state.schema, view: state.view};
      if (state.dna.bloom) {
        const {bloom, ...woody} = state.dna;
        update({schema: 'osage.tree/3', dna: treeDNA(state.species, woody)});
      } else if (state.dna.frond) {
        const {v3, ...origin} = state.origin;
        update({species: 'birch', schema: 'osage.tree/3', dna: v3, origin});
      } else if (state.dna.growth) {
        const {growth, ...legacy} = state.dna;
        update({schema: 'osage.tree/2', dna: treeDNA(state.species, legacy)});
      } else update({schema: 'osage.tree/1', dna: undefined, origin: undefined});
    }
  };

  function select(profile, detail) {
    apply(profile.dna, provenance(profile, library.attribution), profile.species, detail);
  }

  function filter() {
    const query = $('query').value.toLowerCase().trim();
    const matches = library.profiles.filter(p => (!$('flowerOnly').checked || p.dna.bloom) &&
      [caption(p), p.botanicalName, p.id, $(p.species).textContent, $(p.species).title].some(v => v.toLowerCase().includes(query)));
    const options = matches.map(p => new Option(caption(p), p.id));
    const prompt = new Option(matches.length ? matches.length.toLocaleString('fr-FR') +
      (matches.length === 1 ? ' profil' : ' profils') : 'Aucun résultat', '');
    prompt.disabled = true;
    $('entry').replaceChildren(prompt, ...options);
    const id = (state.origin ?? saved?.origin)?.id;
    $('entry').value = matches.some(p => p.id === id) ? id : '';
    $('go').disabled = $('entry').disabled = !matches.length;
  }

  function setLibrary(data) {
    library = readLibrary(data);
    $('catalogue').hidden = false;
    const count = library.profiles.filter(p => p.dna.bloom).length;
    $('flowerFilter').hidden = !count || count === library.profiles.length;
    $('flowerLabel').textContent = 'Arbres à fleurs uniquement (' + count + ')';
    $('flowerOnly').checked = false;
    $('query').value = '';
    $('credits').textContent = [library.attribution.treegen, library.attribution.revision, library.attribution.tallo,
      library.attribution.mit].join('\n\n');
    filter();
  }

  $('flowerOnly').onchange = filter;
  $('query').oninput = filter;
  $('query').onkeydown = event => {
    if (event.key === 'Enter' && !$('go').disabled) {
      $('entry').selectedIndex = 1;
      $('entry').onchange();
    }
  };
  $('entry').onchange = () => select(library.profiles.find(p => p.id === $('entry').value));
  $('go').onclick = () => {
    const el = $('entry');
    el.selectedIndex = el.selectedIndex % (el.length - 1) + 1;
    el.onchange();
  };
  const embedded = JSON.parse($('data').textContent);
  if (embedded) setLibrary(embedded);

  function refresh() {
    const dna = current(), origin = state.origin ?? saved?.origin;
    const g = dna.growth, terminal = !!dna.frond, back = !!saved?.dna.frond;
    const b = dna.bloom, comparing = !!saved?.dna.bloom;
    document.body.classList.toggle('blooming', !!b || comparing);
    $('enableBloom').hidden = terminal || !!b || !!saved;
    $('bloomControls').hidden = !b;
    $('seasonRow').hidden = !b || state.view !== 'tree';
    $('flower').hidden = !b;
    if (b) {
      for (const [id, key] of Object.entries(fields)) $(id).value = b[key];
      const peak = $(b.peak).textContent.toLowerCase();
      $('bloomNote').textContent = (b.peak === b.season ? 'Pleine floraison. ' : 'Fleurs visibles en sélectionnant « ' + peak + ' ». ') +
        '« Feuilles » règle la part du feuillage conservée pendant la floraison. Les divisions correspondent aux pétales ou aux éléments d’une grappe.';
    }
    $('column').hidden = !terminal;
    $('shape').hidden = terminal;
    $('columnSkin').parentElement.hidden = !terminal;
    $('skin').parentElement.hidden = $('leafShape').parentElement.hidden = terminal;
    $('columnSkin').value = dna.bark;
    $('growthLabel').textContent = terminal ? 'Hauteur et port des frondes' : 'Hauteur et port des branches';
    $('enableGrowth').hidden = !!g || !!saved;
    $('growthSliders').hidden = !g;
    $('growthInfo').textContent = g ? g.branches + (terminal ? ' frondes dès ' : ' branches principales dès ') +
      metres.format(g.start * g.height) + ' m. La hauteur vise le sommet de la structure. Le feuillage peut le dépasser.'
      : saved ? 'Comparaison active. Revenez à l’ADN pour modifier la structure.'
      : 'Activez la V3 pour régler le départ et le port des branches.';
    for (const set of sliders) set(dna);
    $('leafShape').value = dna.leaf;
    $('skin').value = dna.bark;
    $('green').value = dna.green;
    $('fitted').hidden = !fittedDNA(state.species);
    $('compare').disabled = terminal ? !origin?.v3 : !state.dna && !saved;
    $('clearDNA').textContent = terminal ? 'Réinitialiser' : 'Effacer';
    $('compare').textContent = comparing ? 'Revoir V5' : b ? 'Voir V4' : back ? 'Revoir V4' : terminal ? 'Voir V3' : saved?.dna.growth ? 'Revoir V3' : saved ? 'Revoir l’ADN' : g ? 'Voir V2' : 'Voir le témoin';
    $('clearDNA').disabled = !state.dna && !saved;
    $('settings').disabled = !!saved;
    $('edition').textContent = comparing ? 'Témoin V4' : b ? 'ADN V5' : back ? 'Témoin V3' : terminal ? 'ADN V4' : saved?.dna.growth ? 'Témoin V2' : saved ? 'Témoin' :
      g ? 'ADN V3' : state.dna ? 'ADN V2' : 'Original';
    $('origin').textContent = origin && (b || comparing) ? origin.botanicalName + ' · ' + forms[origin.id.split('-')[1]] +
      (origin.flowerSource === 'inferred' ? ' · Forme estimée' : '') :
      origin ? caption(origin) + ' · ' + origin.botanicalName +
      (terminal ? ' · Frondes' : ['Palm', 'Fern'].includes(origin.type) ? ' · Port très approximatif' : ' · Adaptation') : '';
    if (library) {
      $('entry').value = origin?.id ?? '';
      if ($('entry').selectedIndex < 0) $('entry').selectedIndex = 0;
    }
  }

  function open(data) {
    if (librarySchemas.includes(data?.schema)) {
      setLibrary(data);
      select(library.profiles.find(p => p.dna.bloom) ?? library.profiles[0]);
    } else {
      const parsed = readRecipe(data);
      saved = undefined;
      update(parsed, true);
    }
  }
  function start() {
    // The full blade budget can exceed four million triangles on the
    // opening profile. Start light, then respect the user's choice.
    if (library?.schema === 'osage.tree-library/4') {
      select(library.profiles.find(p => p.dna.bloom) ?? library.profiles[0], 0);
    } else if (library?.schema === 'osage.tree-library/3') {
      select(library.profiles.find(p => p.dna.frond) ?? library.profiles[0], 0);
    } else if (library?.schema === 'osage.tree-library/2') select(library.profiles[0], 0);
    else update({});
  }
  return {refresh, open, start};
}
