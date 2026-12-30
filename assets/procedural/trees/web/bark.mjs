// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {barkTile} from '../../../../crates/osage-procedural/web/bark.mjs';

const unit = x => Math.max(0, Math.min(1, x));
const mix = (a,b,t) => a + t*(b-a);

// Keep the pale outer layer, raised lips and torn underlayer separate.
// The lenticels run around the trunk. Their lengths and widths are metres.
function birch({noise, cells, strokes, size}) {
  const {core,rim} = strokes([
    {count:410, length:[.008,.045], width:[.0008,.0028], strength:.76},
    {count:165, length:[.035,.13], width:[.002,.007]},
    {count:19, length:[.095,.24], width:[.004,.013], slant:.085, bow:.75},
  ]);
  const cloud = noise(4,8), patina = noise(16,16), crease = noise(16,128);
  const grain = noise(32,256), fibre = noise(64,512), pores = noise(256);
  const flake = noise(64,64), striation = noise(128,32), split = cells(21,8);
  const fine = size/1024;
  return (u,v,i,p) => {
    const base = cloud(u,v), wash = patina(u,v), chip = flake(u,v);
    const w = v + .005*wash + .0013*chip;
    const streak = crease(u,w), thread = grain(u,w) + fine*fibre(u,w);
    const fleck = pores(u,v), line = striation(u,v);
    const gap = split(u+.012*wash+.003*chip+.001*fleck, v+.019*base);
    const tear = unit(3.2*(-base + .7*wash + .48*chip + .2*fleck - .87));
    const crack = unit(1.3 - 10*gap + .27*line);
    const broken = tear*unit(.16 + .87*crack + .27*line + .23*chip + .23*fleck);
    const scar = unit(core[i]*(1.31 + .28*chip + .22*fleck));
    const edge = unit(rim[i]-core[i]);
    const dark = unit(scar + .89*broken);
    const shade = 11*base + 10*wash + 6*streak + 6*thread + 5*chip + 4*fleck;
    const white = 224 + shade - 36*tear - 48*edge;
    const brown = 46 + 18*thread + 23*line + 15*chip;
    p[0] = mix(white+6, brown+9, dark);
    p[1] = mix(white+1-12*edge-5*tear, brown, dark);
    p[2] = mix(white-11-26*edge-14*tear+4*wash, brown-6, dark);
    p[3] = 1.4*base + .63*wash + .21*streak + .12*thread + .14*chip
      + .08*fleck + .46*edge - 1.48*scar - 2*broken - .34*tear;
    p[4] = .66 + .07*wash + .04*thread + .14*dark + .1*tear;
  };
}

// Smooth grey skin with broad cool patches and sparse healed seams.
function beech({noise, strokes, size}) {
  const {core,rim} = strokes([
    {count:180, length:[.007,.035], width:[.001,.0035], strength:.62},
    {count:16, length:[.028,.105], width:[.002,.009], slant:.21, bow:1.55},
  ]);
  const wave = noise(8,2), haze = noise(8,8), bloom = noise(32,32);
  const grain = noise(128,32), sand = noise(256), speck = noise(512);
  const fine = size/1024;
  return (u,v,i,p) => {
    const m = haze(u,v), w = wave(u+.026*m,v), cloud = bloom(u,v);
    const dust = sand(u,v) + fine*speck(u,v), line = grain(u+.011*m,v);
    const crust = unit((m + .48*cloud + .42*dust - .55)*4);
    const seam = core[i], lip = rim[i]-seam;
    const grey = 143 + 17*w + 16*m + 11*cloud + 7*dust + 5*line
      + 15*crust - 68*seam + 13*lip;
    p[0] = grey + 3 - 5*crust;
    p[1] = grey + 1 + 4*crust;
    p[2] = grey - 4 - 10*crust - 6*w;
    p[3] = 2.4*w + .65*m + .3*cloud + .12*line + .15*dust
      + .33*crust - .88*seam + .49*lip;
    p[4] = .68 + .05*line + .05*dust + .1*crust + .15*seam;
  };
}

// Anisotropic plates interrupted by a second, finer network. A torn
// edge changes the underlayer colour, local height and finish together.
function furrows({noise,cells,size}, {grid,wood,heart,depth,warp,wear}) {
  const [nx,ny] = grid;
  const primary = cells(nx,ny), secondary = cells(nx*2,ny*3);
  const bend = noise(4,4), drift = noise(8,16), gash = noise(32,32);
  const patch = noise(16,8), grain = noise(128,32), split = noise(256,64);
  const chip = noise(128), pores = noise(256,256), fleck = noise(512);
  const channel = noise(32,ny>8 ? 8 : 4), tear = noise(64,16);
  const fine = size/1024;
  return (u,v,i,p) => {
    const flow = bend(u,v), twist = drift(u,v), rough = gash(u,v);
    const grainy = chip(u,v), dust = pores(u,v) + fine*fleck(u,v);
    const x = u + warp*(.029*flow + .009*twist + .004*rough + .002*grainy + .0008*dust);
    const y = v + .028*twist + .014*rough + .004*grainy;
    const patina = patch(x,y), fibre = grain(x,v), cut = split(x,v);
    const main = primary(x,y), small = secondary(x+.004*twist,y);
    const fissure = channel(x,v), rip = tear(x,v);
    const exposed = unit(.56 + .75*fissure + .48*rip + .27*fibre);
    const ridge = unit(1.2 - 4.6*Math.abs(fissure+.15*rip) + .21*cut);
    const furrow = Math.max(.83*ridge,
      exposed*unit(1.18 - 4.65*main + .17*patina + .19*fibre + .13*dust));
    const notch = unit(1.02 - 6.7*small + .22*fibre - .24*grainy);
    const scale = notch*unit(.66 + .55*patina + .36*rough + .22*dust);
    const crack = exposed*unit(1.65 - 14*main + .23*cut);
    const wearMask = unit(1.8*(grainy + .66*patina + .48*dust - .5));
    const shade = 14*patina + 11*flow + 10*rough + 10*grainy + 15*fibre
      + 12*cut + 10*dust + wear*wearMask - 14*crack + 13*rip;
    const mixIn = unit(.84*furrow + .62*scale + .2*crack);
    const tint = shade*(1-.46*mixIn);
    p[0] = mix(wood[0],heart[0],mixIn) + tint;
    p[1] = mix(wood[1],heart[1],mixIn) + tint + 3*patina;
    p[2] = mix(wood[2],heart[2],mixIn) + tint - 7*rough;
    p[3] = depth*(.45*patina + .14*rough + .11*fibre + .07*cut + .06*grainy
      + .047*dust + .09*wearMask - .75*furrow - .27*scale - .18*crack + .18*rip);
    p[4] = .79 + .05*fibre + .065*dust + .1*mixIn + .045*wearMask;
  };
}

// Horizontal leaf scars on a palm stem, or the densely packed
// vertical fibres and petiole bases of a tree fern.
function column({noise, cells}, fibrous) {
  const age = noise(4, 8), grain = noise(128, 16), fine = noise(256, 64);
  const patches = cells(10, 6), shear = noise(8, 4);
  return (u, v, i, p) => {
    const field = age(u, v), k = u + .009 * shear(u, v);
    const fibre = grain(k, v) + .43 * fine(k, v);
    const turn = 7 * v + .12 * field + .02 * fibre;
    const seam = Math.exp(-45 * (turn - Math.round(turn)) ** 2);
    const base = unit(1 - 8 * patches(k, v + .04 * field));
    const mark = fibrous ? base : seam;
    const shade = 23 * field + (fibrous ? 37 : 17) * fibre - 57 * mark;
    p[0] = (fibrous ? 111 : 155) + shade;
    p[1] = (fibrous ? 83 : 134) + shade;
    p[2] = (fibrous ? 60 : 110) + shade * .85;
    p[3] = 1.1 * field + (fibrous ? 2.7 : .68) * fibre - 4.3 * mark;
    p[4] = .73 + .11 * mark + .08 * fibre;
  };
}

const recipes = {
  ringed: fields => column(fields, false),
  fibrous: fields => column(fields, true),
  birch,
  beech,
  oak: fields => furrows(fields, {
    grid:[20,6], wood:[133,115,93], heart:[55,40,31], depth:7.7, warp:.94, wear:24,
  }),
  fir: fields => furrows(fields, {
    grid:[25,14], wood:[139,101,80], heart:[67,43,38], depth:4.7, warp:.61, wear:34,
  }),
  willow: fields => furrows(fields, {
    grid:[16,3], wood:[123,111,82], heart:[47,35,25], depth:9, warp:1.37, wear:15,
  }),
};

/** Repeating background only. An individual's injuries belong to the
 * world at their actual trunk coordinates, outside this square metre. */
export function bark(species, seed, size=512) {
  if (typeof species !== 'string' || !Object.hasOwn(recipes,species))
    throw new RangeError('Unknown bark recipe');
  return barkTile(seed,size,recipes[species]);
}
