// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {dnaLimits, habits, treeDNA} from '../../../assets/procedural/trees/web/habit.mjs';
import {provenance, readLibrary} from './library.mjs';
import {fittedDNA} from './presets.mjs';
import {readRecipe} from './recipe.mjs';

const $ = id => document.getElementById(id);
const forms = {base: 'Source', narrow: 'Resserré', broad: 'Étalé', q1: 'Tallo Q1', q3: 'Tallo Q3'};
const caption = p => p.name + ' · ' + forms[p.id.split('-')[1]];
const percent = new Intl.NumberFormat('fr-FR', {style: 'percent', maximumFractionDigits: 1});

export function editor(state, update) {
  let library, saved;
  const sliders = [];
  const current = () => state.dna ?? treeDNA(state.species);

  function apply(dna, origin, species = state.species) {
    saved = undefined;
    update({species, dna, origin, schema: dna ? 'osage.tree/2' : 'osage.tree/1'});
  }

  function edit(patch) {
    apply(treeDNA(state.species, {...current(), ...patch}), state.origin);
  }

  function slider(container, label, key, index) {
    const row = document.createElement('label'), output = document.createElement('output');
    const input = document.createElement('input');
    const [min, max] = dnaLimits[key];
    Object.assign(input, {type: 'range', min, max, step: 'any', id: key + (index ?? '')});
    row.append(label, input, output);
    $(container).append(row);
    input.oninput = () => {
      output.value = percent.format(input.valueAsNumber);
      input.setAttribute('aria-valuetext', output.value);
    };
    // Update the readout during a drag. Generate geometry on release.
    input.onchange = () => {
      if (key !== 'crown') edit({[key]: input.valueAsNumber});
      else {
        const crown = [...current().crown];
        crown[index] = input.valueAsNumber;
        edit({crown});
      }
    };
    sliders.push(dna => {
      input.value = key === 'crown' ? dna.crown[index] : dna[key];
      input.oninput();
    });
  }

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
  $('fitted').onclick = () => apply(fittedDNA(state.species));
  $('clearDNA').onclick = () => apply();
  $('compare').onclick = () => {
    if (saved) apply(saved.dna, saved.origin);
    else {
      saved = {dna: state.dna, origin: state.origin};
      update({schema: 'osage.tree/1', dna: undefined, origin: undefined});
    }
  };

  function select(profile) {
    apply(profile.dna, provenance(profile, library.attribution), profile.species);
  }

  function filter() {
    const query = $('query').value.toLowerCase().trim();
    const matches = library.profiles.filter(p =>
      [caption(p), p.botanicalName, p.id, $(p.species).textContent].some(v => v.toLowerCase().includes(query)));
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
    $('query').value = '';
    $('credits').textContent = [library.attribution.treegen, library.attribution.revision, library.attribution.tallo,
      library.attribution.mit].join('\n\n');
    filter();
  }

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
    for (const set of sliders) set(dna);
    $('leafShape').value = dna.leaf;
    $('skin').value = dna.bark;
    $('green').value = dna.green;
    $('fitted').hidden = !fittedDNA(state.species);
    $('compare').disabled = !state.dna && !saved;
    $('compare').textContent = saved ? 'Revoir l’ADN' : 'Voir le témoin';
    $('clearDNA').disabled = !state.dna && !saved;
    $('settings').disabled = !!saved;
    $('edition').textContent = saved ? 'Témoin' : state.dna ? 'ADN actif' : 'Original';
    $('origin').textContent = origin ? caption(origin) + ' · ' + origin.botanicalName +
      (['Palm', 'Fern'].includes(origin.type) ? ' · Port très approximatif' : ' · Adaptation') : '';
    if (library) {
      $('entry').value = origin?.id ?? '';
      if ($('entry').selectedIndex < 0) $('entry').selectedIndex = 0;
    }
  }

  function open(data) {
    if (data?.schema === 'arboretum-pilot/1' || data?.schema === 'osage.tree-library/1') {
      setLibrary(data);
      select(library.profiles[0]);
    } else {
      const parsed = readRecipe(data);
      saved = undefined;
      update(parsed, true);
    }
  }
  return {refresh, open};
}
