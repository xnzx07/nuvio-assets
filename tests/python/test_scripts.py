"""Tests des scripts de génération (scripts/*.py), sans réseau : python -m unittest discover -s tests/python

Pillow est nécessaire (scripts/make_assets.py, importé par update_addon.py) : pip install pillow.
"""
import contextlib
import datetime as dt
import gzip
import io
import json
import shutil
import struct
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"
sys.path.insert(0, str(SCRIPTS))

import build_imdb_ratings as ratings  # noqa: E402
import build_sans_vf as sansvf  # noqa: E402
import build_search_words as words  # noqa: E402
import update_addon as ua  # noqa: E402


def http_error(code: int) -> urllib.error.HTTPError:
    return urllib.error.HTTPError("https://api.themoviedb.org", code, "x", {}, io.BytesIO(b""))


class Reponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class TMDB(unittest.TestCase):
    def setUp(self):
        sleep = mock.patch.object(ua.time, "sleep")
        sleep.start()
        self.addCleanup(sleep.stop)

    def test_panne_leve_une_erreur_au_lieu_d_une_liste_vide(self):
        with mock.patch.object(ua.urllib.request, "urlopen", side_effect=urllib.error.URLError("hors ligne")) as op:
            with self.assertRaises(ua.TMDBError):
                ua.tmdb("/discover/movie")
        self.assertEqual(op.call_count, 5)

    def test_cle_refusee_arrete_tout_de_suite(self):
        with mock.patch.object(ua.urllib.request, "urlopen", side_effect=http_error(401)) as op:
            with self.assertRaises(ua.TMDBAuthError):
                ua.tmdb("/discover/movie")
        self.assertEqual(op.call_count, 1)

    def test_erreur_serveur_puis_reponse(self):
        effects = [http_error(503), Reponse(b'{"results": [1]}')]
        with mock.patch.object(ua.urllib.request, "urlopen", side_effect=effects):
            self.assertEqual(ua.tmdb("/x"), {"results": [1]})

    def test_titre_disparu_reste_vide(self):
        with mock.patch.object(ua.urllib.request, "urlopen", side_effect=http_error(404)):
            self.assertEqual(ua.tmdb("/movie/1"), {})


class SansVf(unittest.TestCase):
    def test_deux_non_d_affilee_pour_entrer_dans_la_liste(self):
        suivi = {}
        sansvf.noter(suivi, "tt1", 1, "non", "2026-11-01")
        self.assertEqual(sansvf.films_de(suivi), [])
        sansvf.noter(suivi, "tt1", 1, "non", "2026-11-03")
        self.assertEqual(sansvf.films_de(suivi), ["tt1"])

    def test_un_doute_retire_de_la_liste_et_repart_de_zero(self):
        suivi = {"tt1": {"id": 1, "e": "non", "j": "2026-09-01", "n": 2}}
        sansvf.noter(suivi, "tt1", 1, "doute", "2026-11-01")
        self.assertEqual(sansvf.films_de(suivi), [])
        sansvf.noter(suivi, "tt1", 1, "non", "2026-12-01")
        self.assertEqual(sansvf.films_de(suivi), [])

    def test_une_vf_ou_une_plateforme_retire_de_la_liste(self):
        for etat in ("vf", "plateforme"):
            suivi = {"tt1": {"id": 1, "e": "non", "j": "2026-09-01", "n": 2}}
            sansvf.noter(suivi, "tt1", 1, etat, "2026-11-01")
            self.assertEqual(sansvf.films_de(suivi), [])

    def test_a_revoir_confirmations_d_abord_et_jamais_un_film_en_vf(self):
        suivi = {
            "ttvf": {"id": 1, "e": "vf", "j": "2020-01-01", "n": 0},
            "ttdoute": {"id": 2, "e": "doute", "j": "2026-09-01", "n": 0},
            "ttconfirme": {"id": 3, "e": "non", "j": "2026-08-01", "n": 2},
            "ttdemain": {"id": 4, "e": "non", "j": "2026-10-31", "n": 1},
            "ttpret": {"id": 5, "e": "non", "j": "2026-10-30", "n": 1},
            "ttrecent": {"id": 6, "e": "non", "j": "2026-10-20", "n": 2},
        }
        self.assertEqual(sansvf.a_revoir(suivi, "2026-11-01"), ["ttpret", "ttconfirme", "ttdoute"])

    def test_plateforme_meme_en_location(self):
        self.assertTrue(sansvf.plateforme_en_france({"watch/providers": {"results": {"FR": {"rent": [{"provider_name": "Apple TV"}]}}}}))
        self.assertFalse(sansvf.plateforme_en_france({"watch/providers": {"results": {"US": {"rent": [{}]}}}}))
        self.assertFalse(sansvf.plateforme_en_france({}))

    def test_cle_interne_tiree_de_la_cle_tmdb(self):
        # La même que worker/index.js (triCle) : hachage de « tri:<clé TMDB> », 24 premiers caractères.
        with mock.patch.dict("os.environ", {"TMDB_API_KEY": "tmdb"}):
            self.assertEqual(sansvf.cle_interne(), "f23892de26192954577b5989")

    def test_avis_avec_un_en_tete_que_cloudflare_accepte(self):
        # Sans lui, Cloudflare répond 403 (erreur 1010) : le passage de nuit du 2 novembre 2026 a échoué ainsi.
        with mock.patch.dict("os.environ", {"TMDB_API_KEY": "tmdb"}), mock.patch.object(sansvf, "_json", return_value={}) as lire:
            sansvf.avis_addon("tt1")
        self.assertEqual(lire.call_args[0][0].get_header("User-agent"), sansvf.AGENT)

    def test_torrentio_lu_d_ici_puis_abandonne_apres_trois_refus(self):
        rendu = lambda texte: mock.Mock(stdout=texte)
        with mock.patch.object(sansvf, "torrentio_rates", 0), mock.patch.object(sansvf.subprocess, "run") as run:
            run.return_value = rendu('{"vf":false,"sources":22}\n')
            self.assertEqual(sansvf.lire_torrentio("tt1"), {"vf": False, "sources": 22})
            run.return_value = rendu("null\n")
            for _ in range(5):
                self.assertIsNone(sansvf.lire_torrentio("tt1"))
            self.assertEqual(run.call_count, 1 + sansvf.TORRENTIO_RATES_MAX)

    def test_la_lecture_de_torrentio_part_avec_la_demande(self):
        with mock.patch.dict("os.environ", {"TMDB_API_KEY": "tmdb"}), mock.patch.object(sansvf, "_json", return_value={}) as lire:
            sansvf.avis_addon("tt1", torrentio={"vf": False, "sources": 22})
            self.assertEqual(json.loads(lire.call_args[0][0].data), {"imdb": "tt1", "torrentio": {"vf": False, "sources": 22}})
            sansvf.avis_addon("tt1")
            self.assertEqual(json.loads(lire.call_args[0][0].data), {"imdb": "tt1"})

    NON = {"id": 1, "e": "non", "j": "2026-12-30", "n": 2, "a": 2010}

    def final(self, reponses, suivi=None, avant=(), final=None):
        """passer_final avec des réponses données par film ; les témoins répondent par « temoins », une par demande."""
        suivi, final = suivi or {t: dict(self.NON) for t in reponses if t != "temoins"}, final if final is not None else {}
        temoins, demandes = list(reponses.get("temoins", [])), []

        def avis(imdb, toutes):
            if imdb in sansvf.TEMOINS:
                return temoins.pop(0) if temoins else "vf"
            demandes.append((imdb, toutes))
            return reponses[imdb]
        with mock.patch.object(sansvf, "avis_final", side_effect=avis), contextlib.redirect_stdout(io.StringIO()):
            sansvf.passer_final(suivi, final, set(avant), "2027-01-01")
        return {t: x["e"] for t, x in final.items()}, demandes

    def test_sans_le_dernier_mot_un_film_n_est_jamais_marque(self):
        suivi = {t: dict(self.NON) for t in ("tt1", "tt2", "tt3", "tt4")}
        final = {"tt2": {"e": "non", "j": "2027-01-01"}, "tt3": {"e": "vf", "j": "2027-01-01"}}
        self.assertEqual(sansvf.films_marques(suivi, final, {"tt3", "tt4"}), ["tt2", "tt4"])

    def test_dernier_mot_une_vf_que_lumio_ou_streamfusion_annonce_seul_est_revue_chaque_mois(self):
        self.assertEqual(self.final({"tt1": "seul", "temoins": ["vf", "vf"]})[0], {"tt1": "seul"})
        suivi = {t: {**self.NON, "a": 2016, "n": 2} for t in ("ttseul", "ttrecent", "ttnon")}
        final = {"ttseul": {"e": "seul", "j": "2026-12-02"}, "ttrecent": {"e": "seul", "j": "2026-12-20"}, "ttnon": {"e": "non", "j": "2026-12-02"}}
        self.assertEqual(sansvf.films_marques(suivi, final, {"ttseul"}), ["ttnon"])
        self.assertEqual(sansvf.a_verifier(suivi, final, set(), "2027-01-01"), ["ttseul"])

    def test_aiosources_eteint_rien_n_est_demande_ni_note(self):
        self.assertEqual(self.final({"tt1": "non", "temoins": [None]}), ({}, []))

    def test_aiosources_eteint_en_route_le_lot_non_confirme_est_jete(self):
        films = {f"tt{i:02}": "non" for i in range(1, 16)}
        # témoin du départ et du premier lot bons, puis plus rien
        notes, demandes = self.final({**films, "temoins": ["vf", "vf", None]})
        self.assertEqual((len(notes), len(demandes)), (10, 15))

    def test_trois_silences_d_affilee_arretent(self):
        notes, demandes = self.final({**{f"tt{i}": None for i in range(1, 8)}})
        self.assertEqual((notes, len(demandes)), ({}, sansvf.FINAL_ABSENTS_MAX))

    def test_plafond_les_films_deja_marques_continuent_sans_debrideur(self):
        notes, demandes = self.final({"tt1": "plafond", "tt2": "non", "tt3": "vf"}, avant=["tt3"])
        self.assertEqual(notes, {"tt3": "vf"})
        self.assertEqual(demandes, [("tt1", True), ("tt3", False)])

    def test_dernier_mot_l_ordre_et_ceux_a_redemander(self):
        suivi = {"ttpremier": {**self.NON, "n": 1}, "ttmarque": dict(self.NON), "ttpret": dict(self.NON), "ttserie": {**self.NON, "s": 1},
                 "ttvf": {**self.NON, "e": "vf", "n": 0}, "ttfrais": dict(self.NON), "ttvieux": dict(self.NON)}
        final = {"ttfrais": {"e": "non", "j": "2026-12-01"}, "ttvieux": {"e": "non", "j": "2026-06-01"}}
        self.assertEqual(sansvf.a_verifier(suivi, final, {"ttmarque"}, "2027-01-01"), ["ttpret", "ttmarque", "ttpremier", "ttvieux"])

    def test_dernier_mot_ce_que_dit_l_addon(self):
        for rendu, attendu in (({"etat": "non"}, "non"), ({"etat": "absent"}, None), ({"plafond": True}, "plafond"), ({}, None)):
            with mock.patch.object(sansvf, "demander_avis", return_value=rendu) as d:
                self.assertEqual(sansvf.avis_final("tt1", True), attendu)
                self.assertEqual(d.call_args[0][0], {"imdb": "tt1", "final": "toutes"})
        with mock.patch.object(sansvf, "demander_avis", side_effect=TimeoutError), contextlib.redirect_stderr(io.StringIO()):
            self.assertIsNone(sansvf.avis_final("tt1", False))

    def test_plafond_atteint_rien_de_note(self):
        suivi = {}
        with mock.patch.object(sansvf, "avis_addon", return_value={"plafond": True}):
            self.assertFalse(sansvf.examiner_serie(suivi, "tt1", 1, {}, "2026-11-01"))
        self.assertEqual(suivi, {})

    def test_reponse_inconnue_vaut_doute(self):
        suivi = {}
        with mock.patch.object(sansvf, "avis_addon", return_value={"etat": "autre"}):
            sansvf.examiner_serie(suivi, "tt1", 1, {}, "2026-11-01")
        self.assertEqual(suivi["tt1"]["e"], "doute")


class CacheIMDb(unittest.TestCase):
    def setUp(self):
        patch = mock.patch.dict(ua.CACHE, {}, clear=True)
        patch.start()
        self.addCleanup(patch.stop)

    def test_echec_jamais_mis_en_cache(self):
        with mock.patch.object(ua, "tmdb", side_effect=ua.TMDBError("panne")):
            with self.assertRaises(ua.TMDBError):
                ua.imdb_id("movie", 1)
        self.assertNotIn("movie:1", ua.CACHE)

    def test_sans_imdb_garde_avec_la_date_puis_redemande(self):
        with mock.patch.object(ua, "tmdb", return_value={"imdb_id": None}) as t:
            self.assertIsNone(ua.imdb_id("movie", 2))
            self.assertEqual(ua.CACHE["movie:2"], f"?{ua.TODAY.isoformat()}")
            self.assertIsNone(ua.imdb_id("movie", 2))
            self.assertEqual(t.call_count, 1)   # moins de 7 jours : pas redemandé
        ua.CACHE["movie:2"] = f"?{(ua.TODAY - dt.timedelta(days=8)).isoformat()}"
        with mock.patch.object(ua, "tmdb", return_value={"imdb_id": "tt123"}):
            self.assertEqual(ua.imdb_id("movie", 2), "tt123")
        self.assertEqual(ua.CACHE["movie:2"], "tt123")

    def test_ancien_format_vide_redemande(self):
        ua.CACHE["series:3"] = ""
        with mock.patch.object(ua, "tmdb", return_value={"imdb_id": "tt9"}):
            self.assertEqual(ua.imdb_id("series", 3), "tt9")

    def test_identifiant_connu_sans_appel(self):
        ua.CACHE["movie:4"] = "tt4"
        with mock.patch.object(ua, "tmdb", side_effect=AssertionError("appel inutile")):
            self.assertEqual(ua.imdb_id("movie", 4), "tt4")


class Construction(unittest.TestCase):
    def test_selection_du_jour_sans_aucune_page(self):
        with mock.patch.object(ua, "tmdb", return_value={"total_pages": 0, "results": []}):
            self.assertEqual(ua.build({"type": "movie", "discover": {}, "rotateDaily": True}), [])


def page(path: Path, metas) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"metas": metas}), encoding="utf-8")


class Publication(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: shutil.rmtree(self.tmp, ignore_errors=True))
        self.catalog = self.tmp / "catalog"
        page(self.catalog / "movie/une.json", ["vieux"])
        page(self.catalog / "movie/une/skip=20.json", ["vieux2"])
        page(self.catalog / "movie/annees/genre=2024.json", ["2024"])
        page(self.catalog / "movie/annees/genre=2024&skip=20.json", ["2024b"])
        page(self.catalog / "movie/annees/genre=2023.json", ["2023"])
        page(self.catalog / "movie/disparue.json", ["x"])

    def read(self, rel):
        return json.loads((self.catalog / rel).read_text(encoding="utf-8"))["metas"]

    def test_liste_en_echec_garde_ses_pages_de_la_veille(self):
        kept = ua.publish_catalog({"movie/annees/genre=2023.json": ["neuf"], "movie/annees.json": []},
                                  [("movie", "une", None), ("movie", "annees", "2024")], self.catalog)
        self.assertEqual(kept, 4)
        self.assertEqual(self.read("movie/une.json"), ["vieux"])
        self.assertEqual(self.read("movie/une/skip=20.json"), ["vieux2"])
        self.assertEqual(self.read("movie/annees/genre=2024&skip=20.json"), ["2024b"])
        self.assertEqual(self.read("movie/annees/genre=2023.json"), ["neuf"])
        self.assertFalse((self.catalog / "movie/disparue.json").exists())
        self.assertFalse((self.tmp / "catalog.new").exists())
        self.assertFalse((self.tmp / "catalog.old").exists())


class Nuit(unittest.TestCase):
    """main() avec TMDB simulé, dans un dossier temporaire."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: shutil.rmtree(self.tmp, ignore_errors=True))
        addon = self.tmp / "addon"
        page(addon / "catalog/movie/accueil-top10.json", ["veille"])
        for p in (mock.patch.object(ua, "ADDON", addon), mock.patch.object(ua, "CACHE_FILE", self.tmp / "cache.json"),
                  mock.patch.object(ua, "KEY", "cle"), mock.patch.object(ua, "season_images", return_value="Saison"),
                  mock.patch.object(sys, "argv", ["update_addon.py", "halloween"]),
                  mock.patch.object(sys, "stdout", io.StringIO())):
            p.start()
            self.addCleanup(p.stop)
        self.addon = addon

    def test_panne_generale_rien_n_est_modifie(self):
        with mock.patch.object(ua, "build", side_effect=ua.TMDBError("panne")):
            with self.assertRaises(SystemExit) as e:
                ua.main()
        self.assertIn("Rien n'est modifié", str(e.exception.code))
        self.assertFalse((self.addon / "manifest.json").exists())
        self.assertTrue((self.addon / "catalog/movie/accueil-top10.json").exists())

    def test_cle_refusee_rien_n_est_modifie(self):
        with mock.patch.object(ua, "build", side_effect=ua.TMDBAuthError("401")):
            with self.assertRaises(SystemExit) as e:
                ua.main()
        self.assertNotEqual(e.exception.code, 0)
        self.assertFalse((self.addon / "manifest.json").exists())

    def test_quelques_echecs_ecrit_le_reste_et_sort_en_3(self):
        meta = {"_tmdb": 1, "id": "tt1", "type": "movie", "name": "Film"}

        def build(defn):
            if defn.get("id") == "accueil-top10":
                raise ua.TMDBError("panne")
            return [dict(meta)]

        with mock.patch.object(ua, "build", side_effect=build):
            with self.assertRaises(SystemExit) as e:
                ua.main()
        self.assertEqual(e.exception.code, ua.PARTIAL_EXIT)
        tendances = json.loads((self.addon / "catalog/movie/accueil-top10.json").read_text(encoding="utf-8"))
        self.assertEqual(tendances["metas"], ["veille"])
        state = json.loads((self.addon / "state.json").read_text(encoding="utf-8"))
        self.assertEqual(len(state["failed"]), 1)
        self.assertTrue((self.addon / "manifest.json").exists())


class ImagesDeSaison(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: shutil.rmtree(self.tmp, ignore_errors=True))
        sleep = mock.patch.object(ua.m.time, "sleep")
        sleep.start()
        self.addCleanup(sleep.stop)

    def test_image_injoignable_garde_celle_de_la_veille(self):
        card = self.tmp / "seasons" / "current.jpg"
        card.parent.mkdir()
        card.write_bytes(b"veille")
        with mock.patch.object(ua, "ROOT", self.tmp), mock.patch.object(sys, "stdout", io.StringIO()), \
             mock.patch.object(ua, "tmdb", return_value={}), \
             mock.patch.object(ua.m, "fetch", side_effect=urllib.error.URLError("hors ligne")):
            self.assertEqual(ua.season_images("a-laffiche"), "À l'affiche")
            self.assertEqual(ua.season_images("halloween"), "Spécial Halloween")
        self.assertEqual(card.read_bytes(), b"veille")

    def test_telechargement_reessaye(self):
        png = io.BytesIO()
        ua.m.Image.new("RGB", (2, 2)).save(png, "PNG")
        effects = [urllib.error.URLError("raté"), http_error(502), Reponse(png.getvalue())]
        with mock.patch.object(ua.m.urllib.request, "urlopen", side_effect=effects):
            self.assertEqual(ua.m.fetch.__wrapped__("/image.jpg").size, (2, 2))


class GardeFous(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: shutil.rmtree(self.tmp, ignore_errors=True))

    def test_vocabulaire_80_pour_cent_du_precedent(self):
        out = self.tmp / "search-words.json"
        out.write_text(json.dumps({f"m{i}": 1 for i in range(15000)}), encoding="utf-8")
        with mock.patch.object(words, "OUT", out):
            self.assertEqual(words.minimum_words(True), 12000)
            self.assertEqual(words.minimum_words(False), 1000)
            with mock.patch.object(words, "KEY", "cle"), \
                 mock.patch.object(words, "from_tmdb", return_value={f"m{i}": 1.0 for i in range(5000)}):
                with self.assertRaises(SystemExit):
                    words.main()
        self.assertEqual(len(json.loads(out.read_text(encoding="utf-8"))), 15000)

    def test_notes_imdb_minimum(self):
        out = self.tmp / "imdb-ratings.bin"
        out.write_bytes(struct.pack("<I", 340_000))
        with mock.patch.object(ratings, "OUT", out):
            with self.assertRaises(SystemExit):
                ratings.check(250_000)          # moins de 80 % du précédent
            ratings.check(300_000)
            out.unlink()
            with self.assertRaises(SystemExit):
                ratings.check(150_000)          # moins de 200 000
            ratings.check(210_000)

    def test_notes_imdb_sans_minimum_de_votes(self):
        # The Perfect Lie (7 votes, le 1er novembre 2026) : une note, même sur peu de votes. Les épisodes restent écartés.
        with gzip.open(self.tmp / "title.ratings.tsv.gz", "wt", encoding="utf-8") as f:
            f.write("tconst\taverageRating\tnumVotes\ntt0000007\t7.5\t7\ntt0000009\t8.0\t900\n")
        with gzip.open(self.tmp / "title.episode.tsv.gz", "wt", encoding="utf-8") as f:
            f.write("tconst\tparentTconst\tseasonNumber\tepisodeNumber\ntt0000009\ttt0000001\t1\t1\n")
        out = self.tmp / "imdb-ratings.bin"
        with mock.patch.object(ratings, "OUT", out), mock.patch.object(ratings, "ROOT", self.tmp), mock.patch.object(ratings, "check"):
            ratings.build(self.tmp)
        self.assertEqual(out.read_bytes(), struct.pack("<I", 1) + bytes([7, 75]))


if __name__ == "__main__":
    unittest.main()
