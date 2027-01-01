"""Les vieux films sans VF (data/sans-vf.json, lu par l'addon et le service d'affiches : « SANS VF » en noir et blanc).

Bad Genius (2017, thaïlandais) n'a pas de VF et n'en aura sans doute jamais, mais passait pour disponible : les sources
ne sont lues que pour les films récents. Une seule règle, car un film marqué à tort coûte plus cher qu'un film oublié :
un film n'entre dans la liste que si tout le dit, deux fois. Règle des films, d'après l'essai sur 200 films de 1920 à
2023 (2026-12-23 : 71 avec une trace de VF, 129 sans, dont beaucoup sortis en France à leur époque) :

1. Films de plus d'un an, de toutes les décennies : ceux qu'on a ouverts dans l'addon d'abord (/sans-vf/demandes), puis,
   à tour de rôle, le plus populaire de chaque décennie (la moitié des places va aux films depuis 2010).
2. La fiche TMDB seule écarte pour toujours (ecarter) : muet, concert, documentaire, court ; coproduction française ou
   parlée en français ; plateforme, sortie ou titre français connus. « L'Enfant du divorce » (1956) a pu être doublé à
   l'époque sans qu'aucune source d'aujourd'hui ne le sache.
3. L'avis de l'addon (/sans-vf/avis, worker/index.js) : au moins 5 sources chez Torrentio (lu d'ici, lire_torrentio ; à
   défaut par le serveur des affiches, souvent refusé), aucune en VF, et les trackers
   français, tous en marche, n'ont rien en VF. Eux seuls ne prouvent rien : ils ne gardent presque aucun vieux film.
4. Aucune preuve de doublage (scripts/preuve_vff.py : RS Doublage, Wikipédia, BnF), toutes en état de répondre.
5. « non » deux fois, à CONFIRMER_JOURS jours d'écart au moins. Relu tous les 30 jours jusqu'à ses 3 ans, puis tous les
   180 : une VF ou un doute le retire de la liste.
6. Le dernier mot (--final, sans-vf-final.yml) : AIOSources, puis Lumio, puis StreamFusion n'ont pas de VF non plus.
   AIOSources ne tourne pas toute la journée : cette vérification passe plusieurs fois par jour, et ne fait rien quand il
   ne répond pas. Sans ce dernier mot, un film n'entre jamais dans la liste. Il est écrit à part (data/sans-vf-final.json)
   et lu par la tournée suivante : deux tâches n'écrivent jamais le même fichier. Une VF chez Lumio ou StreamFusion
   seulement (« seul ») ne prouve rien : le film n'est pas marqué, et il est redemandé au bout de REVOIR_SEUL jours.
Une source en panne ne note rien : le film repassera la nuit suivante.

Corrections à la main (page « Titres sans VF » de l'admin de l'appli) : le secret facultatif SANSVF_CORRECTIONS_URL donne
{ "ids": [tt…] }, des titres qui ont une VF ; ils sortent de la liste et n'y reviennent pas.

Séries (règle d'avant, inchangée) : pas de plateforme en France, pas de preuve, puis Torrentio, Lumio et StreamFusion les
écartent toutes. Ces demandes passent par le compte AllDebrid de la personne : plafond à part (SANSVF_PLAFOND).

data/sans-vf.json : { "maj", "films": [tt…], "series": [tt…], "noms": { tt: « Titre (année) » } }.
data/sans-vf-suivi.json : { tt…: { "id", "e", "j", "n" } }, une ligne par titre : où en est chacun (e : état, j : dernier
examen, n : « non » d'affilée, s : série, a : année du film, t : son nom, p : la preuve). Exécuté chaque nuit par GitHub
Actions (secret TMDB_API_KEY, dont l'addon tire aussi la clé de /sans-vf/avis). Une panne ne change rien aux titres déjà
lus : le suivi est écrit avec ce qui a été lu.
"""
import datetime as dt
import hashlib
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import preuve_vff as preuves  # noqa: E402
from preuve_vff import preuve_vff  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "sans-vf.json"
SUIVI = ROOT / "data" / "sans-vf-suivi.json"
FINAL = ROOT / "data" / "sans-vf-final.json"   # { tt…: { "e": vf, seul, non ou doute, "j": jour } }
ADDON = "https://nuvio-assets.xnzxflix.workers.dev"
AGENT = "catalogue-fr-nuit"
TMDB = "https://api.themoviedb.org/3"
LANGUES = "en|ko|ja|zh|cn|th|hi|ta|te|ml|tr|es|pt|it|de|ru|fa|id|vi|tl|ar|sv|da|no|pl|nl"   # séries
VOTES_MIN = 30           # séries
PAGES_MAX = 15           # séries
AVIS_MAX = 40            # séries examinées par nuit
SERIES_MIN = 12          # dont, au moins, des nouvelles
VOTES_FILMS = 10
PAGES_FILMS = 100        # par décennie
DECENNIES = range(1930, 2100, 10)   # avant : le muet
RECENTES, PART_RECENTES = 2010, 4   # à chaque tour, 4 films de chaque décennie depuis 2010, un des autres : la moitié
BUDGET_S = 25 * 60       # les films, par nuit
FILMS_AVIS_MAX = 300     # avis demandés à l'addon par nuit : Torrentio est lu par le même relais que les affiches
PAUSE_AVIS_S = 2
PAUSE_TRACKERS_S = 6     # plus vite, un tracker sur quatre ne répond plus (essai du 2026-12-23)
PANNES_MAX = 8           # d'affilée : la nuit s'arrête là
TORRENTIO_RATES_MAX = 3  # d'affilée, lus d'ici : cette machine est refusée
CONFIRMER_JOURS = 2
REVOIR_DOUTE = 30
REVOIR_NON = 60
REVOIR_JEUNE, REVOIR_VIEUX, JEUNE_ANS = 30, 180, 3
FINAL_BUDGET_S = 15 * 60
REVOIR_SEUL = 30
ETATS_FINAL = ("vf", "seul", "non", "doute")
FINAL_LOT = 10           # réponses gardées seulement si un film témoin est encore vu en VF juste après
FINAL_ABSENTS_MAX = 3    # d'affilée : AIOSources est parti
TEMOINS = ("tt1375666", "tt0133093", "tt0816692", "tt0172495", "tt0120737", "tt0109830")   # leur VF ne fait aucun doute
MOTS_HORS = ("silent film", "silent movie", "concert", "live concert", "stand-up comedy")
# Entrés avec l'ancienne règle (trois sources, deux fois) : une sortie ou un titre français ne suffit pas à les retirer
# (Stalker, Bad Genius), une plateforme, une preuve ou une VF si.
ANCIENS = {"tt0076749", "tt0079944", "tt1187043", "tt3303730", "tt34490115", "tt4844288", "tt6788942", "tt8378126"}


def _json(req, essais=3):
    for essai in range(essais):
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                return json.load(r)
        except (urllib.error.URLError, TimeoutError, ValueError):
            if essai == essais - 1:
                raise
            time.sleep(2 * (essai + 1))


def tmdb(chemin, **params):
    params["api_key"] = os.environ["TMDB_API_KEY"]
    return _json(f"{TMDB}{chemin}?{urllib.parse.urlencode(params)}")


def cle_interne():
    """La clé des appels internes de l'addon (worker/index.js : triCle), tirée de la clé TMDB."""
    return hashlib.sha256(f"tri:{os.environ['TMDB_API_KEY']}".encode()).hexdigest()[:24]


torrentio_rates = 0   # lectures ratées d'affilée


def lire_torrentio(imdb):
    """{ "vf", "sources" } chez Torrentio, lu de cette machine ; None : pas lu, l'addon demandera au serveur des affiches.
    Du 28 au 31 décembre 2026, Torrentio refusait ce serveur toute la journée : la tournée s'arrêtait après 8 films. Refusé
    ici aussi TORRENTIO_RATES_MAX fois de suite : plus rien n'est demandé de la nuit."""
    global torrentio_rates
    if torrentio_rates >= TORRENTIO_RATES_MAX:
        return None
    try:
        r = subprocess.run(["node", str(ROOT / "scripts" / "lire-torrentio.mjs"), imdb], capture_output=True, text=True, timeout=30, check=True)
        lu = json.loads(r.stdout)
    except (OSError, subprocess.SubprocessError, ValueError) as e:
        print(f"Torrentio pas lu pour {imdb} : {type(e).__name__}", file=sys.stderr)
        lu = None
    torrentio_rates = 0 if lu else torrentio_rates + 1
    if torrentio_rates == TORRENTIO_RATES_MAX:
        print("Torrentio refuse cette machine : la suite passe par le serveur des affiches.", file=sys.stderr)
    return lu


def avis_addon(imdb, serie=False, torrentio=None):
    """L'avis de l'addon. Série : seulement si l'addon dit l'avoir jugée comme une série (type renvoyé) ; une version de
    l'addon qui ne connaît pas encore les séries l'aurait jugée comme un film : « doute »."""
    corps = {"imdb": imdb, **({"type": "series"} if serie else {}), **({"torrentio": torrentio} if torrentio else {})}
    avis = demander_avis(corps)
    if serie and avis.get("type") != "series" and not avis.get("plafond"):
        return {"etat": "doute"}
    return avis


def demander_avis(corps):
    req = urllib.request.Request(f"{ADDON}/sans-vf/avis", data=json.dumps(corps).encode(), method="POST",
                                 # Sans lui, Cloudflare répond 403 (erreur 1010) à l'en-tête par défaut de Python-urllib.
                                 headers={"Content-Type": "application/json", "x-tri": cle_interne(), "User-Agent": AGENT})
    return _json(req, essais=1)


def demandes():
    """Les vieux films ouverts dans l'addon : [{ "imdb", "tmdb" }], ou [] (addon en panne ou pas encore à jour)."""
    req = urllib.request.Request(f"{ADDON}/sans-vf/demandes", data=b"{}", method="POST",
                                 headers={"Content-Type": "application/json", "x-tri": cle_interne(), "User-Agent": AGENT})
    try:
        return _json(req, essais=1).get("films") or []
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        print(f"Demandes pas lues : {e}", file=sys.stderr)
        return []


def corrections():
    """Les titres notés « La VF existe » à la main : un ensemble de tt…, ou None (pas réglé, ou pas lu)."""
    url = os.environ.get("SANSVF_CORRECTIONS_URL", "").strip()
    if not url:
        return None
    try:
        ids = _json(urllib.request.Request(url, headers={"User-Agent": AGENT}), essais=2)["ids"]
        return {t for t in ids if isinstance(t, str) and t.startswith("tt")}
    except (urllib.error.URLError, TimeoutError, ValueError, KeyError, TypeError) as e:
        print(f"Corrections pas lues : {type(e).__name__}", file=sys.stderr)   # sans l'adresse : journal public
        return None


def corriger(suivi, ids, jour):
    """Applique les corrections ; un titre qu'on a retiré des corrections sera examiné de nouveau."""
    if ids is None:
        return
    for t in [t for t, x in suivi.items() if x.get("p") == "main" and t not in ids]:
        del suivi[t]
    for t in ids:
        if suivi.get(t, {}).get("p") != "main":
            noter(suivi, t, suivi.get(t, {}).get("id", 0), "vf", jour, "main")


def jours_depuis(j, jour):
    return (dt.date.fromisoformat(jour) - dt.date.fromisoformat(j)).days


def delai_revoir(x, jour, defaut):
    if not x.get("a"):
        return defaut
    return REVOIR_JEUNE if int(jour[:4]) - x["a"] < JEUNE_ANS else REVOIR_VIEUX


def a_revoir(suivi, jour, serie=None):
    """Les titres déjà suivis dont le prochain examen est arrivé, les confirmations d'abord. Jamais un titre en VF, ni un
    film écarté par sa fiche. serie : les séries seulement (True), les films seulement (False)."""
    def ecart(x):
        return jours_depuis(x["j"], jour)

    def delai(x, defaut):
        return delai_revoir(x, jour, defaut)

    lus = [(t, x) for t, x in suivi.items() if serie is None or bool(x.get("s")) == serie]
    confirmer = [t for t, x in lus if x["e"] == "non" and x["n"] == 1 and ecart(x) >= CONFIRMER_JOURS]
    non = [t for t, x in lus if x["e"] == "non" and x["n"] >= 2 and ecart(x) >= delai(x, REVOIR_NON)]
    # La plateforme d'un film dit qu'il est sorti en France : écarté pour toujours. Celle d'une série peut n'avoir que sa VO.
    doute = [t for t, x in lus if (x["e"] == "doute" or (x["e"] == "plateforme" and x.get("s"))) and ecart(x) >= delai(x, REVOIR_DOUTE)]
    return confirmer + non + doute


def noter(suivi, imdb, tmdb_id, etat, jour, preuve=None, serie=False, annee=None, nom=None):
    """L'état d'un titre après son examen. Un « non » ne compte que s'il suit un autre « non ». preuve : la source qui a
    prouvé la VF (preuve_vff.py : rsdoublage, wikipedia, bnf ; main : corrigé à la main). serie : une série (« s »).
    annee, nom : gardés tant que le titre peut encore changer d'état."""
    avant = suivi.get(imdb, {})
    n = avant.get("n", 0) + 1 if etat == "non" and avant.get("e") == "non" else 1 if etat == "non" else 0
    suivi[imdb] = {"id": tmdb_id, "e": etat, "j": jour, "n": n, **({"p": preuve} if preuve else {}),
                   **({"s": 1} if serie or avant.get("s") else {}),
                   **({"a": annee} if annee and etat in ("non", "doute") else {}),
                   **({"t": nom} if nom and etat == "non" else {})}


def films_de(suivi, series=False):
    """La liste : deux « non » d'affilée, rien d'autre. series : les séries, sinon les films."""
    return sorted(t for t, x in suivi.items() if x["e"] == "non" and x["n"] >= 2 and bool(x.get("s")) == series)


def films_marques(suivi, final, avant):
    """Les films à marquer : deux « non » d'affilée, et le dernier mot les confirme. avant : ceux déjà marqués, qui le
    restent tant que le dernier mot n'a pas été demandé (ils l'ont été avant qu'il existe)."""
    return [t for t in films_de(suivi) if (final[t]["e"] == "non" if t in final else t in avant)]


def a_verifier(suivi, final, avant, jour):
    """Les films qui attendent le dernier mot : ceux qui n'ont plus que lui à passer, puis ceux marqués sans lui, puis ceux
    à leur premier « non », et enfin ceux dont le dernier mot a vieilli."""
    films = {t: x for t, x in suivi.items() if x["e"] == "non" and not x.get("s")}
    def perime(t, x):
        delai = REVOIR_SEUL if final[t]["e"] == "seul" else delai_revoir(x, jour, REVOIR_NON)
        return jours_depuis(final[t]["j"], jour) >= delai

    vieux = [t for t, x in films.items() if t in final and perime(t, x)]
    return sorted((t for t in films if t not in final),
                  key=lambda t: (films[t]["n"] < 2, t in avant, films[t]["j"], t)) + sorted(vieux, key=lambda t: final[t]["j"])


def avis_final(imdb, toutes):
    """« vf », « seul » (Lumio ou StreamFusion, sans personne d'autre), « non », « doute », « plafond » (Lumio et StreamFusion : la suite demain), ou None : AIOSources n'a pas répondu."""
    try:
        avis = demander_avis({"imdb": imdb, "final": "toutes" if toutes else "aio"})
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        print(f"Dernier mot pas lu pour {imdb} : {type(e).__name__}", file=sys.stderr)
        return None
    if avis.get("plafond"):
        return "plafond"
    return avis.get("etat") if avis.get("etat") in ETATS_FINAL else None


def passer_final(suivi, final, avant, jour):
    """Le dernier mot pour les films qui l'attendent. Une machine qui s'éteint, ou une base vide, répond « rien en français »
    avant de ne plus répondre : un lot n'est gardé que si un film témoin est encore vu en VF après lui."""
    films = a_verifier(suivi, final, avant, jour)
    if not films:
        print("Dernier mot : aucun film ne l'attend.")
        return
    rang = 0

    def temoin():
        nonlocal rang
        rang += 1
        return avis_final(TEMOINS[rang % len(TEMOINS)], False) == "vf"

    if not temoin():
        print(f"AIOSources ne répond pas : {len(films)} films attendent la prochaine fois.")
        return
    fin, lot, absents, plafond, gardes = time.monotonic() + FINAL_BUDGET_S, {}, 0, False, 0
    for imdb in films:
        if time.monotonic() > fin or absents >= FINAL_ABSENTS_MAX:
            break
        toutes = imdb not in avant   # un film déjà marqué n'use pas le plafond des nouveaux
        if toutes and plafond:
            continue
        etat = avis_final(imdb, toutes)
        absents = absents + 1 if etat is None else 0
        plafond = plafond or etat == "plafond"
        if etat in ETATS_FINAL:
            lot[imdb] = {"e": etat, "j": jour}
        if len(lot) >= FINAL_LOT:
            if not temoin():
                lot = {}
                break
            final.update(lot)
            gardes, lot = gardes + len(lot), {}
    if lot and temoin():
        final.update(lot)
        gardes += len(lot)
    vf = sum(final[t]["e"] == "vf" for t in films if t in final and final[t]["j"] == jour)
    seuls = sum(final[t]["e"] == "seul" for t in films if t in final and final[t]["j"] == jour)
    print(f"Dernier mot : {gardes} films vérifiés sur {len(films)}, {vf} avec une VF, {seuls} à revoir dans un mois.")


def plateforme_en_france(fiche):
    fr = (fiche.get("watch/providers") or {}).get("results", {}).get("FR") or {}
    return any(fr.get(k) for k in ("flatrate", "free", "ads", "rent", "buy"))


def _norm(x):
    return preuves.norm(x) or (x or "").strip().lower()


def ecarter(fiche, imdb=""):
    """Ce que la fiche TMDB d'un film suffit à dire : « hors » (muet, concert…), « plateforme », « france » (il est sorti
    en France, une VF a pu exister), ou None : à examiner."""
    if plateforme_en_france(fiche):
        return "plateforme"
    if imdb in ANCIENS:
        return None
    mots = {(k.get("name") or "").lower() for k in (fiche.get("keywords") or {}).get("keywords") or []}
    duree = fiche.get("runtime") or 0
    if (any(g.get("id") == 99 for g in fiche.get("genres") or []) or mots & set(MOTS_HORS) or 0 < duree < 40
            or (fiche.get("release_date") or "0")[:4] < str(DECENNIES[0])):
        return "hors"
    if (fiche.get("original_language") == "fr" or any(c.get("iso_3166_1") == "FR" for c in fiche.get("production_countries") or [])
            or any(c.get("iso_639_1") == "fr" for c in fiche.get("spoken_languages") or [])):
        return "france"
    if any(r.get("iso_3166_1") == "FR" and r.get("release_dates") for r in (fiche.get("release_dates") or {}).get("results") or []):
        return "france"
    traductions = (fiche.get("translations") or {}).get("translations") or []
    connus = {_norm(fiche.get("original_title"))} | {_norm((t.get("data") or {}).get("title")) for t in traductions if t.get("iso_639_1") == "en"}
    francais = [(t.get("data") or {}).get("title") for t in traductions if t.get("iso_639_1") == "fr"]
    autres = (fiche.get("alternative_titles") or {}).get("titles") or []
    francais += [t.get("title") for t in autres if t.get("iso_3166_1") == "FR"]
    connus |= {_norm(t.get("title")) for t in autres if t.get("iso_3166_1") in ("US", "GB")}
    return "france" if any(t and _norm(t) not in connus for t in francais) else None


def _decouvrir(chemin, vus, pages, garder=lambda it: True, **params):
    for page in range(1, pages + 1):
        d = tmdb(chemin, sort_by="popularity.desc", page=page, **params)
        for it in d.get("results", []):
            if it["id"] not in vus and garder(it):
                yield it["id"]
        if page >= d.get("total_pages", 0):
            return


def nouveaux(suivi, jour):
    """Les séries pas encore suivies, de la plus populaire à la moins populaire (itérateur : lues au fur et à mesure)."""
    vus = {x["id"] for x in suivi.values() if x.get("s")}
    return _decouvrir("/discover/tv", vus, PAGES_MAX, with_original_language=LANGUES,
                      **{"vote_count.gte": VOTES_MIN, "first_air_date.lte": _il_y_a_un_an(jour)})


def _il_y_a_un_an(jour):
    return (dt.date.fromisoformat(jour) - dt.timedelta(days=365)).isoformat()


def nouveaux_films(suivi, jour):
    """Les films pas encore suivis, chaque décennie à tour de rôle (PART_RECENTES) ; la première change chaque nuit."""
    limite = _il_y_a_un_an(jour)
    vus = {x["id"] for x in suivi.values() if not x.get("s")}
    files = [(PART_RECENTES if d >= RECENTES else 1, _decouvrir("/discover/movie", vus, PAGES_FILMS, lambda it: it.get("original_language") != "fr", without_genres=99,
                        **{"vote_count.gte": VOTES_FILMS, "with_runtime.gte": 40, "primary_release_date.gte": f"{d}-01-01",
                           "primary_release_date.lte": min(limite, f"{d + 9}-12-31")}))
             for d in DECENNIES if f"{d}-01-01" <= limite]
    debut = dt.date.fromisoformat(jour).toordinal() % len(files)
    files = files[debut:] + files[:debut]
    while files:
        for file in list(files):
            for _ in range(file[0]):
                film = next(file[1], None)
                if film is None:
                    files.remove(file)
                    break
                yield film


def examiner_serie(suivi, imdb, tmdb_id, fiche, jour):
    """Une série examinée. False : le plafond de la nuit est atteint, rien n'a été noté."""
    if plateforme_en_france(fiche):
        noter(suivi, imdb, tmdb_id, "plateforme", jour, serie=True)
        return True
    # Une VF de France prouvée ailleurs (RS Doublage, Wikipédia) : « vf » pour toujours, sans appel au débrideur.
    preuve = preuve_vff(fiche, True)
    if preuve:
        noter(suivi, imdb, tmdb_id, "vf", jour, preuve, serie=True)
        return True
    avis = avis_addon(imdb, True)
    if avis.get("plafond"):
        return False
    noter(suivi, imdb, tmdb_id, avis.get("etat") if avis.get("etat") in ("non", "vf") else "doute", jour, serie=True)
    return True


def examiner_film(suivi, imdb, tmdb_id, fiche, jour):
    """Un film examiné : « fiche » (écarté sans rien demander), « avis » (l'addon a répondu) ou « panne » (rien de noté)."""
    ecarte = ecarter(fiche, imdb)
    if ecarte:
        noter(suivi, imdb, tmdb_id, ecarte, jour)
        return "fiche"
    annee = int((fiche.get("release_date") or "0")[:4] or 0)
    titre = fiche.get("title") or fiche.get("original_title") or imdb
    try:
        avis = avis_addon(imdb, torrentio=lire_torrentio(imdb))
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        print(f"Avis pas lu pour {imdb} : {e}", file=sys.stderr)
        time.sleep(PAUSE_AVIS_S)
        return "panne"
    time.sleep(PAUSE_TRACKERS_S if avis.get("lent") else PAUSE_AVIS_S)
    etat, preuve = avis.get("etat"), None
    if etat not in ("vf", "non", "doute"):   # « panne », plafond : rien de sûr
        return "panne"
    if etat == "non":
        ratees = len(preuves.PANNES)
        preuve = preuve_vff(fiche)
        if preuve:
            etat = "vf"
        elif len(preuves.PANNES) > ratees:
            return "panne"
    noter(suivi, imdb, tmdb_id, etat, jour, preuve, annee=annee, nom=f"{titre} ({annee})" if annee else titre)
    return "avis"


def fiche_de(tmdb_id, serie=False):
    """La fiche TMDB, {} si le titre n'y est plus."""
    # En français : RS Doublage range les films par leur titre français (preuve_vff).
    plus = "" if serie else ",release_dates,translations,alternative_titles,keywords"
    try:
        return tmdb(f"/{'tv' if serie else 'movie'}/{tmdb_id}", language="fr-FR",
                    append_to_response="external_ids,watch/providers,credits" + plus)
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
        return {}


def passer_series(suivi, jour):
    appels = 0
    for imdb in a_revoir(suivi, jour, serie=True):
        if appels >= AVIS_MAX - SERIES_MIN:
            break
        appels += 1
        fiche = fiche_de(suivi[imdb]["id"], True)
        if not fiche:
            noter(suivi, imdb, suivi[imdb]["id"], "doute", jour)
        elif not examiner_serie(suivi, imdb, suivi[imdb]["id"], fiche, jour):
            return
    for tmdb_id in nouveaux(suivi, jour):
        if appels >= AVIS_MAX:
            return
        fiche = fiche_de(tmdb_id, True)
        imdb = (fiche.get("external_ids") or {}).get("imdb_id")
        if not imdb:
            continue
        appels += 1
        if not examiner_serie(suivi, imdb, tmdb_id, fiche, jour):
            return


def films_a_lire(suivi, jour):
    """(tt… ou None, numéro TMDB) : à revoir, puis ouverts dans l'addon, puis les nouveaux."""
    for imdb in a_revoir(suivi, jour, serie=False):
        yield imdb, suivi[imdb]["id"]
    for d in demandes():
        if d.get("imdb") and d.get("tmdb") and d["imdb"] not in suivi:
            yield d["imdb"], d["tmdb"]
    for tmdb_id in nouveaux_films(suivi, jour):
        yield None, tmdb_id


def passer_films(suivi, jour):
    """Les films de la nuit, jusqu'au bout du temps ou des avis. ValueError : trop de pannes d'affilée."""
    fin, bilan, daffilee = time.monotonic() + BUDGET_S, {"fiche": 0, "avis": 0, "panne": 0}, 0
    for imdb, tmdb_id in films_a_lire(suivi, jour):
        if time.monotonic() > fin or bilan["avis"] + bilan["panne"] >= FILMS_AVIS_MAX:
            break
        fiche = fiche_de(tmdb_id)
        connu, imdb = imdb, imdb or (fiche.get("external_ids") or {}).get("imdb_id")
        if not imdb or (not connu and imdb in suivi):
            continue
        if not fiche:
            noter(suivi, imdb, tmdb_id, "hors", jour)
            continue
        r = examiner_film(suivi, imdb, tmdb_id, fiche, jour)
        bilan[r] += 1
        if r != "fiche":
            daffilee = daffilee + 1 if r == "panne" else 0
        if daffilee >= PANNES_MAX:
            raise ValueError(f"{daffilee} films d'affilée sans réponse des sources")
    print(f"Films : {bilan['fiche']} écartés par leur fiche, {bilan['avis']} examinés, {bilan['panne']} en panne.")


def ecrire_suivi(suivi, fichier=None):
    """Une ligne par titre : des dizaines de milliers à terme, et une nuit ne change que les siennes."""
    lignes = [f"{json.dumps(t)}: {json.dumps(suivi[t], ensure_ascii=False, sort_keys=True)}" for t in sorted(suivi)]
    (fichier or SUIVI).write_text("{\n" + ",\n".join(lignes) + "\n}\n", encoding="utf-8")


def lire(fichier):
    return json.loads(fichier.read_text(encoding="utf-8")) if fichier.exists() else {}


def main_final():
    jour = dt.date.today().isoformat()
    suivi, final, avant = lire(SUIVI), lire(FINAL), set(lire(OUT).get("films", []))
    deja = dict(final)
    passer_final(suivi, final, avant, jour)
    if final != deja:
        ecrire_suivi(final, FINAL)
    return 0


def main():
    jour = dt.date.today().isoformat()
    suivi, final = lire(SUIVI), lire(FINAL)
    code = 0
    preuves.ATTENTES_429 = (3, 20, 60)
    corriges = corrections()
    corriger(suivi, corriges, jour)
    # une VF trouvée au dernier mot est une VF, pour toujours
    for t, x in final.items():
        if x["e"] == "vf" and suivi.get(t, {}).get("e") == "non":
            noter(suivi, t, suivi[t]["id"], "vf", jour, "sources")
    for passer in (passer_series, passer_films):
        try:
            passer(suivi, jour)
        except (urllib.error.URLError, TimeoutError, ValueError) as e:
            print(f"Panne, le reste attendra demain : {e}", file=sys.stderr)
            code = 1
    ecrire_suivi(suivi)
    avant = lire(OUT)
    films, series = films_marques(suivi, final, set(avant.get("films", []))), films_de(suivi, series=True)
    noms = {t: suivi[t]["t"] for t in films + series if suivi[t].get("t")}
    if films != avant.get("films") or series != avant.get("series", []) or noms != avant.get("noms", {}):
        OUT.write_text(json.dumps({"maj": jour, "films": films, "series": series, "noms": noms}, indent=0, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(suivi)} titres suivis, {len(films)} films et {len(series)} séries sans VF.")
    return code


if __name__ == "__main__":
    sys.exit(main_final() if "--final" in sys.argv[1:] else main())
