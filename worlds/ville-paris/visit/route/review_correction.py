# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Generate an offline comparison of the checked surfaces and native roof captures."""
import argparse
import hashlib
import html
import json
import math
from pathlib import Path


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def roof_projection(replay):
    eye, target = (replay["routes"][0]["camera"][0][k] for k in ("eye", "aim"))
    width, height = replay["viewport"]
    focal = height / (2 * math.tan(math.radians(replay["vertical_fov_deg"] / 2)))

    def dot(a, b):
        return sum(x*y for x, y in zip(a, b, strict=True))

    def unit(v):
        length = math.sqrt(dot(v, v))
        return [x / length for x in v]

    f = unit([a - b for a, b in zip(target, eye, strict=True)])
    r = unit([-f[2], 0, f[0]])
    up = [-r[2]*f[1], r[2]*f[0] - r[0]*f[2], r[0]*f[1]]

    def project(xyz):
        ray = [a-b for a, b in zip(xyz, eye, strict=True)]
        k = focal / dot(ray, f)
        return [round(50 + 100*k*dot(ray, r)/width, 2), round(50 - 100*k*dot(ray, up)/height, 2)]

    return project


def length(metres):
    if abs(metres) >= 1:
        return f"{metres:.2f}".replace(".", ",") + " m"
    return f"{metres*100:.1f}".replace(".", ",") + " cm"


def page(out, finding, url):
    report = load(out / "surface-check.json")
    replay = load(out / "roof-view.json")
    project = roof_projection(replay)
    ortho = load(out / "roof-ortho.json")
    if hashlib.sha256((out / "roof-ortho.jpg").read_bytes()).hexdigest() != ortho["sha256"]:
        raise ValueError("Orthophoto digest mismatch")
    west, north, east, south = ortho["local_extent_west_north_east_south_m"]
    stages = ("original", "before", "after")
    for stage in stages:
        image = out / f"roof-{stage}.jpg"
        check = load(out / f"roof-view-{stage}.json")
        if (check["scene_sha256"] != report["scene_sha256"][stage] or
            check["image_sha256"] != hashlib.sha256(image.read_bytes()).hexdigest() or
            check["view_sha256"] != hashlib.sha256((out / "roof-view.json").read_bytes()).hexdigest()):
            raise ValueError(f"Image and controls differ for {stage}")
    dots = []
    for key in report["groups"]["roof"]:
        site = report["observations"][key]
        x, z = site["local_xz_m"]
        dots.append({mode: dict(xy=project((x, site[mode]["local_y_m"], z)), cm=round(100 * site[mode]["error_m"], 1))
                     for mode in stages} | {"plan": [100*(x-west)/(east-west), 100*(z-north)/(south-north)]})
    worst = max(range(len(dots)), key=lambda i: abs(dots[i]["after"]["cm"]))
    score = report["summary"]["roof"]["after"]
    near = score["within_50cm_count"]
    count = len(dots)
    rows = []
    labels = {"covered_road":"Chaussée sous le métro", "roof":"Toit de la Maison du Japon",
              "exposed_road":"Chaussée latérale", "upper_viaduct":"Surface supérieure du viaduc"}
    for group, title in labels.items():
        s = report["summary"][group]
        cells = "".join(f"<td>{length(s[stage][metric])}</td>"
                        for metric in ("median_absolute_m", "maximum_absolute_m") for stage in stages)
        rows.append(f'<tr><th scope="row">{title}</th><td>{s["count"]}</td>{cells}</tr>')
    return f'''<!doctype html>
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: MIT OR Apache-2.0 -->
<html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Osage · Hauteurs du pont et du toit de Grenelle</title>
<style>
*{{box-sizing:border-box}}body{{margin:0;background:#f5f5ee;color:#202a26;font:16px/1.45 system-ui,sans-serif}}
main{{max-width:1240px;margin:auto;padding:25px clamp(14px,3vw,45px) 50px}}h1{{font-size:clamp(28px,3.5vw,45px);letter-spacing:-.04em;line-height:1.08;margin:.12em 0}}h2{{margin:1.2em 0 .4em;font-size:22px}}p{{margin:.55em 0 1em;max-width:91ch}}
.controls{{display:flex;flex-wrap:wrap;gap:.55em;align-items:center;margin:.65em 0}}button,a.action{{font:inherit;padding:.3em .8em;border-radius:.28em;border:1px solid #839188;color:#143c30;background:white;cursor:pointer}}button[aria-pressed="true"],a.action{{background:#1d5341;color:white}}a.action{{text-decoration:none;margin-left:auto}}
.frame{{width:100%;aspect-ratio:5/3;position:relative;background:#ddd8cf}}.frame img{{width:100%;height:100%;display:block}}
.dot{{position:absolute;transform:translate(-50%,-50%);width:15px;height:15px;padding:0;border:2px solid white;background:#155648;border-radius:50%;box-shadow:0 0 0 1px #14211d}}.dot:focus,.dot.selected{{outline:3px solid #edaa13;z-index:2}}
.views{{display:grid;grid-template-columns:4fr 5fr;gap:12px;align-items:start}}.plan{{aspect-ratio:4/3}}figure{{margin:0}}@media(max-width:720px){{.views{{grid-template-columns:1fr}}}}figcaption,small{{color:#4e5e55}}output{{font-weight:600}}table{{background:white;max-width:900px;width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}}td,th{{text-align:right;border-bottom:1px solid #d6dcd6;padding:7px}}tr th:first-child{{text-align:left}}.scroll{{overflow:auto}}a{{color:#194c3d}}
</style>
<main><small>OSAGE / VILLE-PARIS</small><h1>Hauteurs du pont et du toit de Grenelle</h1><p>{html.escape(finding)}</p>
<div class="controls"><button id="original" aria-pressed="false">Maquette initiale</button><button id="before" aria-pressed="false">Toit plat recalé</button><button id="after" aria-pressed="true">Toit à plusieurs niveaux</button>
<label><input id="points" type="checkbox" checked> Points de contrôle du toit</label><a class="action" href="{html.escape(url, quote=True)}">Marcher dans la scène corrigée</a></div>
<div class="views"><figure><figcaption>Photographie aérienne IGN · nord en haut</figcaption><div class="frame plan" id="ortho"><img src="roof-ortho.jpg" alt="Toitures de la Maison du Japon et des bâtiments attenants vues du ciel"></div></figure><figure><figcaption>Maquette Osage · vue oblique depuis le quai</figcaption><div class="frame" id="frame"><img id="roof" alt="Vue du toit de la Maison de la culture du Japon dans Osage" src="roof-after.jpg"></div>
</figure></div>
<p><output id="reading" aria-live="polite">Sélectionnez un point pour lire l’écart avec le LiDAR.</output></p>
<p>{near} des {count} hauteurs du toit sont à moins de 50 cm du LiDAR dans la dernière version. Le point initialement sélectionné présente le plus grand écart.</p>
<h2>Écart entre le modèle et la mesure</h2><div class="scroll"><table><thead><tr><th rowspan="2">Surface</th><th rowspan="2">Points</th><th colspan="3">Écart absolu médian</th><th colspan="3">Écart absolu maximal</th></tr>
<tr><th>Initiale</th><th>Plate</th><th>Niveaux</th><th>Initiale</th><th>Plate</th><th>Niveaux</th></tr></thead><tbody>{''.join(rows)}</tbody></table></div>
<p>Quatre repères municipaux ont servi au réglage de la chaussée et deux autres à son contrôle. Pour le dernier modèle, 11 emplacements du toit ont été réservés avant le calcul. Les mesures d’apprentissage excluent une zone de 5 m de côté autour de chacun. Les points témoins proviennent du même relevé LiDAR que les données du modèle. La surface mesurée inclut les obstacles visibles depuis le ciel.</p>
<p><small>Mesures de la Ville de Paris, ODbL 1.0, et de l’IGN, Licence Ouverte 2.0.
<a href="https://opendata.paris.fr/explore/dataset/plan-de-voirie-points-de-nivellement-etiquettes/">Nivellement</a> ·
<a href="https://www.data.gouv.fr/datasets/mns-lidar-hd">LiDAR HD</a> · <a href="https://www.data.gouv.fr/datasets/referentiel-a-grande-echelle-rge">Photographie aérienne BD ORTHO</a></small></p></main>
<script>
const sites={json.dumps(dots)},el=id=>document.getElementById(id);
let current="after",selected={worst};
function choosePoint(index){{
 selected=index;
 const error=sites[index][current].cm;
 const amount=Math.abs(error)>=100 ? (Math.abs(error)/100).toLocaleString("fr-FR",{{maximumFractionDigits:2}})+" m" : Math.abs(error).toLocaleString("fr-FR")+" cm";
 el("reading").textContent="Point "+(index+1)+" · "+amount+" "+(error<0?"sous":"au-dessus de")+" la surface mesurée.";
 for(const node of document.querySelectorAll("button.dot")) node.classList.toggle("selected",Number(node.dataset.index)===index);
}}
function update(){{
 el("roof").src="roof-"+current+".jpg";
 for(const stage of ["original","before","after"]) el(stage).setAttribute("aria-pressed",String(stage===current));
 for(const node of document.querySelectorAll("button.dot")) node.remove();
 if(!el("points").checked){{el("reading").textContent="";return;}}
 sites.forEach((site,index)=>{{for(const [frame,coords] of [["frame",site[current].xy],["ortho",site.plan]]){{const [x,y]=coords;const b=document.createElement("button");
 b.type="button";b.className="dot";b.dataset.index=index;b.setAttribute("aria-label","Point du toit "+(index+1));
 b.style.left=x+"%";b.style.top=y+"%";b.onclick=()=>choosePoint(index);el(frame).append(b);}}}});
 if(selected!==null) choosePoint(selected); else el("reading").textContent="Sélectionnez un point pour lire l’écart avec le LiDAR.";
}}
for(const stage of ["original","before","after"]) el(stage).onclick=()=>{{current=stage;update();}};
el("points").onchange=update;update();
</script></html>'''


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    parser.add_argument("--finding", required=True)
    parser.add_argument("--play-url", default="http://127.0.0.1:18987/route.html")
    args = parser.parse_args()
    (args.out / "controle.html").write_text(page(args.out, args.finding, args.play_url), encoding="utf-8")
