"""Les séries dont la VF de France est prouvée (data/vf-series.json, lu par worker/index.js pour les Tendances).

Les sources seules ne suffisent pas toujours (une plateforme française peut diffuser une série sans la doubler). Une série
entre dans la liste si une preuve de VF de France existe (scripts/preuve_vff.py : RS Doublage, Wikipédia, BnF).

Candidats : les séries des rangées Tendances (addon/catalog/series : accueil-tendances-series.json et
series-tendances/*.json). Une preuve est gardée pour toujours, comme les films de data/sans-vf.json : une série prouvée
une fois ne repasse pas sans VF. Une panne (TMDB, un site de doublage) ne retire rien.

data/vf-series.json : { "maj", "series": [tt…] }. Lancer : python scripts/build_vf_series.py (TMDB_API_KEY dans
l'environnement). Pas encore dans la tâche de nuit (.github/workflows/addon.yml) : à ajouter si on le décide.
"""
import datetime as dt
import glob
import json
import os
import pathlib
import sys
import time
import urllib.parse
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from preuve_vff import preuve_vff  # noqa: E402

RACINE = pathlib.Path(__file__).resolve().parent.parent
SORTIE = RACINE / "data" / "vf-series.json"
TMDB = "https://api.themoviedb.org/3"
MAX_PAR_PASSAGE = 200
PAUSE_S = 0.3


def tmdb(chemin, **params):
    params["api_key"] = os.environ["TMDB_API_KEY"]
    params.setdefault("language", "fr-FR")
    url = f"{TMDB}{chemin}?{urllib.parse.urlencode(params)}"
    with urllib.request.urlopen(url, timeout=30) as r:
        return json.load(r)


def candidats():
    """Les identifiants IMDb des séries des rangées Tendances, dans l'ordre des fichiers."""
    fichiers = [RACINE / "addon/catalog/series/accueil-tendances-series.json"]
    fichiers += [pathlib.Path(f) for f in glob.glob(str(RACINE / "addon/catalog/series/series-tendances/*.json"))]
    vus = []
    for f in fichiers:
        if not f.exists():
            continue
        for m in json.loads(f.read_text(encoding="utf-8")).get("metas", []):
            if m.get("id", "").startswith("tt") and m["id"] not in vus:
                vus.append(m["id"])
    return vus


def fiche(imdb):
    """La fiche TMDB (fr-FR, avec créateurs et identifiants externes) d'une série, par son identifiant IMDb, ou None."""
    trouve = tmdb(f"/find/{imdb}", external_source="imdb_id").get("tv_results") or []
    if not trouve:
        return None
    return tmdb(f"/tv/{trouve[0]['id']}", append_to_response="external_ids")


def lire_existant():
    if SORTIE.exists():
        return json.loads(SORTIE.read_text(encoding="utf-8"))
    return {"maj": None, "series": []}


def main():
    if "TMDB_API_KEY" not in os.environ:
        sys.exit("TMDB_API_KEY manquant")
    donnees = lire_existant()
    prouvees = list(donnees.get("series", []))
    deja = set(prouvees)
    essais = 0
    for imdb in candidats():
        if imdb in deja:
            continue
        if essais >= MAX_PAR_PASSAGE:
            break
        essais += 1
        try:
            f = fiche(imdb)
        except Exception as e:  # noqa: BLE001
            print(f"{imdb} : TMDB ({e})", flush=True)
            continue
        if not f:
            continue
        preuve = preuve_vff(f, serie=True)
        print(f"{imdb} {f.get('name')} -> {preuve or 'pas de preuve'}", flush=True)
        if preuve:
            prouvees.append(imdb)
            deja.add(imdb)
        time.sleep(PAUSE_S)
    SORTIE.write_text(json.dumps({"maj": dt.date.today().isoformat(), "series": prouvees}, indent=0, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(prouvees)} séries avec VF prouvée ({essais} examinées)")


if __name__ == "__main__":
    main()
