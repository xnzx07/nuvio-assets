"""Les « edits » (montages de fans qui donnent envie de voir un film ou une série), trouvés la nuit par l'API YouTube officielle
(data/edits.json, lu par l'addon : une piste « Edit » ajoutée à la fin des bandes-annonces).

Un edit n'a ni chaîne officielle ni titre type : il se cherche par une recherche YouTube (100 unités chacune, sur les 10 000
du jour que partage build_bandes_annonces.py : EDITS_RECHERCHES par nuit, pas plus), puis se juge sur ses chiffres
(videos.list : 1 unité pour 50 vidéos) :
- le mot « edit » (ou AMV, tribute) et le nom de l'œuvre dans le titre, rien d'une autre œuvre de la même famille ;
- ni bande-annonce, extrait, réaction, critique, théorie, explication, spoiler ou fin ;
- 20 secondes à 3 minutes, publique et intégrable ailleurs que sur YouTube (sinon Nuvio ne la lit pas) ;
- assez vue (VUES_MIN) et aimée (J_AIME_MIN de ses vues) : le meilleur signe automatique qu'elle donne envie.
Les titres sont repris dans l'ordre des rangées (l'accueil d'abord), chacun cherché une fois, revu au bout de REVOIR_JOURS
(RIEN_JOURS s'il n'en a pas). Les edits gardés sont revérifiés chaque nuit (retirée, privée, plus intégrable : enlevés).
Un edit qui déplaît se retire à la main dans data/edits-suivi.json (« refuses » : liste d'identifiants YouTube).

data/edits.json : { "maj", "source", "titres": { "movie:tt…": { "k": id YouTube, "t": titre, "v": vues, "d": secondes } } }
data/edits-suivi.json : { "cherche": { clé: jour }, "refuses": [identifiants] }
Exécuté chaque nuit par GitHub Actions (addon.yml, secret YOUTUBE_API_KEY). Sans clé YouTube : rien.
`python scripts/build_edits.py --essai "Titre 2020" …` : cherche ces titres sans rien écrire (pour juger les filtres).
"""
import datetime as dt
import json
import os
import re
import sys
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_bandes_annonces import norm, titres_des_rangees  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "edits.json"
SUIVI = ROOT / "data" / "edits-suivi.json"
API = "https://www.googleapis.com/youtube/v3"
# YouTube limite aussi les RECHERCHES à ~100 par jour et par projet Google (« Search Queries per day », erreur 429), à part des
# 10 000 unités : build_bandes_annonces.py en prend déjà jusqu'à 90. Avec une clé à soi (YOUTUBE_API_KEY_EDITS, un autre projet
# Google Cloud), les edits ont leurs 90 ; sans elle, ils ne prennent que 10 par nuit sur les 100 communes.
CLE_A_PART = bool(os.environ.get("YOUTUBE_API_KEY_EDITS"))
EDITS_RECHERCHES = int(os.environ.get("EDITS_RECHERCHES", "90" if CLE_A_PART else "10"))
REVOIR_JOURS, RIEN_JOURS = 120, 45
VUES_MIN, J_AIME_MIN = 50_000, 0.015
DUREE_MIN, DUREE_MAX = 20, 180

# Le titre dit que c'est un montage de fans.
EST_UN_EDIT = r"\b(edit|edits|amv|tribute|hommage)\b"
# … et pas autre chose : une annonce, un avis, une explication, une fin dévoilée.
PAS_UN_EDIT = (r"\b(trailer|teaser|bande d? ?annonce|reaction|react|review|critique|explained|explication|theory|theorie|"
               r"spoilers?|ending|fin|recap|resume|interview|podcast|tier list|ranking|vs|versus|gameplay|"
               r"tutorial|tuto|how to|full movie|film complet|episode|streaming)\b")
# Le mot qui suit le nom : une suite ou une œuvre de la même famille (« Dune 2 », « Jumanji Next Level »).
SUITE = re.compile(r"^(?:[2-9]|1\d|ii|iii|iv|part|partie|chapter|chapitre|season|saison|s\d+|e\d+|episode|origins|returns|"
                   r"reloaded|resurrections|back|force|forever|legacy|next|new|dawn|rise|rising|revenge|return|begins|reborn|legend|"
                   r"legends|wars|strikes|beyond|final|last)$")
unites = 0


def duree_en_secondes(iso: str) -> int:
    """« PT1M4S » → 64 (durée ISO 8601 de YouTube)."""
    m = re.fullmatch(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", iso or "")
    if not m:
        return 0
    j, h, mn, s = (int(x or 0) for x in m.groups())
    return ((j * 24 + h) * 60 + mn) * 60 + s


def nom_en_vue(titre: str, nom: str) -> bool:
    """Un nom d'un seul mot (« Strike », « Joker ») est aussi un mot de tous les jours : il faut qu'il désigne l'œuvre, en
    tête du titre, entre guillemets ou parenthèses, en #mot-dièse, ou juste devant « edit ». Plusieurs mots : suffit."""
    n = norm(nom)
    if len(n.split()) > 1:
        return True
    brut = "".join(c for c in unicodedata.normalize("NFD", titre.lower()) if not unicodedata.combining(c))
    return bool(re.match(rf"\W*{re.escape(n)}\b", brut) or f"#{n}" in brut.replace(" ", "")
                or re.search(rf"[\"“”«»(\[]\s*{re.escape(n)}\b", brut)
                or re.search(rf"\b{re.escape(n)}\s+(edit|edits|amv|tribute)\b", brut))


def convient_titre(titre: str, nom: str) -> bool:
    """Le titre d'une vidéo est celui d'un edit de cette œuvre : « edit » dit, le nom entier, rien d'une autre œuvre."""
    t, n = norm(titre), norm(nom)
    if not n or not re.search(EST_UN_EDIT, t) or re.search(PAS_UN_EDIT, t):
        return False
    t = f" {t} "
    if f" {n} " not in t or not nom_en_vue(titre, nom):
        return False
    suite = t[t.index(f" {n} ") + len(n) + 2:].split()
    return not (suite and SUITE.fullmatch(suite[0]) and not re.fullmatch(r"(?:19|20)\d\d", suite[0]))


def en_ligne(v: dict) -> bool:
    """Une vidéo (resource videos.list) publique, intégrable, pas en direct, tout public, de 20 s à 3 min."""
    st, cd, sa = v.get("status") or {}, v.get("contentDetails") or {}, v.get("snippet") or {}
    if st.get("privacyStatus") != "public" or not st.get("embeddable", True) or sa.get("liveBroadcastContent", "none") != "none":
        return False
    if (cd.get("contentRating") or {}).get("ytRating") == "ytAgeRestricted":
        return False
    return DUREE_MIN <= duree_en_secondes(cd.get("duration")) <= DUREE_MAX


def convient_chiffres(v: dict) -> bool:
    """En ligne (en_ligne), assez vue et assez aimée."""
    sn = v.get("statistics") or {}
    vues, aime = int(sn.get("viewCount") or 0), int(sn.get("likeCount") or 0)
    return en_ligne(v) and vues >= VUES_MIN and aime >= vues * J_AIME_MIN


def meilleur(candidats: list[dict]) -> dict | None:
    """Le plus vu des edits qui conviennent (les « j'aime » ne départagent qu'à vues égales)."""
    bons = [v for v in candidats if convient_chiffres(v)]
    bons.sort(key=lambda v: (int(v["statistics"].get("viewCount") or 0), int(v["statistics"].get("likeCount") or 0)), reverse=True)
    return bons[0] if bons else None


def yt(chemin: str, cout: int = 1, **params) -> dict:
    global unites
    unites += cout
    q = urllib.parse.urlencode({**params, "key": os.environ.get("YOUTUBE_API_KEY_EDITS") or os.environ["YOUTUBE_API_KEY"]})
    try:
        with urllib.request.urlopen(f"{API}/{chemin}?{q}", timeout=30) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        # 429 : le plafond de recherches du jour (« Search Queries per day »), pas une pointe : inutile de réessayer.
        raise


def videos(ids: list[str]) -> list[dict]:
    """Les vidéos (snippet, durée, chiffres, état) : 1 unité pour 50."""
    out = []
    for i in range(0, len(ids), 50):
        out += yt("videos", part="snippet,contentDetails,statistics,status", id=",".join(ids[i:i + 50]), maxResults=50).get("items", [])
    return out


def chercher(nom: str, annee: int | None, refuses: set[str]) -> dict | None:
    """L'edit retenu pour une œuvre ({ k, t, v, d }), ou None. Une recherche (100 unités) + un appel de chiffres."""
    q = f"{nom} {annee or ''} edit".strip()
    d = yt("search", cout=100, part="snippet", q=q, type="video", maxResults=15, videoEmbeddable="true", videoDuration="short",
           relevanceLanguage="en")
    cands = []
    for it in d.get("items", []):
        titre = it["snippet"]["title"].replace("&#39;", "'").replace("&quot;", '"').replace("&amp;", "&")
        vid = it["id"].get("videoId")
        if vid and vid not in refuses and convient_titre(titre, nom):
            cands.append(vid)
    if not cands:
        return None
    v = meilleur(videos(cands))
    if not v:
        return None
    titre = v["snippet"]["title"]
    return {"k": v["id"], "t": titre, "v": int(v["statistics"].get("viewCount") or 0),
            "d": duree_en_secondes(v["contentDetails"].get("duration"))}


def main() -> None:
    if not (os.environ.get("YOUTUBE_API_KEY") or os.environ.get("YOUTUBE_API_KEY_EDITS")):
        print("Pas de clé YouTube (YOUTUBE_API_KEY) : rien à faire.")
        return
    if "--essai" in sys.argv:
        for arg in sys.argv[sys.argv.index("--essai") + 1:]:
            m = re.fullmatch(r"(.*?)\s*((?:19|20)\d\d)?", arg.strip())
            nom, annee = m.group(1), int(m.group(2)) if m.group(2) else None
            r = chercher(nom, annee, set())
            print(f"{nom} {annee or ''} -> " + (f"{r['t']} | {r['v']:,} vues | {r['d']} s | https://youtu.be/{r['k']}" if r else "aucun"))
        print(f"{unites} unités")
        return
    jour = dt.date.today()
    suivi = json.loads(SUIVI.read_text(encoding="utf-8")) if SUIVI.exists() else {}
    cherche, refuses = suivi.setdefault("cherche", {}), set(suivi.setdefault("refuses", []))
    deja = json.loads(OUT.read_text(encoding="utf-8")).get("titres", {}) if OUT.exists() else {}
    titres = titres_des_rangees()
    vus = {t["cle"] for t in titres}

    # 1. Les edits gardés encore en ligne (et pas refusés), les autres sortent.
    garde = {k: v for k, v in deja.items() if k in vus and v["k"] not in refuses}
    try:
        ok = {v["id"] for v in videos(sorted({v["k"] for v in garde.values()})) if en_ligne(v)}
        garde = {k: v for k, v in garde.items() if v["k"] in ok}
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        print(f"vérification des edits : panne ({e}), tous gardés", file=sys.stderr)

    # 2. Les titres pas encore cherchés (ou à revoir), dans l'ordre des rangées.
    def a_chercher(t):
        c = cherche.get(t["cle"])
        if not c:
            return True
        delai = REVOIR_JOURS if t["cle"] in garde else RIEN_JOURS
        return dt.date.fromisoformat(c) + dt.timedelta(days=delai) <= jour
    faites, code = 0, 0
    for t in titres:
        if faites >= EDITS_RECHERCHES:
            break
        if not a_chercher(t):
            continue
        try:
            r = chercher(t["nom"], t["annee"], refuses)
        except urllib.error.HTTPError as e:
            print(f"recherche YouTube : erreur {e.code} (quota du jour ?)", file=sys.stderr)
            code = 1
            break
        faites += 1
        cherche[t["cle"]] = jour.isoformat()
        if r:
            garde[t["cle"]] = r
    OUT.write_text(json.dumps({"maj": jour.isoformat(), "source": "YouTube (API officielle)", "titres": dict(sorted(garde.items()))},
                              ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    suivi["cherche"] = {k: v for k, v in cherche.items() if k in vus}
    suivi["refuses"] = sorted(refuses)
    SUIVI.write_text(json.dumps(suivi, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf-8")
    restants = sum(1 for t in titres if a_chercher(t))
    print(f"{len(garde)} titres avec un edit, {faites} recherches cette nuit, {restants} titres encore à chercher ({unites} unités)")
    sys.exit(code)


if __name__ == "__main__":
    main()
