// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {observeFile,observeRaw} from '../../crates/osage-procedural/web/observation.mjs';
import {project,silhouette,calibrate,identify} from '../../crates/osage-procedural/web/fit.mjs';
import {overlap} from '../../crates/osage-procedural/web/inverse.mjs';
import {oak} from '../../assets/procedural/oak/web/program.mjs';
import {coil} from '../../assets/procedural/coil/web/program.mjs';

const $=id=>document.getElementById(id);
const programs=[oak(JSON.parse($('catalogue').textContent)),coil];
const radians=Math.PI/180;
const format=number=>number.toLocaleString('fr-FR',{maximumFractionDigits:2});
const percent=n=>n===null?'—':format(n*100)+' %';
const initial=p=>Object.fromEntries(p.parameters.map(({key,values})=>[key,values[1]]));
let program, dna, seed, event, stage=0, selected=0, yaw=0, choice=0, work;
let refs=[], savedRefs=[], rows=[], demo=false;
const canvas=$('scene'),ctx=canvas.getContext('2d');
const message=(text,error=false)=>{
  $('msg').textContent=text;
  $('msg').classList.toggle('err',error);
};

function paintMask(target,mask,other) {
  const c=target.getContext('2d');
  const image=c.createImageData(96,96);
  for(let i=0;i<mask.length;i++) {
    const color=mask[i]===2?[210,210,210]:mask[i]?
      (other&&!other[i]?[190,94,32]:[23,74,55]):other?.[i]?[68,134,176]:[247,248,241];
    image.data.set([...color,255],i*4);
  }
  c.putImageData(image,0,0);
}

function draw() {
  const geo=program.segments(dna,seed,event);
  const w=canvas.width,h=canvas.height,side=Math.min(w,h)-45;
  ctx.clearRect(0,0,w,h);
  const lines=project(geo,yaw*radians,side);
  lines.sort(([a,b],[c,d])=>a[2]+b[2]-c[2]-d[2]);
  ctx.save();
  ctx.translate((w-side)/2,(h-side)/2);
  const extent=Math.max(1,...lines.map(([p])=>Math.abs(p[2])));
  ctx.lineCap='round';
  for(const [a,b] of lines) {
    const delta=Math.atan2(b[1]-a[1],b[0]-a[0]);
    const nx=Math.sin(delta),ny=-Math.cos(delta);
    const depth=52-22*(a[2]/extent+1)/2;
    const r=Math.max(a[3],1),s=Math.max(b[3],1);
    const gradient=ctx.createLinearGradient(a[0]-nx*r,a[1]-ny*r,a[0]+nx*r,a[1]+ny*r);
    gradient.addColorStop(0,'hsl(160 29% '+(depth-14)+'%)');
    gradient.addColorStop(.63,'hsl(150 20% '+(depth+5)+'%)');
    gradient.addColorStop(1,'hsl(150 17% '+(depth-4)+'%)');
    ctx.fillStyle=gradient;
    ctx.beginPath();
    ctx.moveTo(a[0]+nx*r,a[1]+ny*r);
    ctx.lineTo(b[0]+nx*s,b[1]+ny*s);
    ctx.arc(b[0],b[1],s,delta-Math.PI/2,delta+Math.PI/2);
    ctx.lineTo(a[0]-nx*r,a[1]-ny*r);
    ctx.arc(a[0],a[1],r,delta+Math.PI/2,delta+3*Math.PI/2);
    ctx.fill();
  }
  ctx.restore();
  $('degrees').value=yaw+'°';
  $('yaw').value=yaw;
  $('caption').textContent=program.title;
  $('kind').textContent=program.description;
  const tied=!stage&&rows[choice]?.best[selected].seeds.length;
  $('seed').textContent='Graine '+seed+(tied>1?' · '+tied+' ex æquo':'');
}

function refresh() {
  draw();
  const observation=refs[selected];
  $('sourceKind').textContent=observation?({obj:'OBJ · 2 vues',image:'Photo · 1 vue',demo:'Exemple · 1 vue'})[observation.kind]:'Sans référence';
  $('score').textContent='—';
  $('diff').hidden=!observation;
  if(observation){
    const geometry=program.segments(dna,seed,event);
    const scores=observation.views.map(({mask,yaw},i)=>{
      const candidate=silhouette(geometry,yaw);
      if(!i) paintMask($('diff'),mask,candidate);
      return overlap(mask,candidate);
    });
    $('score').textContent=percent(scores.reduce((a,b)=>a+b,0)/scores.length);
    $('scoreLabel').textContent=scores.length===1?'Référence active':'Moyenne des 2 vues';
  }
  $('chooseSeed').value=seed;
  $('event').value=program.events.indexOf(event);
  $('fit').disabled=!refs.length;
}

function options(element,entries) {
  element.replaceChildren(...entries.map(([value,name])=>new Option(name,String(value))));
}

function invalidate(){
  rows=[]; choice=0; $('picks').hidden=true;
  message('Réglages manuels. Relancez la comparaison pour classer les hypothèses.');
}

function parameterPanel() {
  $('family').value=program.id;
  $('params').replaceChildren(...program.parameters.map(({label,key,values})=>{
    const row=document.createElement('label');
    const line=document.createElement('div');
    line.className='spread';
    const out=document.createElement('output');
    out.value=format(dna[key]);
    line.append(label,out);
    const input=document.createElement('input');
    input.type='range';input.min=0;input.max=values.length-1;input.step=1;
    input.value=values.indexOf(dna[key]);
    input.oninput=()=>{
      dna={...dna,[key]:values[+input.value]};
      out.value=format(dna[key]);
      invalidate();refresh();
    };
    row.append(line,input);
    return row;
  }));
  options($('chooseSeed'),program.seeds.map(v=>[v,v]));
  options($('event'),program.events.map(({label},i)=>[i,label]));
  $('lock').textContent='ADN figé · '+program.title+' v'+program.revision+' · '+
    program.parameters.map(p=>p.label+' '+format(dna[p.key])).join(' / ');
}

function evidence() {
  const item=refs[selected];
  $('count').textContent=String(refs.length);
  $('refs').replaceChildren(...refs.map((r,i)=>{
    const card=document.createElement('button');
    card.className='thumb'+(i===selected?' on':'');
    const tile=document.createElement('canvas');
    tile.width=tile.height=96;
    paintMask(tile,r.views[0].mask);
    const label=document.createElement('span');
    label.textContent=r.name;
    card.append(tile,label);
    card.onclick=()=>{
      selected=i;
      if(rows.length&&!stage)seed=rows[choice].best[i].seed;
      evidence();refresh();
    };
    return card;
  }));
  $('clear').disabled=$('remove').disabled=!item;
  $('sourceOptions').hidden=!item?.raw;
  $('thresholdBox').hidden=item?.kind!=='image';
  $('threshold').value=item?.threshold??48;
  $('bearing').value=item?.bearing??0;
  updateSliders();
  $('files').multiple=!stage;
  $('import').textContent=stage?'＋ Choisir un individu':'＋ Ajouter des spécimens';
}

function showStage() {
  $('species').classList.toggle('active',!stage);
  $('individual').classList.toggle('active',!!stage);
  $('individual').disabled=!stage;
  $('title').textContent=stage?'Reconstruire un individu':'Construire l’ADN d’une espèce';
  $('subtitle').textContent=stage?'Gardez les règles fixes et comparez les graines et les altérations possibles.':'Cherchez les règles communes à plusieurs spécimens.';
  $('settings').hidden=$('freeze').hidden=!!stage;
  $('lock').hidden=$('instanceControls').hidden=!stage;
  $('fit').textContent=stage?'Chercher les hypothèses':'Ajuster l’ADN';
  $('scores').replaceChildren();
  $('picks').hidden=true;rows=[];choice=selected=yaw=0;
  parameterPanel();evidence();refresh();
}

function specimen(p,params,value,action,name) {
  return {name,kind:'demo',views:[{yaw:0, mask:silhouette(p.segments(params,value,action),0)}]};
}
function example(p) {
  stage=0;program=p;dna=initial(p);seed=3;event=p.events[0];demo=true;
  savedRefs=[];
  refs=[3,7].map((s,i)=>specimen(p,dna,s,event,'Spécimen '+(i+1)));
  showStage();message('Exemple synthétique. Ajustez les paramètres ou importez vos propres observations.');
}

function freeze(loaded,instance) {
  stage=1;
  savedRefs=loaded?[]:refs;
  refs=[];
  event=instance?.event??program.events[0];seed=instance?.seed??program.seeds[0];
  if(demo&&!loaded){
    refs=[specimen(program,initial(program),program.seeds.at(-1),program.events[1],'Individu inédit')];
  }
  showStage();
  if(instance){
    message('Hypothèse restaurée. Réimportez la référence pour vérifier le score.');
    return;
  }
  message(refs.length?'Cet individu de test était absent des références. Cherchez une graine et une altération plausibles.':'Importez une observation de l’individu à reconstruire.');
}

function selectRow(index) {
  choice=index;
  const r=rows[index];
  if(stage){({seed,event}=r.candidate);}
  else {({program,dna}=r);seed=r.best[selected].seed;event=program.events[0];}
  parameterPanel();refresh();
  $('picks').hidden=false;
  $('heading').textContent=stage?'Hypothèses':'Ajustements';
  const n=rows.filter(r=>r.score===rows[0].score).length;
  $('ties').textContent=n>1?n+' ex æquo':'';
  $('scores').replaceChildren(...rows.slice(0,Math.max(5,n)).map((row,i)=>{
    const btn=document.createElement('button');
    const value=document.createElement('b');
    value.textContent=percent(row.score);
    btn.append(value, stage?'Graine '+row.candidate.seed+' · '+row.candidate.event.label:
      row.program.title+' · '+Object.values(row.dna).map(format).join(' / '));
    btn.classList.toggle('on',i===index);
    btn.onclick=()=>selectRow(i);
    return btn;
  }));
  message(stage?'Le score compare les formes visibles. La cause et la date d’un changement restent inconnues.':
    'Score moyen sur '+refs.length+' spécimen(s). Chaque spécimen a sa propre graine pour le même ADN.');
}

function busy(state){
  [document.querySelector('header'),$('settings'),$('instanceControls'),$('freeze'),$('picks'),$('refs').closest('aside'),$('species')].forEach(el=>el.inert=state);
  $('fit').textContent=state?'Annuler':stage?'Chercher les hypothèses':'Ajuster l’ADN';
  $('progress').hidden=!state;
}

$('fit').onclick=async()=>{
  if(work){work.abort();return;}
  work=new AbortController();
  busy(true);$('progress').value=0;
  message('Comparaison des projections en cours…');
  const options={signal:work.signal,onProgress:f=>$('progress').value=f};
  try {
    rows=stage?await identify(program,dna,refs[0],options):await calibrate($('both').checked?programs:[program],refs,options);
    selectRow(0);
  } catch(e) {message(e.name==='AbortError'?'Comparaison annulée.':'Comparaison impossible. Vérifiez la silhouette.',true);}
  finally {work=null;busy(false);}
};

function updateSliders() {
  $('thresholdOut').value=$('threshold').value;
  $('bearingOut').value=$('bearing').value+'°';
}
$('threshold').oninput=$('bearing').oninput=updateSliders;
$('apply').onclick=()=>{
  const threshold=+$('threshold').value,bearing=+$('bearing').value;
  try {
    refs[selected]={...observeRaw(refs[selected].raw,{threshold,yaw:bearing*radians}),preview:null,threshold,bearing};
    invalidate();evidence();refresh();
  } catch { message('Masque vide ou projection impossible. Ajustez le seuil ou l’orientation.',true); }
};
$('import').onclick=()=>$('files').click();
$('files').onchange=async()=>{
  const input=$('files');
  if(!input.files.length)return;
  const files=Array.from(input.files);
  input.value='';
  if(stage&&files.length!==1){message('Choisissez un seul individu.',true);return;}
  if(!stage&&files.length+(demo?0:refs.length)>6){message('Limite de six spécimens par ajustement.',true);return;}
  const previous=stage||demo?[]:refs;
  const lock=Array.from(document.querySelectorAll('header,main'));
  lock.forEach(el=>el.inert=true);
  try{
    message('Lecture locale des références…');
    const next=[];
    for(const file of files) {
      const result=await observeFile(file);
      result.preview=null;
      next.push(result);
    }
    refs=previous.concat(next);
    demo=false;selected=previous.length;
    invalidate();evidence();refresh();
    message('Vérifiez les silhouettes avant l’ajustement. Une référence correspond à un seul spécimen.');
  } catch(e) {message('Import impossible. Vérifiez le format, la taille et la séparation du sujet sur le fond.',true);}
  finally {lock.forEach(el=>el.inert=false);}
};
$('clear').onclick=()=>{refs=[];demo=false;selected=0;invalidate();evidence();refresh();};
$('remove').onclick=()=>{refs.splice(selected,1);selected=0;invalidate();evidence();refresh();};
$('tree').onclick=()=>example(programs[0]);
$('spiral').onclick=()=>example(programs[1]);
$('species').onclick=()=>{
  if(stage){stage=0;refs=savedRefs;showStage();message('Réglages de l’espèce déverrouillés.');}
};
$('freeze').onclick=()=>freeze(false);
options($('family'),programs.map(p=>[p.id,p.title]));
$('family').onchange=()=>{
  program=programs.find(p=>p.id===$('family').value);
  seed=program.seeds[0];dna=initial(program);event=program.events[0];
  invalidate();parameterPanel();refresh();
};
$('both').onchange=invalidate;
$('chooseSeed').onchange=$('event').onchange=()=>{
  seed=+$('chooseSeed').value;event=program.events[+$('event').value];invalidate();refresh();
};
$('yaw').oninput=()=>{yaw=+$('yaw').value;draw();};
$('home').onclick=()=>{yaw=0;draw();};
let drag;
canvas.onpointerdown=e=>{drag={x:e.clientX,yaw};canvas.setPointerCapture(e.pointerId);};
canvas.onpointermove=e=>{if(drag){yaw=Math.round((drag.yaw+((e.clientX-drag.x)/canvas.clientWidth)*360+540)%360-180);draw();}};
canvas.onlostpointercapture=()=>drag=null;

$('save').onclick=()=>{
  const doc={schema:'osage.asset-study/1',program:program.id,revision:program.revision,dna,
    calibration:stage?[]:rows[choice]?.best??[],
    instances:stage?[{seed,event,source:'selected-hypothesis',score:rows[choice]?.score??null,
      alternatives:rows.filter(r=>r.score===rows[0].score).map(r=>({seed:r.candidate.seed,event:r.candidate.event}))}]:[],
    evidence:{specimens:refs.length,projection:'normalized-orthographic',scale:'unknown',
      cause:'unknown',date:'unknown',source:refs[0]?.kind??'none'}};
  const url=URL.createObjectURL(new Blob([JSON.stringify(doc,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='osage-'+program.id+(stage?'-individu':'-adn')+'.json';
  a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
};
$('openDNA').onclick=()=>$('readDNA').click();
$('readDNA').onchange=async()=>{
  const input=$('readDNA'),file=input.files[0];input.value='';
  if(!file)return;
  try{
    if(file.size>200000)throw Error();
    const d=JSON.parse(await file.text());
    const p=programs.find(p=>p.id===d.program&&p.revision===d.revision);
    if(!p||d.schema!=='osage.asset-study/1'||!p.parameters.every(({key,values})=>values.includes(d.dna?.[key])))throw Error();
    if(!Array.isArray(d.instances)||d.instances.length>1)throw Error();
    let restored;
    if(d.instances.length){
      const saved=d.instances[0];
      const action=p.events.find(e=>Object.entries(e).every(([k,v])=>
        JSON.stringify(v)===JSON.stringify(saved?.event?.[k])));
      if(!action||!p.seeds.includes(saved.seed))throw Error();
      restored={seed:saved.seed,event:action};
    }
    program=p;dna=Object.fromEntries(p.parameters.map(({key})=>[key,d.dna[key]]));
    demo=false;freeze(true,restored);
  } catch{message('ADN incompatible ou version du programme inconnue.',true);}
};

const resize=new ResizeObserver(()=>{
  const rect=canvas.getBoundingClientRect();
  const factor=Math.min(devicePixelRatio,2);
  const width=Math.round(factor*rect.width),height=Math.round(factor*rect.height);
  if(width&&height&&(width!==canvas.width||height!==canvas.height)){canvas.width=width;canvas.height=height;draw();}
});
resize.observe(canvas);
example(programs[0]);
