"""Habitudes VFF par studio, apprises sur les vraies dates d'arrivée observées (data/estimations-vff.json).

Lit l'historique des arrivées VFF enregistrées dans l'addon (POST /vff/historique, tables D1 vff_jours et vff_trackers),
croise chaque film avec ses dates TMDB (salle FR, VOD US) et ses sociétés de production, puis calcule par studio (dès
FILMS_MIN films mesurés) :
- vffAvecUs : True si au moins PART_US (70 %) des films en anglais du studio avaient la VFF dès la sortie VOD US
  (±MARGE_US_JOURS jours) → enrichit automatiquement la liste des grands studios (worker/studios-vff.js).
- joursFr : délai médian en jours entre la sortie salle en France et l'arrivée VFF (borné entre JOURS_MIN et JOURS_MAX)
  → affine vffApresVo (worker/addon/sorties.js) au lieu des 4 mois fixes.

Exécuté chaque nuit par GitHub Actions (secret TMDB_API_KEY). Ne remplace jamais un fichier précédent plus riche en cas
de panne.
"""
import datetime as dt
import hashlib
import json
import os
import statistics
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "estimations-vff.json"
ADDON = os.environ.get("ADDON_URL", "https://nuvio-assets.xnzxflix.workers.dev").rstrip("/")
TMDB = "https://api.themoviedb.org/3"
AGENT = "catalogue-fr-nuit"
TODAY = dt.datetime.now(ZoneInfo("Europe/Paris")).date()

FILMS_MIN = 5          # films mesurés au moins pour retenir une statistique de studio
PART_US = 0.7          # 70 % de VFF dès la VOD US → studio classé « VFF avec la sortie US »
MARGE_US_JOURS = 7     # VFF vue au plus 7 jours après la VOD US = « dès la sortie US »
JOURS_MIN = 20         # en dessous : date fausse ou sortie simultanée
JOURS_MAX = 180        # au-delà : ressortie ou retard exceptionnel
MAX_FILMS = 400        # limite par nuit pour rester sobre sur l'API TMDB


def _json(req, essais=3):
    for essai in range(essais):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except (urllib.error.URLError, TimeoutError, ValueError):
            if essai == essais - 1:
                raise
            time.sleep(2 * (essai + 1))


def cle_interne(api_key):
    return hashlib.sha256(f"tri:{api_key}".encode()).hexdigest()[:24]


def lire_historique(api_key):
    req = urllib.request.Request(
        f"{ADDON}/vff/historique",
        data=b"{}",
        method="POST",
        headers={"Content-Type": "application/json", "x-tri": cle_interne(api_key), "User-Agent": AGENT},
    )
    d = _json(req)
    return [x for x in (d.get("films") or []) if isinstance(x, dict) and x.get("imdb") and x.get("jour")]


def tmdb_film(api_key, imdb):
    q = urllib.parse.urlencode({"api_key": api_key, "external_source": "imdb_id"})
    found = _json(f"{TMDB}/find/{imdb}?{q}")
    res = found.get("movie_results") or []
    if not res:
        return None
    tid = res[0].get("id")
    if not tid:
        return None
    q2 = urllib.parse.urlencode({"api_key": api_key, "append_to_response": "release_dates"})
    return _json(f"{TMDB}/movie/{tid}?{q2}")


def premiere_date(releases, types, pays):
    dates = []
    for r in releases or []:
        if pays and r.get("iso_3166_1") not in pays:
            continue
        for rd in r.get("release_dates") or []:
            if rd.get("type") in types:
                d = (rd.get("release_date") or "")[:10]
                if len(d) == 10:
                    dates.append(d)
    return min(dates) if dates else None


def ecart_jours(debut_iso, fin_iso):
    if not debut_iso or not fin_iso:
        return None
    try:
        return (dt.date.fromisoformat(fin_iso) - dt.date.fromisoformat(debut_iso)).days
    except ValueError:
        return None


def calculer_studios(observations):
    """Calcule par studio { nom, films, vffAvecUs, joursFr } à partir d'une liste d'observations.
    Chaque observation : { langue, studios: [str], jour_vff, vod_us, salle_fr }.
    """
    par_studio = defaultdict(lambda: {"nom": "", "us_total": 0, "us_oui": 0, "delais_fr": [], "films": 0})
    for obs in observations:
        studios_vus = set()
        for brut in obs.get("studios") or []:
            nom = str(brut or "").strip()
            cle = nom.lower()
            if not cle or cle in studios_vus:
                continue
            studios_vus.add(cle)
            s = par_studio[cle]
            if not s["nom"]:
                s["nom"] = nom
            s["films"] += 1
            if obs.get("langue") == "en" and obs.get("vod_us"):
                ecart_us = ecart_jours(obs["vod_us"], obs["jour_vff"])
                if ecart_us is not None and -30 <= ecart_us <= JOURS_MAX:
                    s["us_total"] += 1
                    if ecart_us <= MARGE_US_JOURS:
                        s["us_oui"] += 1
            if obs.get("salle_fr"):
                ecart_fr = ecart_jours(obs["salle_fr"], obs["jour_vff"])
                if ecart_fr is not None and JOURS_MIN <= ecart_fr <= JOURS_MAX:
                    s["delais_fr"].append(ecart_fr)

    resultat = {}
    for cle, s in sorted(par_studio.items()):
        vff_avec_us = s["us_total"] >= FILMS_MIN and (s["us_oui"] / s["us_total"]) >= PART_US
        jours_fr = int(round(statistics.median(s["delais_fr"]))) if len(s["delais_fr"]) >= FILMS_MIN else None
        if vff_avec_us or jours_fr is not None:
            resultat[cle] = {
                "nom": s["nom"],
                "films": s["films"],
                "vffAvecUs": vff_avec_us,
                **({"joursFr": jours_fr} if jours_fr is not None else {}),
            }
    return resultat


def main():
    api_key = os.environ.get("TMDB_API_KEY", "").strip()
    if not api_key:
        print("TMDB_API_KEY absente : abandon.", file=sys.stderr)
        return 1
    historique = lire_historique(api_key)[:MAX_FILMS]
    observations = []
    for item in historique:
        try:
            film = tmdb_film(api_key, item["imdb"])
        except Exception:
            continue
        if not film:
            continue
        releases = (film.get("release_dates") or {}).get("results") or []
        observations.append({
            "imdb": item["imdb"],
            "langue": film.get("original_language") or "",
            "studios": [c.get("name") for c in (film.get("production_companies") or []) if c.get("name")],
            "jour_vff": item["jour"],
            "vod_us": premiere_date(releases, [4], ["US"]),
            "salle_fr": premiere_date(releases, [2, 3], ["FR"]),
        })
    studios = calculer_studios(observations)
    # Garde-fou : ne pas écraser une table existante plus riche si un problème a réduit les observations à 0.
    if OUT.exists() and not studios:
        precedent = json.loads(OUT.read_text(encoding="utf-8"))
        if precedent.get("studios"):
            print("Aucun studio mesuré ce soir : ancien fichier conservé.")
            return 0
    sortie = {
        "maj": TODAY.isoformat(),
        "mesures": len(observations),
        "studios": studios,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(sortie, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(observations)} films lus, {len(studios)} studios appris → {OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
