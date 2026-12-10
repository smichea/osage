# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Write the walk's offline video review next to its captures."""
import argparse
import hashlib
import html
import json
from pathlib import Path


def page(out, play_url):
    film = json.loads((out / "film.json").read_text(encoding="utf-8"))
    walk = json.loads((out / "walk-physics.json").read_text(encoding="utf-8"))
    checks = json.loads((out / "heights.json").read_text(encoding="utf-8"))["collider_check"]
    city = json.loads((out / "independent-heights.json").read_text(encoding="utf-8"))["collider_check"]
    trial = walk["trials"]["delayed"]
    if not all(value == film["scene_sha256"] for value in
               (checks["scene_sha256"], city["scene_sha256"], trial["scene"], walk["trials"]["ordinary"]["scene"])):
        raise ValueError("Video, height checks and walk must use the same scene")
    if not walk["identical_physics"] or trial["unsupported_ticks"]:
        raise ValueError("The walk with delayed scenery failed its contact check")
    held_m = f'{trial["publication"]["distance_m"]:.1f}'.replace(".", ",")
    ticks = f'{trial["ticks"]:,}'.replace(",", " ")
    support = (f"Le décor détaillé a été retenu jusqu’à {held_m} m. Pendant les {ticks} pas "
               "de simulation, le personnage a gardé un appui. Ses positions et ses contacts ont été identiques "
               "à ceux du parcours avec le décor déjà chargé.")
    road_errors = [v["model_minus_reference_m"] * 100 for k, v in city["results"].items() if k.startswith("road-city-")]
    roof = checks["results"]["roof-drop"]["model_minus_mns_m"]
    def signed(value, decimals):
        return f"{value:+.{decimals}f}".replace(".", ",").replace("-", "−")

    heights = (f"Sous le métro, l’écart entre le sol du modèle et les {len(road_errors)} repères de la Ville "
               f"va de {signed(min(road_errors), 0)} à {signed(max(road_errors), 0)} cm. "
               f"Au point contrôlé sur le toit de la Maison du Japon, le modèle présente un écart "
               f"de {signed(roof, 2)} m par rapport au relevé LiDAR.")
    stops = film["station_stops"]
    for filename in ("promenade.webm", "depart.jpg", "s5-compare.jpg", "s3-compare.jpg"):
        if not (out / filename).is_file():
            raise FileNotFoundError(out / filename)
    if hashlib.sha256((out / "promenade.webm").read_bytes()).hexdigest() != film["clip_sha256"]:
        raise ValueError("Video download differs from the encoded film")
    buttons = []
    for title, start in (("Départ sous le métro", 0),
                         ("Premier arrêt photo", stops["5"]["comparison_from_s"]),
                         ("Deuxième arrêt photo", stops["3"]["comparison_from_s"])):
        buttons.append(f'<button type="button" data-time="{start}">{title}</button>')
    return f"""<!doctype html>
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: MIT OR Apache-2.0 -->
<html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Osage · Du pont de Bir-Hakeim au quai de Grenelle</title>
<style>
*{{box-sizing:border-box}}body{{margin:0;background:#f6f5ee;color:#202a26;font:16px/1.48 system-ui,sans-serif}}
main{{max-width:1200px;margin:auto;padding:20px clamp(14px,3vw,40px) 45px}}
h1{{font-size:clamp(27px,3.6vw,48px);line-height:1.1;letter-spacing:-.045em;margin:.1em 0 .22em}}
h2{{font-size:1.3rem;margin:1.3em 0 .3em}}p{{margin:.2em 0 .8em;max-width:92ch}}
video{{display:block;background:#242c29;width:100%;max-height:65vh;border-radius:4px}}nav{{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:.7em 0 1em}}
button,.play{{font:inherit;border:1px solid #85958d;border-radius:.3em;padding:.34em .7em;cursor:pointer;color:#1a4138;background:#fbfbf6}}
.play{{background:#215247;color:#fff;text-decoration:none;margin-left:auto}}button:hover,.play:hover{{filter:brightness(.92)}}
img{{width:100%;max-width:1080px;display:block}}details{{padding:.55em 0;border-bottom:1px solid #bdc8c2}}summary{{cursor:pointer}}small{{color:#56635b}}a{{color:#235546}}
</style><main><header><small>OSAGE / VILLE-PARIS</small><h1>Du pont de Bir-Hakeim au quai de Grenelle</h1>
<p>{film["distance_m"]:.0f} m à hauteur de piéton, de la chaussée sous le métro à la façade vitrée de la Maison de la culture du Japon. À deux arrêts, le film montre la photo prise au même endroit.</p></header>
<video id="film" controls autoplay muted playsinline preload="metadata" poster="depart.jpg" src="promenade.webm"></video>
<nav aria-label="Parcours">{''.join(buttons)} <a class="play" href="{html.escape(play_url, quote=True)}">Marcher en 3D</a></nav>
<p>La vidéo a été rendue sur le PC d’Adrien. « Marcher en 3D » lance la visite interactive dans ce navigateur.</p>
<h2>Ce que vérifie le trajet</h2><p>{html.escape(support)}</p><p>{html.escape(heights)}</p>
<details><summary>Comparer la première vue du quai à la photo</summary><img loading="lazy" src="s5-compare.jpg" alt="Premier arrêt, photographie du quai et rendu Osage"></details>
<details><summary>Comparer la deuxième vue du quai à la photo</summary><img loading="lazy" src="s3-compare.jpg" alt="Deuxième arrêt, photographie du quai et rendu Osage"></details>
<p><small>Photographies et texture de façade dérivée des panoramas de benoît c mdp, 29 juillet 2025, Licence Ouverte 2.0.
<a href="https://api.panoramax.xyz/api/collections/9d9f36f9-f6fd-4411-8806-a3c8900f102e">Séquence Panoramax</a>.
Tracé du pont et du quartier : L’Institut Paris Region et IGN. Structure du viaduc : maquette Osage. Altimétrie :
<a href="https://www.data.gouv.fr/datasets/mns-lidar-hd">LiDAR HD de l’IGN</a>, Licence Ouverte 2.0, et
<a href="https://opendata.paris.fr/explore/dataset/plan-de-voirie-points-de-nivellement-etiquettes/">points de nivellement de la Ville de Paris</a>, ODbL 1.0.</small></p></main>
<script>
const video=document.getElementById('film');
for(const button of document.querySelectorAll('button[data-time]')) button.addEventListener('click',()=>{{
    const show=()=>{{video.currentTime=Number(button.dataset.time);video.play().catch(()=>{{}});}};
    if(video.readyState>=1) show(); else {{video.addEventListener('loadedmetadata',show,{{once:true}});video.load();}}
}});
</script></html>"""


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    parser.add_argument("--play-url", default="http://127.0.0.1:8765/route.html")
    args = parser.parse_args()
    (args.out / "promenade.html").write_text(page(args.out, args.play_url), encoding="utf-8")
