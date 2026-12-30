// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {readLibrary} from './library.mjs';

const round = x => Math.round(x * 1000) / 1000;

function adapt({shape, tips, traits, density, head, calendar}) {
  const has = name => traits.includes(name);
  const habit = has('evergreen') ? 'evergreen' : has('semi-evergreen') ? 'semi'
    : has('deciduous') || calendar?.habit === 'woody-deciduous' ? 'deciduous' : 'semi';
  const day = calendar?.day;
  const peak = day ? day < 60 || day >= 335 ? 'winter' : day < 152 ? 'spring' : day < 244 ? 'summer' : 'autumn'
    : has('autumn') ? 'autumn' : has('summer') ? 'summer' : has('spring') ? 'spring'
    : habit === 'evergreen' ? 'summer' : 'spring';
  const inferred = ['brush', 'silk', 'lance'].includes(shape) ? 'brush' : shape === 'raceme' ? 'raceme'
    : ['firebush', 'rhododendron'].includes(shape) ? 'bell' : 'open';
  const kinds = {open: shape === 'magnolia' ? 'cup' : 'open', bell: 'bell', puff: 'brush',
    pea: 'raceme', floret: 'raceme', sabre: 'sabre', veil: 'cup'};
  const form = head ? kinds[head.kind] : inferred;
  const pose = ['up', 'sun'].includes(head?.pose) ? 'up'
    : ['down', 'droop', 'plumb', 'hang'].includes(head?.pose) ? 'down'
    : !head && form === 'raceme' ? 'down' : 'out';
  // Three pilot presets carry a green shoot-tip colour even in flower.
  const colour = head?.colour ?? (tips === '#9eb85e' ? has('red') ? '#f23929' : '#f392b5' : tips);
  const autumn = calendar?.fall ?? (has('red') ? '#c54820' : has('yellow') ? '#ecb72d' : '#df8125');
  return {
    form, pose, colour, autumn, habit, peak, season: peak,
    petals: Math.min(12, Math.max(3, head?.petals ?? (form === 'brush' ? 10 : form === 'raceme' ? 8 : 5))),
    density: round(Math.min(.96, .29 + .31 * Math.sqrt(head?.per ?? 1) + .09 * density)),
    size: round(Math.sqrt(head?.size ?? 1.18)),
    cover: round(1 - (head?.bare ?? (habit === 'evergreen' ? .12 : .44))),
  };
}

// Join the original numeric id AND name. Never refit a terminal crown
// or reconstruct a calibrated library from the pilot during this step.
export function floweringLibrary(input, descriptions) {
  const library = readLibrary(input);
  if (library.schema !== 'osage.tree-library/3' || library.attribution.revision !== descriptions.revision)
    throw new RangeError('Expected a V4 catalogue and matching flower sources');
  const sources = new Map(descriptions.rows.map(row => [row.id, row]));
  if (sources.size !== descriptions.rows.length) throw new RangeError('Ambiguous flower source');
  const profiles = library.profiles.map(p => {
    if (p.type !== 'Flowering') return p;
    const source = sources.get(Number(p.id.slice(2, 6)));
    if (!source || source.name !== p.name) throw new RangeError('No matching flower description for ' + p.id);
    return {...p, flowerSource: source.head ? 'described' : 'inferred', dna: {...p.dna, bloom: adapt(source)}};
  });
  return readLibrary({...library, schema: 'osage.tree-library/4', profiles});
}

// Node resolves the module URL through symlinks, while argv can still
// contain the caller's link. Compare URLs after the same resolution.
if (process.argv[1] && import.meta.url === import.meta.resolve(pathToFileURL(process.argv[1]).href)) {
  const load = async path => JSON.parse(await readFile(path, 'utf8'));
  const library = floweringLibrary(await load(process.argv[2]), await load(process.argv[3]));
  const flowering = library.profiles.filter(p => p.dna.bloom);
  console.error(flowering.length, 'flowering profiles in', library.profiles.length, 'trees');
  console.log(JSON.stringify(library));
}
