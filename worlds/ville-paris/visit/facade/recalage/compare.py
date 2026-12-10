# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Build the offline review next to the native captures and their evaluation."""
import argparse
import json
from pathlib import Path


PAGE = """<!doctype html>
<html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Osage · Recalage de la façade de Grenelle</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#202624;background:#f6f5ef;font:16px/1.48 system-ui,sans-serif}
main{max-width:1600px;margin:auto;padding:26px clamp(16px,3.3vw,64px) 56px}h1{font-size:clamp(27px,3vw,47px);line-height:1.06;letter-spacing:-.04em;margin:.2em 0}
h2{font-size:22px;margin:1.5em 0 .5em}p{max-width:86ch;margin:.5em 0 1em}header small,figcaption,.note{color:#505954}
fieldset{border:0;padding:0;margin:0}legend{font-size:14px;margin-bottom:4px;font-weight:650}
.controls{display:flex;flex-wrap:wrap;gap:12px 26px;margin:14px 0}.buttons{display:flex;flex-wrap:wrap;gap:4px}
.buttons label{padding:5px 11px;border:1px solid #9ca7a0;border-radius:5px;cursor:pointer;background:#fff}
.buttons label:has(:checked){background:#1c5145;color:#fff;border-color:#1c5145}.buttons label:focus-within{outline:3px solid #ca7536}
.buttons input{position:absolute;opacity:0;width:1px;height:1px}
.views,.sources{display:grid;grid-template-columns:1fr 1fr;gap:12px}figure{margin:0}figcaption{margin:.2em 0;font-weight:600}
.frame{position:relative;width:100%;aspect-ratio:8/5;overflow:hidden;background:#d2d5cb;border-radius:4px}.frame img{position:absolute;width:100%;height:100%;transform-origin:0 0}.mix{opacity:0}.marker{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;transform-origin:0 0}.marker circle,.marker path{fill:none;stroke-width:2;vector-effect:non-scaling-stroke}.marker circle{stroke:#fff;filter:drop-shadow(0 0 1px #151515)}.marker path{stroke:#ff9c22;filter:drop-shadow(0 0 1px #151515)}.tools{display:flex;flex-wrap:wrap;gap:.4em 2em;margin-top:.45em}
input[type=range]{width:170px;vertical-align:middle;accent-color:#215b4f}
table{border-collapse:collapse;background:#fff;max-width:790px;width:100%}td,th{text-align:right;padding:6px 12px;border-bottom:1px solid #d4d8d0;font-variant-numeric:tabular-nums}
th:first-child{text-align:left}a{color:#15554a}.sources{max-width:950px}.sources img{display:block;width:100%;height:auto}.sources figcaption{font-weight:400;font-size:14px}
@media(max-width:650px){.views,.sources{grid-template-columns:1fr}.controls{gap:8px}td,th{padding:5px}}
</style>
<main><header><small>OSAGE / VILLE-PARIS</small><h1>Recaler la façade de Grenelle</h1>
<p id="finding"></p></header>
<div class="controls"><fieldset><legend>Point de vue</legend><div class="buttons">
<label><input type="radio" name="station" value="5" checked>Nouvelle vue témoin</label>
<label><input type="radio" name="station" value="3">Vue du premier essai</label></div></fieldset>
<fieldset><legend>Rendu Osage</legend><div class="buttons">
<label><input type="radio" name="model" value="before">Avant</label><label><input type="radio" name="model" value="pose">Caméra corrigée seule</label>
<label><input type="radio" name="model" value="after" checked>Caméra et façade corrigées</label></div></fieldset>
<fieldset><legend>Cadrage</legend><div class="buttons"><label><input type="radio" name="zoom" value="1">Rue entière</label><label><input type="radio" name="zoom" value="1.45" checked>Façade</label>
<label><input type="radio" name="zoom" value="2.5">Enseigne</label></div></fieldset></div>
<div class="views"><figure><figcaption>Photographie du quai</figcaption><div class="frame"><img id="photo" alt="Photographie panoramique recadrée sur le bâtiment"></div></figure>
<figure><figcaption id="modelCaption"></figcaption><div class="frame"><img id="native" alt="Rendu du bâtiment dans le moteur Osage"><img id="overlay" class="mix" alt=""><svg id="marks" class="marker" viewBox="0 0 1280 800" aria-hidden="true"><circle id="truth" r="11"/><path id="prediction"/></svg></div></figure></div>
<div class="tools"><label>Superposer la photo sur le rendu <input id="blend" type="range" min="0" max="100" value="0"> <output id="percent">0 %</output></label><label><input type="checkbox" id="showmarks"> Centres de l’enseigne (○ photo, + rendu)</label></div>
<h2>Écart avec la photo</h2><table><thead><tr><th>Repère</th><th>Avant</th><th>Caméra seule</th><th>Caméra et façade</th></tr></thead><tbody id="metrics"></tbody></table>
<p class="note">Écarts en pixels sur l’image de 1 280 × 800, avant tout zoom. L’enseigne est mesurée par la distance entre les centres du panneau rouge. Une valeur plus petite indique un meilleur alignement. Pour le bord inférieur, on compare la traverse visible sur la photo à la fin de la texture dans le rendu. Le pointage de ces bords est précis à quelques pixels près. Le contact exact avec le sol reste masqué.</p>
<p class="note">La colonne « Caméra seule » montre ce que devient l’ancien modèle depuis la nouvelle caméra. La colonne suivante garde cette caméra au même endroit et remplace la façade. La position du quartier repose sur la carte IGN et sur des GPS annoncés à 4 m de précision.</p>
<h2>Les photos qui expliquent le test</h2><p>Trois positions sur le quai ont servi au recalage de la façade. La photo de gauche est la troisième de ces positions, à environ 29 m de la première. La nouvelle vue témoin se trouve encore 6,6 m plus loin, au cours du même passage. Seul le décor extérieur au bâtiment y a servi à estimer la caméra.</p>
<div class="sources"><figure><img src="station4-reference.jpg" loading="lazy" alt="Vitrage, panneau rouge et façade en pierre depuis la quatrième station">
<figcaption>Photo ajoutée au recalage. La jonction entre le verre et la pierre est visible jusqu’au trottoir.</figcaption></figure>
<figure><img src="independent-july17.jpg" loading="lazy" alt="Même bâtiment douze jours plus tôt, avec une voiture au premier plan">
<figcaption>Autre passage, le 17 juillet. La lumière et les reflets changent. Cette photo sert uniquement de repère visuel. <a id="july">AlbaireN / Panoramax</a>, <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>, recadrage perspectif.</figcaption></figure></div>
<p class="note">Photos du 29 juillet 2025 et texture dérivée : benoît c mdp / Panoramax, Licence Ouverte 2.0.
<a id="s3">Vue du premier essai</a> · <a id="s4">Photo de recalage</a> · <a id="s5">Nouvelle vue témoin</a>.
Volumes cartographiques : IGN, Licence Ouverte 2.0.</p></main>
<script>
const data = __DATA__;
const el = id => document.getElementById(id);
const picked = name => document.querySelector('input[name="'+name+'"]:checked').value;
const names = {before:'Avant', pose:'Caméra corrigée seule', after:'Caméra et façade corrigées'};
const rows = [['Enseigne','sign_distance_px'],['Ligne de toiture','skyline_mae_px'],['Jonction verre / pierre','junction_mae_px'],['Bord inférieur du vitrage','sill_mae_px']];
const fmt = value => Number.isFinite(value) ? value.toLocaleString('fr-FR',{maximumFractionDigits:0})+' px' : '—';
function refresh(){
  const station=picked('station'), model=picked('model'), scale=Number(picked('zoom'));
  const scores=data.stations[station].candidates;
  el('photo').src=el('overlay').src='s'+station+'-photo.png';
  el('native').src='s'+station+'-'+model+'.png';
  el('modelCaption').textContent='Osage · '+names[model];
  const [x,y]=data.centres[station];
  const focus=scale===1.45 ? [x+45,y-75] : [x,y];
  const offset=(coord,dim)=>Math.min(0,Math.max(100*(1-scale),50-scale*coord/dim*100));
  const delta=scores[model].sign_delta_xy_px;
  el('marks').style.visibility=el('showmarks').checked && Array.isArray(delta) && delta.every(Number.isFinite) ? 'visible':'hidden';
  el('truth').setAttribute('cx',x); el('truth').setAttribute('cy',y);
  if(Array.isArray(delta)){const px=x+delta[0],py=y+delta[1]; el('prediction').setAttribute('d','M'+(px-9)+' '+py+'h18 M'+px+' '+(py-9)+'v18');}
  for(const id of ['photo','native','overlay','marks'])
    el(id).style.transform='translate('+offset(focus[0],1280)+'%,'+offset(focus[1],800)+'%) scale('+scale+')';
  el('metrics').replaceChildren(...rows.map(([label,key])=>{
    const tr=document.createElement('tr'), th=document.createElement('th');
    th.scope='row'; th.textContent=label; tr.append(th);
    for (const candidate of Object.keys(names)) {
      const td=document.createElement('td'); td.textContent=fmt(scores[candidate][key]); tr.append(td);
    }
    return tr;
  }));
}
for (const input of document.querySelectorAll('input[type=radio]')) input.addEventListener('change',refresh);
el('showmarks').addEventListener('change',refresh);
el('blend').addEventListener('input',()=>{el('overlay').style.opacity=el('blend').value/100;el('percent').value=el('blend').value+' %'});
el('finding').textContent=data.finding;
for (const [id,url] of Object.entries(data.links)) el(id).href=url;
refresh();
</script></html>"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--finding", required=True)
    args = parser.parse_args()
    out = args.directory
    stations = json.loads((out / "eval.json").read_text())["stations"]
    for station in ("3", "5"):
        for label in ("photo", "before", "pose", "after"):
            if not (out / f"s{station}-{label}.png").is_file():
                raise FileNotFoundError(f"Missing station {station} image {label}")
    links = {f"s{i['station']}": i["stac"] for i in json.loads((out / "inputs.json").read_text())}
    july = json.loads((out / "independent-july17.json").read_text())
    centres = {number: row["photo"]["sign"]["centroid_px"] for number, row in stations.items()}
    payload = dict(stations=stations, centres=centres,
                   links={key: links[key] for key in ("s3", "s4", "s5")} | {"july": july["item"]},
                   finding=args.finding)
    (out / "comparaison.html").write_text(PAGE.replace("__DATA__", json.dumps(payload).replace("<", "\\u003c")), encoding="utf-8")


if __name__ == "__main__":
    main()
