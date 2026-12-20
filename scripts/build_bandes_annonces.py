"""Bandes-annonces en VF, préparées la nuit par l'API YouTube officielle (data/bandes-annonces-vf.json, lu par l'addon).

Avant, l'addon lisait en direct la page d'AlloCiné puis la page de recherche de YouTube à l'ouverture d'une fiche : deux
lectures que leurs conditions interdisent, et YouTube bloquait souvent (« pas un robot », pause de 10 minutes). Ici,
seulement l'API YouTube Data v3 (clé gratuite, 10 000 unités par jour) :
1. Les titres : les fiches ouvertes dans les applis ces 30 derniers jours (lues sur le serveur de l'addon, OUVERTES),
   puis ceux des rangées de l'addon (addon/catalog, refaites cette nuit), l'accueil d'abord. Ceux dont TMDB a
   déjà une bande-annonce VF sont laissés de côté (l'addon la prend chez TMDB) ; TMDB revu tous les REVOIR_TMDB jours.
2. Les vidéos des chaînes françaises des distributeurs et des plateformes (CHAINES), lues en entier chaque nuit :
   1 unité pour 50 vidéos (~1 300 unités).
3. Pour les titres encore sans VF, les plus en vue d'abord : une recherche YouTube (compteur à part, 100 par jour,
   RECHERCHES gardées), refaite au plus tous les REVOIR_RECHERCHE jours.
4. Une vidéo convient si son titre dit VF (pas VOST), bande-annonce ou teaser, nomme l'œuvre, et pour la bonne année
   (les règles qu'avait l'addon). Sans VF nulle part, une VOSTFR qui suit les mêmes règles est gardée à sa place
   ("l": "vost") : l'ordre voulu partout est VF, sinon VOSTFR, sinon VO. Une VF trouvée plus tard la remplace.
   Sans VF ni VOSTFR marquée, l'annonce d'une chaîne officielle francophone dont le titre ne dit pas sa langue (Be tv :
   « C.B. STRIKE : SANG TROUBLE | dès le 23.03 sur Be tv », sous-titres incrustés) passe avant la VO ("l": "fr").
   Les vidéos gardées sont revérifiées chaque nuit (supprimées, privées : retirées).

data/bandes-annonces-vf.json : { "maj", "source", "titres": { "movie:tt…": { "k": id YouTube, "t": titre, "hd", "l"? } } }
("l": "vost" pour une VOSTFR, "fr" pour l'annonce d'une chaîne officielle francophone qui ne dit pas sa langue ; rien pour une VF).
data/bandes-annonces-suivi.json : { "tmdb": { clé: [jour, VF chez TMDB, fin de diffusion] }, "cherche": { clé: jour } }.
Exécuté chaque nuit par GitHub Actions (addon.yml, secrets YOUTUBE_API_KEY et TMDB_API_KEY). Sans clé YouTube : rien.
"""
import datetime as dt
import glob
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from update_addon import TMDBError, tmdb  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "bandes-annonces-vf.json"
SUIVI = ROOT / "data" / "bandes-annonces-suivi.json"
IMDB_CACHE = ROOT / "data" / "imdb_cache.json"
API = "https://www.googleapis.com/youtube/v3"
RECHERCHES = 90
# Les fiches ouvertes dans les applis (worker/oracle/ouvertes.mjs), au plus OUVERTES_MAX, les plus récentes d'abord.
OUVERTES = os.environ.get("ADDON_OUVERTES", "https://141-145-210-31.sslip.io/meta/ouvertes.json")
OUVERTES_MAX = 400
UNITES_MAX = 8000          # garde de la marge sur les 10 000 unités du jour
# Chaînes qui reprennent les bandes-annonces de tous les distributeurs : l'année reste exigée dans le titre.
REPRISES = {"UC_i8X3p8oZNaik8X513Zn1Q"}
# Chaînes des plateformes : une série sans année ni saison dans le titre n'est acceptée que d'elles (celles des studios
# de cinéma publient surtout des films : « Les Gardiens de la Galaxie » de Marvel n'est pas la série animée).
PLATEFORMES = {"UCroNr00O68n25IqSNapMK8w", "UC4YtyYW5RpGBgQqChMyjfIg", "UCfrLPVjIxAJzNFu_TsevXVw", "UCdyJtenRnSPnmcUq8FtSPHg",
               "UCrZ9ku2VGO3DoaCZBPymlcw", "UCb4UAZwZqS4a35FrBcLlMXA", "UCh4o9ioiqbUveUrCLP8Wv6A", "UCf2L21tpe1P-Y4QjOXkCIvQ",
               "UCguBmD8D2uN6Sn6Ch-cVk_g", "UC8vMj6Acc4t6TIqczqUjq7w"}
REVOIR_TMDB = 30
REVOIR_RECHERCHE = 30
# Série sans VF chez TMDB : ses saisons sont lues (TMDB range parfois la VF dans une saison : Pokémon, « les voyages
# d'un Maître », saison 24 ; rien sur la série). La saison 1 d'abord : la bande-annonce de la saison 3 d'une série pas
# encore commencée en dévoilerait la suite. Au plus SAISONS_LUES saisons.
SAISONS_LUES = 30
# Les VOSTFR sont gardées depuis ce jour-là : une recherche plus ancienne restée sans rien est refaite (une fois).
VOST_DEPUIS = "2026-11-10"
# Chaînes YouTube officielles en France (distributeurs, plateformes, FilmsActu qui reprend leurs bandes-annonces).
CHAINES = {
    "UCZ0o1IeuSSceEixZbSATWtw": "Warner Bros. France", "UChbOoefuXz17nioY3sgvZxQ": "Universal Pictures France",
    "UC2I1RkNIDzTCAWB8M7BbAQw": "Sony Pictures France", "UCakQLdwrxuo0KhJ49Sq2csA": "Disney FR",
    "UCmLpWGO9eyDugKPxLSYW3kQ": "20th Century Studios FR", "UCWeGmNiIrrqcDYdLh9sjVDg": "Marvel FR",
    "UCGZne2t_gD1huYFdv9mR5Gw": "Paramount France", "UCGVrjz7s7ui-c4BHZ155Ylg": "Pathé",
    "UCKnyzIyfL5Zj7cHhcC6bTyg": "Gaumont", "UCCKPoUe4nvn6H-HaoY2UM0g": "STUDIOCANAL France",
    "UCHzqRMGxW953fchyYhteCfw": "SND", "UCl01THIfTUqU2lMVgNG7mBQ": "Metropolitan Films",
    "UCY6zLKMdauZgU8BvqQipKcg": "Wild Bunch", "UCaZUvpMg89m1ZesJ_Hx30dA": "Mars Films",
    "UCIMVZBs4uegC9eM-CqGSlfA": "UGC Distribution", "UCZ-TP7kN2zasu9f_ORRXUfw": "Bac Films",
    "UCf9ebFD0v4xJNTshVXZOycw": "Apollo Films", "UCT4EwnjIB8Iclg0TbsdD53w": "ARP Sélection",
    "UCXmtohIiPCcbW0OJsEYYMpg": "The Jokers", "UCroNr00O68n25IqSNapMK8w": "Netflix France",
    "UC4YtyYW5RpGBgQqChMyjfIg": "Prime Video France", "UCfrLPVjIxAJzNFu_TsevXVw": "Disney+ FR",
    "UCdyJtenRnSPnmcUq8FtSPHg": "Paramount+ France", "UCrZ9ku2VGO3DoaCZBPymlcw": "HBO Max France",
    "UCb4UAZwZqS4a35FrBcLlMXA": "CANAL+", "UCh4o9ioiqbUveUrCLP8Wv6A": "france.tv",
    "UCf2L21tpe1P-Y4QjOXkCIvQ": "Crunchyroll FR", "UCguBmD8D2uN6Sn6Ch-cVk_g": "ADN",
    "UC_i8X3p8oZNaik8X513Zn1Q": "FilmsActu", "UC8vMj6Acc4t6TIqczqUjq7w": "Be tv",
}
# Mots permis avant le nom de l'œuvre dans le titre de la vidéo (« Bande-annonce VF : Dune ») : ceux de l'addon.
TRAILER_WORDS = set("bande annonce d trailer teaser vf vost vostfr fr officielle officiel nouvelle new la le les l fx "
                    "netflix disney prime video apple tv hbo max canal paramount".split())
# Le mot qui suit le nom de l'œuvre : un de ceux-là (ou une année, ou rien). Sinon c'est une autre œuvre de la même
# famille : « Jumanji : Next Level », « Godzilla x Kong », « Dune 2 », « Les Bisounours et les Cousinours ».
APRES_LE_NOM = set("bande ba trailer teaser vf vost vostfr officielle officiel nouvelle new saison season version en final finale "
                   "netflix disney prime apple hbo max canal paramount".split())
# Une annonce qui ne dit pas « bande-annonce » (Be tv : « C.B. STRIKE : SANG TROUBLE | dès le 23.03 sur Be tv »).
ANNONCE = r"\b(bande d? ?annonce|ba|trailer|teaser|nouvelle saison|des le \d+|a partir du|bientot|prochainement)\b"
# … et ce qui n'en est pas une, même sur une chaîne officielle.
PAS_UNE_ANNONCE = (r"\b(extrait|interview|making of|coulisses|clip|recap|resume|reaction|critique|replay|best of|concours|"
                   r"episode \d+|episodes? complets?)\b")
# Les trois sortes de bandes-annonces gardées, de la meilleure à la moins sûre (« l » dans le fichier) : la VF (rien),
# la VOSTFR (« vost », « VOST » dans le titre), et celle d'une chaîne officielle francophone qui ne dit pas sa langue
# (« fr » : en pratique une VF ou une VOSTFR, mais Be tv incruste ses sous-titres : YouTube ne le sait pas).
# En dernier, la VO (« vo ») : ni VF ni VOSTFR sur YouTube, la bande-annonce d'origine cherchée sous le titre d'origine
# (« Entre amies », film brésilien : « Minha Melhor Amiga | Trailer Oficial »). L'addon ne la donne que si TMDB n'a rien.
RANG_LANGUE = {None: 0, "vost": 1, "fr": 2, "vo": 3}
# Les mots d'une bande-annonce en VO, autour du nom de l'œuvre (« Official Trailer », « Trailer Oficial »).
MOTS_VO = {"official", "oficial", "trailer", "teaser"}
unites = 0


def norm(s: str) -> str:
    """Comme l'addon (worker/search.js) : minuscules, sans accents ni ponctuation, « & » = « and »."""
    s = unicodedata.normalize("NFD", (s or "").lower())
    s = "".join(c for c in s if not unicodedata.combining(c)).replace("&", " and ")
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def sous_titre_apres(titre: str, nom: str) -> bool:
    """Le nom de l'œuvre est suivi d'un sous-titre séparé (« C.B. STRIKE : SANG TROUBLE ») : le nom d'une saison."""
    t = "".join(c for c in unicodedata.normalize("NFD", titre.lower()) if not unicodedata.combining(c))
    mots = norm(nom).split()
    return bool(mots and re.search(r"\b" + r"\W+".join(map(re.escape, mots)) + r"\s*[:\-–|]\s*\w", t))


def convient(titre: str, nom: str, annee: int | None, serie: bool, officielle: bool | str = False, publiee: str = "",
             fin: int | None = None, vost: bool = False, sans_marque: bool = False, vo: bool = False) -> bool:
    """Le titre d'une vidéo est-il celui d'une bande-annonce VF de l'œuvre ? Les règles qu'avait l'addon (youtubeVf),
    resserrées après le premier passage :
    - le mot qui suit le nom de l'œuvre dit bande-annonce, VF, saison… (« Jumanji : Next Level » n'est pas « Jumanji ») ;
    - année du titre : celle du film (±1), ou entre la première et la dernière année de la série (fin ; None : encore
      diffusée) : le remake de Netflix n'est pas « Perdus dans l'espace » de 1965 ;
    - sans année dans le titre, la date de publication (publiee : « 2021-06-01… ») en tient lieu : à 2 ans près pour un
      film d'une chaîne officielle (officielle : True, ou « plateforme ») ; pendant sa diffusion pour une série qui dit sa
      saison, ou venue d'une plateforme.
    vost : la même chose pour une VOSTFR (« VOST » dans le titre) au lieu d'une VF.
    sans_marque : une annonce ni VF ni VOSTFR dans son titre, d'une chaîne officielle (officielle, obligatoire) : la
    langue n'est pas dite, mais une chaîne francophone ne publie que du français ; sa preuve de l'œuvre est la même, avec
    en plus pour une série le nom d'une saison après le sien (« : SANG TROUBLE ») et des initiales devant (« C.B. »).
    vo : une bande-annonce ni VF ni VOSTFR, nom (le titre d'origine) et preuves pareils ; sans année dans le titre, la
    date de publication suffit pour un film (à un an près), quelle que soit la chaîne."""
    t = norm(titre)
    want = f" {norm(nom)} "
    if vo:
        if est_vf(t) or est_vost(t) or not re.search(r"\b(bande d? ?annonce|trailer|teaser)\b", t) or want not in f" {t} ":
            return False
    elif sans_marque:
        if (est_vf(t) or est_vost(t) or not officielle or not re.search(ANNONCE, t) or re.search(PAS_UNE_ANNONCE, t)
                or want not in f" {t} "):
            return False
    elif ((not est_vost(t)) if vost else (not est_vf(t))) or (
            not re.search(r"\b(bande d? ?annonce|ba|trailer|teaser|nouvelle saison)\b", t) or want not in f" {t} "):
        return False
    suite = f" {t} "[f" {t} ".index(want) + len(want):].split()
    if (suite and suite[0] not in APRES_LE_NOM and not (vo and suite[0] in MOTS_VO) and not re.fullmatch(r"(?:19|20)\d\d", suite[0])
            and not (sans_marque and serie and sous_titre_apres(titre, nom))):
        return False
    if not annee:
        return True
    avant = f" {t} "[:f" {t} ".index(want)].split()
    if any(w not in TRAILER_WORDS and not (vo and w in MOTS_VO) and not (sans_marque and len(w) == 1) for w in avant):
        return False
    annees = [int(x) for x in re.findall(r"\b(?:19|20)\d\d\b", t)]
    mots_serie = bool(re.search(r"\b(saison|season|serie|series|episode)\b", t))
    if (re.search(r"\b(film|cinema|movie)\b", t) if serie else mots_serie):
        return False
    derniere = ((fin + 1) if fin else dt.date.today().year + 1) if serie else annee + 1
    if annees:
        if serie:
            return any(n == annee or (mots_serie and annee < n <= derniere) for n in annees)
        return any(abs(n - annee) <= 1 for n in annees)
    pub = int(publiee[:4]) if publiee[:4].isdigit() else None
    if pub is None:
        return False
    if serie:
        return annee - 2 <= pub <= derniere and (mots_serie or officielle == "plateforme")
    if vo:
        return annee - 1 <= pub <= annee + 1
    return bool(officielle) and annee - 2 <= pub <= annee + 2


def est_vf(t: str) -> bool:
    """Titre (déjà passé par norm) d'une vidéo en VF, pas en VOSTFR."""
    return bool(re.search(r"\bvf\b|version francaise", t)) and not re.search(r"\bvost", t)


def est_vost(t: str) -> bool:
    """Titre (déjà passé par norm) d'une vidéo en VOSTFR (VOST, VOSTFR, VOST FR)."""
    return bool(re.search(r"\bvost", t))


def rang(titre: str) -> int:
    """Une bande-annonce avant un teaser ou une annonce de saison."""
    t = norm(titre)
    return 0 if re.search(r"\b(bande d? ?annonce|trailer)\b", t) and not re.search(r"\bteaser\b", t) else 1


def yt(chemin: str, cout: int = 1, **params) -> dict:
    global unites
    unites += cout
    q = urllib.parse.urlencode({**params, "key": os.environ["YOUTUBE_API_KEY"]})
    with urllib.request.urlopen(f"{API}/{chemin}?{q}", timeout=30) as r:
        return json.load(r)


def videos_des_chaines() -> list[tuple[str, str, str, bool]]:
    """(id, titre, publiée le, officielle) de toutes les vidéos des CHAINES (la liste « uploads » de chacune)."""
    out = []
    for cid, nom in CHAINES.items():
        jeton, n = None, 0
        while unites < UNITES_MAX:
            p = {"part": "snippet", "playlistId": "UU" + cid[2:], "maxResults": 50}
            if jeton:
                p["pageToken"] = jeton
            d = None
            for essai in range(3):      # YouTube répond parfois 500 en passant : deux nouveaux essais
                try:
                    d = yt("playlistItems", **p)
                    break
                except urllib.error.HTTPError as e:
                    if e.code < 500 or essai == 2:
                        print(f"{nom} : erreur {e.code}", file=sys.stderr)
                        break
                    time.sleep(5 * (essai + 1))
            if d is None:
                break
            for it in d.get("items", []):
                s = it["snippet"]
                vid = (s.get("resourceId") or {}).get("videoId")
                if vid and s.get("title") not in ("Private video", "Deleted video"):
                    sorte = "plateforme" if cid in PLATEFORMES else cid not in REPRISES
                    out.append((vid, s["title"], s.get("publishedAt", ""), sorte))
                    n += 1
            jeton = d.get("nextPageToken")
            if not jeton:
                break
        print(f"{nom} : {n} vidéos")
    return out


class Index:
    """Vidéos VF et VOSTFR candidates, retrouvées par les mots de leur titre."""
    def __init__(self, videos):
        self.videos = [v for v in videos if est_vf(norm(v[1])) or est_vost(norm(v[1]))
                       or (len(v) > 3 and v[3] and re.search(ANNONCE, norm(v[1])))]
        self.par_mot = {}
        for i, v in enumerate(self.videos):
            titre = v[1]
            for w in set(norm(titre).split()):
                self.par_mot.setdefault(w, set()).add(i)

    def chercher(self, nom: str, annee: int | None, serie: bool, fin: int | None = None):
        mots = norm(nom).split()
        if not mots:
            return None
        ids = set.intersection(*[self.par_mot.get(w, set()) for w in mots])
        candidats = [self.videos[i] for i in ids]
        # La VF d'abord ; sans VF, la VOSTFR (rendue avec "vost" en 5e place). Dans chaque langue, la plus récente des
        # bandes-annonces (les teasers ensuite).
        for langue in (None, "vost", "fr"):
            bons = [v for v in candidats if convient(v[1], nom, annee, serie, v[3] if len(v) > 3 else False, v[2], fin,
                                                     vost=langue == "vost", sans_marque=langue == "fr")]
            bons.sort(key=lambda v: (rang(v[1]), -int(re.sub(r"\D", "", v[2])[:14] or 0)))
            if bons:
                return (*bons[0][:4], langue) if langue else bons[0]
        return None


def titres_des_rangees() -> list[dict]:
    """Les titres des rangées de l'addon, ceux de l'accueil d'abord : { cle, type, imdb, nom, annee }."""
    fichiers = sorted(glob.glob(str(ROOT / "addon" / "catalog" / "**" / "*.json"), recursive=True),
                      key=lambda f: (not Path(f).name.startswith("accueil-"), f))
    vus, out = set(), []
    for f in fichiers:
        try:
            metas = json.loads(Path(f).read_text(encoding="utf-8")).get("metas") or []
        except ValueError:
            continue
        for m in metas:
            cle = f"{m.get('type')}:{m.get('id')}"
            if cle in vus or not str(m.get("id", "")).startswith("tt") or m.get("type") not in ("movie", "series"):
                continue
            vus.add(cle)
            an = re.match(r"\d{4}", str(m.get("releaseInfo") or ""))
            out.append({"cle": cle, "type": m["type"], "imdb": m["id"], "nom": m.get("name") or "",
                        "annee": int(an.group()) if an else None})
    return out


def vf_tmdb(v: dict, france: bool = False) -> bool:
    """Vidéo TMDB qui est une bande-annonce (ou un teaser) VF sur YouTube : en français, pas VOST ; france : pas d'un
    autre pays (Québec), pour celles des saisons que l'addon reçoit telles quelles."""
    return (v.get("site") == "YouTube" and v.get("type") in ("Trailer", "Teaser") and v.get("iso_639_1") == "fr"
            and (not france or v.get("iso_3166_1") in (None, "", "FR"))
            and not re.search(r"\bVOST", v.get("name") or "", re.I))


def vf_des_saisons(tid: int, saisons: list) -> dict | None:
    """La bande-annonce VF qu'une série n'a que dans une saison ({ "k", "t" }, ou None) : la première saison qui en a
    une (la 1 si possible, pour ne rien dévoiler de la suite), une bande-annonce avant un teaser. Un appel par saison
    lue (SAISONS_LUES au plus, sans les épisodes spéciaux)."""
    nums = sorted(s.get("season_number") for s in saisons or [] if isinstance(s.get("season_number"), int)
                  and s["season_number"] >= 1)[:SAISONS_LUES]
    for n in nums:
        vids = [v for v in (tmdb(f"/tv/{tid}/season/{n}/videos", include_video_language="fr").get("results") or [])
                if vf_tmdb(v, france=True)]
        if vids:
            v = sorted(vids, key=lambda v: (v.get("type") != "Trailer", not v.get("official")))[0]
            return {"k": v["key"], "t": v.get("name") or ""}
    return None


def vf_chez_tmdb(t: dict, tmdb_ids: dict) -> tuple[bool, int | None, dict | None]:
    """(TMDB a-t-il une bande-annonce VF, pas VOST, sur YouTube ? l'addon la prend alors chez lui ; dernière année de
    diffusion d'une série terminée, None sinon ; pour une série sans VF, celle d'une de ses saisons, vf_des_saisons).
    La fiche avec ses vidéos, plus les vidéos des saisons d'une série sans VF."""
    tid = tmdb_ids.get(t["cle"])
    if not tid:
        r = tmdb(f"/find/{t['imdb']}", external_source="imdb_id")
        hit = (r.get("movie_results" if t["type"] == "movie" else "tv_results") or [{}])[0]
        tid = hit.get("id")
    if not tid:
        return False, None, None
    d = tmdb(f"/{'movie' if t['type'] == 'movie' else 'tv'}/{tid}", append_to_response="videos")
    vids = (d.get("videos") or {}).get("results") or []
    fin = None
    if t["type"] == "series" and d.get("status") in ("Ended", "Canceled") and (d.get("last_air_date") or "")[:4].isdigit():
        fin = int(d["last_air_date"][:4])
    vf = any(vf_tmdb(v) for v in vids)
    saison = vf_des_saisons(tid, d.get("seasons")) if t["type"] == "series" and not vf else None
    return vf, fin, saison


def hd(vid: str) -> bool:
    """YouTube n'a l'image « maxresdefault » que pour les vidéos d'au moins 720p."""
    try:
        req = urllib.request.Request(f"https://i.ytimg.com/vi/{vid}/maxresdefault.jpg", method="HEAD")
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status == 200
    except (urllib.error.URLError, TimeoutError):
        return False


def encore_en_ligne(ids: list[str]) -> set[str]:
    """Les vidéos qui existent encore, publiques et intégrables (videos.list, 50 par appel)."""
    ok = set()
    for i in range(0, len(ids), 50):
        d = yt("videos", part="status", id=",".join(ids[i:i + 50]), maxResults=50)
        ok |= {v["id"] for v in d.get("items", [])
               if v["status"].get("privacyStatus") == "public" and v["status"].get("embeddable", True)}
    return ok


def nom_d_origine(t: dict, tmdb_ids: dict) -> str:
    """Le titre d'origine d'un titre (chez TMDB), pour chercher sa VO ; son nom français à défaut."""
    tid = t.get("tmdb") or tmdb_ids.get(t["cle"])
    if not tid:
        r = tmdb(f"/find/{t['imdb']}", external_source="imdb_id")
        tid = ((r.get("movie_results" if t["type"] == "movie" else "tv_results") or [{}])[0]).get("id")
    d = tmdb(f"/{'movie' if t['type'] == 'movie' else 'tv'}/{tid}") if tid else {}
    return d.get("original_title") or d.get("original_name") or t["nom"]


def chercher_vo(t: dict, nom: str, fin: int | None) -> dict | None:
    """Une recherche YouTube de la bande-annonce en VO (« l »: « vo »), sous le titre d'origine ; None sinon."""
    serie = t["type"] == "series"
    q = f"{nom} {'series ' if serie else ''}trailer {t['annee'] or ''}".strip()
    d = yt("search", cout=0, part="snippet", q=q, type="video", maxResults=10)
    for it in d.get("items", []):
        titre = it["snippet"]["title"].replace("&#39;", "'").replace("&quot;", '"').replace("&amp;", "&")
        pub = it["snippet"].get("publishedAt", "")
        if any(convient(titre, n, t["annee"], serie, False, pub, fin, vo=True) for n in {nom, t["nom"]}):
            return {"k": it["id"]["videoId"], "t": titre, "l": "vo"}
    return None


def lire_ouvertes() -> dict:
    """La liste du serveur de l'addon ({ "titres": { "movie:tt…": jour } }) ; {} s'il ne répond pas."""
    try:
        req = urllib.request.Request(OUVERTES, headers={"User-Agent": "nuvio-assets"})
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.load(r)
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        print(f"fiches ouvertes : panne ({e})", file=sys.stderr)
        return {}


def titres_ouverts(ouvertes: dict, deja: set) -> list[dict]:
    """Les fiches ouvertes qui ne sont dans aucune rangée (deja) : { cle, type, imdb, nom, annee, tmdb }, nom et année
    chez TMDB (en français) ; un identifiant que TMDB ne connaît pas est laissé."""
    out = []
    for cle in list((ouvertes.get("titres") or {}))[:OUVERTES_MAX]:
        kind, _, imdb = cle.partition(":")
        if cle in deja or kind not in ("movie", "series") or not re.fullmatch(r"tt\d+", imdb):
            continue
        r = tmdb(f"/find/{imdb}", external_source="imdb_id")
        hit = (r.get("movie_results" if kind == "movie" else "tv_results") or [None])[0]
        if not hit or not hit.get("id"):
            continue
        an = re.match(r"\d{4}", str(hit.get("release_date") or hit.get("first_air_date") or ""))
        out.append({"cle": cle, "type": kind, "imdb": imdb, "nom": hit.get("title") or hit.get("name") or "",
                    "annee": int(an.group()) if an else None, "tmdb": hit["id"]})
    return out


def main() -> None:
    if not os.environ.get("YOUTUBE_API_KEY"):
        print("Pas de clé YouTube (YOUTUBE_API_KEY) : rien à faire.")
        return
    jour = dt.date.today()
    suivi = json.loads(SUIVI.read_text(encoding="utf-8")) if SUIVI.exists() else {}
    deja = json.loads(OUT.read_text(encoding="utf-8")).get("titres", {}) if OUT.exists() else {}
    vu_tmdb, cherche = suivi.setdefault("tmdb", {}), suivi.setdefault("cherche", {})
    code = 0

    # 1. Les titres, sans ceux qui ont déjà une VF chez TMDB.
    titres = titres_des_rangees()
    cache = json.loads(IMDB_CACHE.read_text(encoding="utf-8")) if IMDB_CACHE.exists() else {}
    tmdb_ids = {f"{k.split(':')[0]}:{v}": int(k.split(":")[1]) for k, v in cache.items()
                if isinstance(v, str) and v.startswith("tt") and k.split(":")[1].isdigit()}
    # Les fiches ouvertes d'abord : quelqu'un les regarde (« Entre amies », dans aucune rangée, restait sans rien).
    ouverts = titres_ouverts(lire_ouvertes(), {t["cle"] for t in titres})
    tmdb_ids.update({t["cle"]: t["tmdb"] for t in ouverts})
    titres = ouverts + titres
    print(f"fiches ouvertes hors des rangées : {len(ouverts)}")

    def a_revoir(t):
        x = vu_tmdb.get(t["cle"])
        # Une série lue avant la lecture des saisons (sans 4e case) : relue une fois.
        return (not x or len(x) < 3 or (t["type"] == "series" and not x[1] and len(x) < 4)
                or (dt.date.fromisoformat(x[0]) + dt.timedelta(days=REVOIR_TMDB * (3 if x[1] else 1))) <= jour)
    revoir = [t for t in titres if a_revoir(t)]
    saisons_vf = {}
    with ThreadPoolExecutor(8) as ex:
        for t, (vf, fin, saison) in zip(revoir, ex.map(lambda t: vf_chez_tmdb(t, tmdb_ids), revoir)):
            vu_tmdb[t["cle"]] = [jour.isoformat(), vf, fin] + ([1] if t["type"] == "series" else [])
            if saison:
                saisons_vf[t["cle"]] = saison
    a_trouver = [t for t in titres if not vu_tmdb[t["cle"]][1]]
    print(f"{len(titres)} titres, {len(revoir)} relus chez TMDB, {len(a_trouver)} sans VF chez TMDB")

    # 2. Les vidéos des chaînes officielles.
    trouves = {}
    try:
        index = Index(videos_des_chaines())
        for t in a_trouver:
            serie, fin = t["type"] == "series", vu_tmdb[t["cle"]][2] if len(vu_tmdb[t["cle"]]) > 2 else None
            # Le nom entier : sans son sous-titre, « La casa de papel : Le phénomène » prendrait celle de la série.
            v = index.chercher(t["nom"], t["annee"], serie, fin)
            if v:
                trouves[t["cle"]] = {"k": v[0], "t": v[1], **({"l": v[4]} if len(v) > 4 else {})}
        print(f"chaînes : {len(index.videos)} vidéos en VF ou VOSTFR, {len(trouves)} titres trouvés "
              f"(dont {sum(1 for v in trouves.values() if v.get('l'))} en VOSTFR, {unites} unités)")
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        print(f"chaînes YouTube : panne ({e})", file=sys.stderr)
        code = 1
    # La VF d'une saison chez TMDB, si les chaînes n'ont pas trouvé de VF pour toute la série (pas de recherche ensuite).
    for k, v in saisons_vf.items():
        if k not in trouves or trouves[k].get("l"):
            trouves[k] = v
    print(f"saisons TMDB : {len(saisons_vf)} séries avec une VF dans une saison")

    # 3. Recherches pour les titres encore sans VF, les plus en vue d'abord (aussi ceux qui n'ont qu'une VOSTFR : la VF
    # sort parfois après).
    faites = 0
    for t in a_trouver:
        if (faites >= RECHERCHES or (t["cle"] in trouves and not trouves[t["cle"]].get("l"))
                or (t["cle"] in deja and not deja[t["cle"]].get("l"))):
            continue
        c = cherche.get(t["cle"])
        if (c and dt.date.fromisoformat(c) + dt.timedelta(days=REVOIR_RECHERCHE) > jour
                and (c >= VOST_DEPUIS or t["cle"] in deja)):
            continue
        serie = t["type"] == "series"
        q = f"{t['nom']} {'série ' if serie else ''}bande annonce VF {t['annee'] or ''}".strip()
        try:
            d = yt("search", cout=0, part="snippet", q=q, type="video", maxResults=10, regionCode="FR", relevanceLanguage="fr")
        except urllib.error.HTTPError as e:
            print(f"recherche YouTube : erreur {e.code} (quota du jour ?)", file=sys.stderr)
            break
        faites += 1
        cherche[t["cle"]] = jour.isoformat()
        vost = fr = None
        for it in d.get("items", []):
            titre = it["snippet"]["title"].replace("&#39;", "'").replace("&quot;", '"').replace("&amp;", "&")
            cid = it["snippet"].get("channelId")
            officielle = "plateforme" if cid in PLATEFORMES else (cid in CHAINES and cid not in REPRISES)
            fin = vu_tmdb[t["cle"]][2] if len(vu_tmdb[t["cle"]]) > 2 else None
            args = (titre, t["nom"], t["annee"], serie, officielle, it["snippet"].get("publishedAt", ""), fin)
            if convient(*args):
                trouves[t["cle"]] = {"k": it["id"]["videoId"], "t": titre}
                vost = fr = None
                break
            if vost is None and convient(*args, vost=True):
                vost = {"k": it["id"]["videoId"], "t": titre, "l": "vost"}
            if fr is None and convient(*args, sans_marque=True):
                fr = {"k": it["id"]["videoId"], "t": titre, "l": "fr"}
        # Pas de VF : la première VOSTFR des résultats, sinon l'annonce d'une chaîne officielle sans langue dite, si les
        # chaînes n'en ont pas déjà donné une.
        if (vost or fr) and t["cle"] not in trouves:
            trouves[t["cle"]] = vost or fr
        # Ni VF ni VOSTFR nulle part (ni avant) : la VO, une recherche de plus, sous le titre d'origine.
        if t["cle"] not in trouves and t["cle"] not in deja and faites < RECHERCHES:
            fin = vu_tmdb[t["cle"]][2] if len(vu_tmdb[t["cle"]]) > 2 else None
            try:
                v = chercher_vo(t, nom_d_origine(t, tmdb_ids), fin)
            except urllib.error.HTTPError as e:
                print(f"recherche YouTube (VO) : erreur {e.code} (quota du jour ?)", file=sys.stderr)
                break
            except TMDBError as e:
                print(f"titre d'origine : {e}", file=sys.stderr)
                v = None
            faites += 1
            if v:
                trouves[t["cle"]] = v
    print(f"recherches : {faites}, {sum(1 for k in trouves if k in cherche and cherche[k] == jour.isoformat())} trouvées")

    # 4. Garder les anciennes encore en ligne, ajouter les nouvelles (avec leur définition).
    titres_vus = {t["cle"] for t in titres}
    garde = {k: v for k, v in deja.items() if k in titres_vus and not vu_tmdb.get(k, [0, False])[1]}
    try:
        en_ligne = encore_en_ligne(sorted({v["k"] for v in garde.values()}))
        garde = {k: v for k, v in garde.items() if v["k"] in en_ligne}
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        print(f"vérification des vidéos : panne ({e}), toutes gardées", file=sys.stderr)
    # Une moins bonne ne remplace jamais une meilleure encore en ligne (VF, VOSTFR, annonce sans langue dite : RANG_LANGUE).
    trouves = {k: v for k, v in trouves.items()
               if not (k in garde and RANG_LANGUE.get(v.get("l"), 2) > RANG_LANGUE.get(garde[k].get("l"), 2))}
    nouveaux = {k: v for k, v in trouves.items() if garde.get(k, {}).get("k") != v["k"]}
    with ThreadPoolExecutor(8) as ex:
        for (k, v), h in zip(nouveaux.items(), ex.map(lambda v: hd(v["k"]), nouveaux.values())):
            garde[k] = {**v, "hd": h}
    for k, v in trouves.items():
        garde.setdefault(k, {**v, "hd": True})

    OUT.write_text(json.dumps({"maj": jour.isoformat(), "source": "YouTube (API officielle)",
                               "titres": dict(sorted(garde.items()))}, ensure_ascii=False, separators=(",", ":")) + "\n",
                   encoding="utf-8")
    suivi["tmdb"] = {k: v for k, v in vu_tmdb.items() if k in titres_vus}
    suivi["cherche"] = {k: v for k, v in cherche.items() if k in titres_vus}
    SUIVI.write_text(json.dumps(suivi, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf-8")
    print(f"{len(garde)} titres avec une bande-annonce de YouTube, dont {sum(1 for v in garde.values() if v.get('l'))} "
          f"en VOSTFR ({unites} unités)")
    sys.exit(code)


if __name__ == "__main__":
    main()
