"""Les « edits » (montages de fans qui donnent envie de voir un film ou une série), trouvés la nuit par l'API YouTube officielle
(data/edits.json, lu par l'addon : une piste « Edit » ajoutée à la fin des bandes-annonces).

YouTube ne laisse que 100 RECHERCHES par jour (« Search Queries per day »), et les bandes-annonces les prennent. Les edits se
trouvent donc surtout SANS recherche, par les chaînes qui en publient (data/edits-chaines.json) :
1. on lit toutes leurs vidéos (playlistItems : 1 unité pour 50, hors des 100 recherches) ;
2. on garde celles dont un morceau du titre est exactement le nom d'une œuvre des rangées, avec « edit » dit (convient_titre) ;
3. leurs chiffres (videos.list : 1 unité pour 50) départagent : publique, intégrable ailleurs que sur YouTube (sinon Nuvio ne la lit
   pas), de 20 s à 3 min, assez vue (VUES_MIN) et aimée (J_AIME_MIN de ses vues) : le meilleur signe automatique qu'elle donne
   envie. Le plus vu l'emporte ;
4. les quelques recherches permises (EDITS_RECHERCHES, 10 par nuit sauf clé à part) servent surtout à FAIRE VENIR de nouvelles
   chaînes : chaque recherche « <titre> edit » en montre une quinzaine, celles dont les 50 dernières vidéos sont surtout des edits
   rejoignent data/edits-chaines.json et sont lues en entier dès la nuit suivante (des centaines d'edits pour une recherche) ;
   elle donne aussi l'edit du titre cherché.
Les edits gardés sont revérifiés chaque nuit (retirée, privée, plus intégrable : enlevés). Un edit qui déplaît se retire à la main
dans data/edits-suivi.json (« refuses » : identifiants YouTube), et ne revient pas.

data/edits.json : { "maj", "source", "titres": { "movie:tt…": { "k": id YouTube, "t": titre, "v": vues, "d": secondes } } }
data/edits-chaines.json : { "chaines": { id de chaîne: nom } } ; data/edits-suivi.json : { "cherche", "refuses", "sections" }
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
CHAINES_FICHIER = ROOT / "data" / "edits-chaines.json"
# Chaînes d'edits de départ (lues le 9 décembre 2026 : 67 à 1 299 vidéos chacune, 7 chaînes = 2 988 vidéos, 63 unités).
CHAINES_DE_DEPART = {"UCmX_BvwDQ6oXVNC0qKOnDhg": "JhonyPeuz", "UCXjzgYSQ3T7-gwBk3PEapzg": "ItzFk", "UCas86CIoqV79H-GO-iG0s0Q": "Maven-Edits",
                     "UCKDeBzEHBhWjkVmUTSNtMUQ": "HMOOD Edits", "UCx5dI42NugbVuhqETxZ_QOg": "DARK SAPPHIRE", "UCw_1vb3P8A5dLY9i1e-_lkA": "Yaniksksks",
                     "UCKCx4uzF33YfzcQFIflhfIg": "FicTic_Editz"}
MAX_CHAINES, PAGES_PAR_CHAINE = 250, 40        # 40 pages de 50 = les 2 000 dernières vidéos d'une chaîne
DECOUVERTES_PAR_NUIT, PART_D_EDITS = 40, 0.3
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
               r"tutorial|tuto|how to|full movie|film complet|episode|streaming|"
               # un jeu vidéo (« ghost the mask #callofduty » n'est pas Ghost, 1990)
               r"callofduty|cod|mw2|mw3|warzone|fortnite|minecraft|roblox|gta|valorant|fifa|fc24|fc25|gaming|game|gamer|"
               r"apex|overwatch|pubg|freefire|brawlstars|clashroyale|genshin|lol)\b")
# Le mot qui suit le nom : une suite ou une œuvre de la même famille (« Dune 2 », « Jumanji Next Level »).
SUITE = re.compile(r"^(?:[2-9]|1\d|ii|iii|iv|part|partie|chapter|chapitre|season|saison|s\d+|e\d+|episode|origins|returns|"
                   r"reloaded|resurrections|back|force|forever|legacy|next|new|dawn|rise|rising|revenge|return|begins|reborn|legend|"
                   r"legends|wars|strikes|beyond|final|last)$")
unites = 0
chaines_vues: set[str] = set()      # les chaînes des résultats de recherche de la nuit (verifier_nouvelles)


def duree_en_secondes(iso: str) -> int:
    """« PT1M4S » → 64 (durée ISO 8601 de YouTube)."""
    m = re.fullmatch(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", iso or "")
    if not m:
        return 0
    j, h, mn, s = (int(x or 0) for x in m.groups())
    return ((j * 24 + h) * 60 + mn) * 60 + s


MOTS_DU_TITRE = {"edit", "edits", "amv", "tribute", "hommage", "movie", "film", "series", "serie", "tv", "show", "season", "saison",
                 "official", "hd", "4k", "shorts", "short", "new", "fanmade", "fan", "made"}


def segments(titre: str) -> list[str]:
    """Les morceaux d'un titre d'edit, sans les mots d'étiquette, l'année ni le numéro de saison :
    « "Hope" - Superman Edit | Song » → ["hope", "superman"], « Joker (2019) - Joaquin Phoenix | Sad Edit » → ["joker", …]."""
    out = []
    for seg in re.split(r"\s[-–—|]\s|[|()\[\]\"“”«»#]|(?<!\w)'|'(?!\w)", titre):
        mots = [w for w in norm(seg).split() if w not in MOTS_DU_TITRE and not re.fullmatch(r"(?:19|20)\d\d|s\d+|\d+", w)]
        if mots:
            out.append(" ".join(mots))
    return out


def nom_en_vue(titre: str, nom: str) -> bool:
    """Le titre désigne l'œuvre elle-même, pas une vidéo qui en contient le nom (« Venom: The Last Dance » n'est pas « The Last
    Dance », « Joel's Death Scene » n'est pas « Scene », « Harry Potter … I am the CHOSEN one » n'est pas « The Chosen ») :
    un morceau du titre est exactement le nom. Un nom d'un seul mot (« Hope », « Stick ») est aussi un mot de tous les jours :
    en plus, son #mot-dièse ou « <nom> edit » collé (guillemets compris)."""
    n = norm(nom)
    if not n or n not in segments(titre):
        # le nom suivi d'un « : sous-titre » ou d'un mot de plus : jamais (autre œuvre de la même famille)
        return False
    if len(n.split()) > 1:
        return True
    t = norm(titre)
    brut = titre.lower().replace(" ", "")
    return bool(re.search(rf"\b{re.escape(n)}(?: (?:19|20)\d\d)? (edit|edits|amv|tribute)\b", t) or f"#{n}" in brut)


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


def videos_de_la_chaine(cid: str) -> list[tuple[str, str]]:
    """(id, titre) des dernières vidéos d'une chaîne (sa liste « uploads »), [] si YouTube refuse."""
    out, jeton = [], None
    for _ in range(PAGES_PAR_CHAINE):
        p = {"part": "snippet", "playlistId": "UU" + cid[2:], "maxResults": 50}
        if jeton:
            p["pageToken"] = jeton
        try:
            d = yt("playlistItems", **p)
        except (urllib.error.URLError, TimeoutError, ValueError):
            break
        for it in d.get("items", []):
            sn = it["snippet"]
            vid = (sn.get("resourceId") or {}).get("videoId")
            if vid and sn.get("title") not in ("Private video", "Deleted video"):
                out.append((vid, sn["title"]))
        jeton = d.get("nextPageToken")
        if not jeton:
            break
    return out


def surtout_des_edits(titres: list[str]) -> bool:
    """Les dernières vidéos d'une chaîne sont en majorité des edits (au moins PART_D_EDITS, et une dizaine de vidéos)."""
    return len(titres) >= 10 and sum(1 for t in titres if re.search(EST_UN_EDIT, norm(t))) >= PART_D_EDITS * len(titres)


def verifier_nouvelles(connues: dict, vues: set, budget: int = DECOUVERTES_PAR_NUIT) -> dict:
    """Parmi les chaînes vues dans les résultats d'une recherche (vues), celles qu'on ne connaît pas et dont les 50 dernières
    vidéos sont surtout des edits : { id: nom }, au plus `budget` (2 unités par chaîne regardée). YouTube ne donne aucun moyen
    sans recherche d'en trouver d'autres (chaînes « à l'honneur » et abonnements masqués, vérifié le 9 décembre 2026)."""
    gardees = {}
    for cid in sorted(vues - set(connues)):
        if len(gardees) >= budget or len(connues) + len(gardees) >= MAX_CHAINES:
            break
        try:
            c = (yt("channels", part="snippet,statistics", id=cid).get("items") or [None])[0]
            if not c or int(c["statistics"].get("videoCount") or 0) < 30:
                continue
            derniers = yt("playlistItems", part="snippet", playlistId="UU" + cid[2:], maxResults=50).get("items", [])
        except (urllib.error.URLError, TimeoutError, ValueError, KeyError):
            continue
        if surtout_des_edits([i["snippet"]["title"] for i in derniers]):
            gardees[cid] = c["snippet"]["title"]
    return gardees


def edits_des_chaines(chaines: dict, titres: list[dict], refuses: set[str], deja: dict) -> dict:
    """Les edits des titres sans edit, lus dans toutes les chaînes d'edits : { clé: { k, t, v, d, c } }. Le plus vu l'emporte."""
    index, mots = [], {}
    for cid in chaines:
        for vid, titre in videos_de_la_chaine(cid):
            if vid not in refuses and re.search(EST_UN_EDIT, norm(titre)):
                for w in set(norm(titre).split()):
                    mots.setdefault(w, set()).add(len(index))
                index.append((vid, titre, cid))
    print(f"chaînes d'edits : {len(chaines)} chaînes, {len(index)} edits lus ({unites} unités)")
    par_titre = {}
    for t in titres:
        if t["cle"] in deja or not norm(t["nom"]):
            continue
        ids = set.intersection(*[mots.get(w, set()) for w in norm(t["nom"]).split()])
        bons = [index[i] for i in ids if convient_titre(index[i][1], t["nom"])]
        if bons:
            par_titre[t["cle"]] = bons
    # Les chiffres de tous les candidats d'un coup (50 par appel), puis le plus vu de chaque titre.
    tous = sorted({v[0] for bons in par_titre.values() for v in bons})
    fiches = {}
    try:
        fiches = {v["id"]: v for v in videos(tous)}
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        print(f"chiffres des edits : panne ({e})", file=sys.stderr)
    out, pris = {}, {v["k"] for v in deja.values()}
    # Dans l'ordre des rangées (l'accueil d'abord) : un edit « Dune » sert au premier titre qui porte ce nom (le film ou la série),
    # jamais aux deux, ni à « Transformers » le film et le dessin animé.
    for t in titres:
        cle, bons = t["cle"], par_titre.get(t["cle"])
        if not bons:
            continue
        v = meilleur([fiches[b[0]] for b in bons if b[0] in fiches and b[0] not in pris])
        if v:
            pris.add(v["id"])
            c = next(b[2] for b in bons if b[0] == v["id"])
            out[cle] = {"k": v["id"], "t": v["snippet"]["title"], "v": int(v["statistics"].get("viewCount") or 0),
                        "d": duree_en_secondes(v["contentDetails"].get("duration")), "c": c}
    return out


def chercher(nom: str, annee: int | None, refuses: set[str]) -> dict | None:
    """L'edit retenu pour une œuvre ({ k, t, v, d }), ou None. Une recherche (100 unités) + un appel de chiffres."""
    q = f"{nom} {annee or ''} edit".strip()
    d = yt("search", cout=100, part="snippet", q=q, type="video", maxResults=15, videoEmbeddable="true", videoDuration="short",
           relevanceLanguage="en")
    cands = []
    for it in d.get("items", []):
        if it["snippet"].get("channelId"):
            chaines_vues.add(it["snippet"]["channelId"])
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
            "d": duree_en_secondes(v["contentDetails"].get("duration")), "c": v["snippet"].get("channelId", "")}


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

    # 2. Les chaînes d'edits (de départ, gardées, nouvelles), toutes lues : aucune recherche.
    connues = {**CHAINES_DE_DEPART, **(json.loads(CHAINES_FICHIER.read_text(encoding="utf-8")).get("chaines", {}) if CHAINES_FICHIER.exists() else {})}
    garde.update(edits_des_chaines(connues, titres, refuses, garde))

    # 3. Les recherches permises, pour les titres encore sans edit, dans l'ordre des rangées.
    def a_chercher(t):
        c = cherche.get(t["cle"])
        if t["cle"] in garde and not c:
            return False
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
            if r.get("c") and len(connues) < MAX_CHAINES:      # la chaîne de cet edit en publie d'autres : lue dès la nuit prochaine
                connues.setdefault(r["c"], "")
    connues.update(verifier_nouvelles(connues, chaines_vues))
    CHAINES_FICHIER.write_text(json.dumps({"chaines": {k: v for k, v in sorted(connues.items()) if k not in CHAINES_DE_DEPART}},
                                          ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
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
