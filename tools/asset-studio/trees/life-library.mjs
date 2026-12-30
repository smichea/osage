// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {choices,derive} from '../../../crates/osage-procedural/web/arbor.mjs';
import {readLibrary} from './library.mjs';

const round = x=>Math.round(10000*x)/10000;
const colours=['#cd5427','#e18622','#a63c29','#e1a52d','#c17d35','#d26829','#d69536'];

// Identifiers, including form suffixes, define independent artistic
// traits. Changing file order or loading a subset keeps all controls.
export function lifeLibrary(source,pilot) {
  const library=readLibrary(source);
  if (library.schema!=='osage.tree-library/4') throw new RangeError('Expected a flowering library');
  if (pilot?.program!=='ProcThreeTree/rules+grow@2.31.0' ||
      pilot.revisions?.treegen!==library.attribution.revision || !Array.isArray(pilot.sources))
    throw new RangeError('Expected matching ProcThreeTree sources');
  const sources=new Map(pilot.sources.map(row=>[row.id,row]));
  if (sources.size!==pilot.sources.length) throw new RangeError('Duplicate tree source');
  const profiles=library.profiles.map(p=>{
    const row=sources.get(Number(p.id.slice(2,6)));
    if (!row || row.name!==p.name || row.type!==p.type || !Array.isArray(row.traits))
      throw new RangeError('Mismatched traits for '+p.id);
    const has=t=>row.traits.includes(t);
    let seed=0x4c494645;
    for (const c of p.id) seed=derive(seed,c.charCodeAt(0));
    const rand=choices(seed);
    const life={maturity:round(rand(.12,1)),asymmetry:round(rand(.24,.98)),
      bearing:round(rand()),vigour:round(rand(.13,.98))};
    if (has('windswept') || has('irregular')) life.asymmetry=round(.6+.4*life.asymmetry);
    if (has('dense')) life.vigour=round(.45+.55*life.vigour);
    if (!p.dna.bloom) {
      life.season='spring';
      const tag=['evergreen','semi-evergreen','deciduous'].find(has);
      life.habit=tag==='semi-evergreen' ? 'semi' : tag ?? (p.dna.frond || p.type==='Conifer' ? 'evergreen' : 'semi');
      life.autumn=has('red') ? '#c24a23' : has('yellow') ? '#e8b431' : colours[derive(71,row.id)%colours.length];
      return {...p,cycleSource:tag ? 'described' : 'inferred',dna:{...p.dna,life}};
    }
    return {...p,dna:{...p.dna,life}};
  });
  return readLibrary({...library,schema:'osage.tree-library/5',profiles});
}

if (process.argv[1] && import.meta.url===import.meta.resolve(pathToFileURL(process.argv[1]).href))
  console.log(JSON.stringify(lifeLibrary(JSON.parse(await readFile(process.argv[2])),
    JSON.parse(await readFile(process.argv[3])))));
