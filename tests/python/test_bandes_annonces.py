"""Bandes-annonces VF (scripts/build_bandes_annonces.py), sans réseau : python -m unittest discover -s tests/python"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))

import build_bandes_annonces as ba  # noqa: E402


class Convient(unittest.TestCase):
    def test_vf_seulement(self):
        self.assertTrue(ba.convient("HEAT - Bande Annonce Officielle (VF) - Al Pacino", "Heat", 1995, False, True, "1996-01-01"))
        # Remise en ligne bien après la sortie, sans année : pas sûr (la recherche, qui exige l'année, prend le relais).
        self.assertFalse(ba.convient("HEAT - Bande Annonce Officielle (VF) - Al Pacino", "Heat", 1995, False, True, "2012-05-01"))
        self.assertFalse(ba.convient("Heat - Bande-annonce originale de 1995 (VOSTFR)", "Heat", 1995, False))
        self.assertFalse(ba.convient("Heat (1995)(Film complet)(VFQ)", "Heat", 1995, False))
        self.assertFalse(ba.convient("Dune - Extrait VF", "Dune", None, False))     # pas une bande-annonce

    def test_nomme_l_oeuvre_et_rien_devant(self):
        self.assertTrue(ba.convient("Bande-annonce VF : Dune 2021", "Dune", 2021, False))
        self.assertFalse(ba.convient("Le Retour de Dune - Bande-annonce VF 2021", "Dune", 2021, False))
        self.assertFalse(ba.convient("Dunes - Bande-annonce VF 2021", "Dune", 2021, False))

    def test_annee(self):
        self.assertTrue(ba.convient("Dune Bande Annonce VF (2020)", "Dune", 2021, False))     # ±1 an
        self.assertFalse(ba.convient("Dune Bande Annonce VF (1984)", "Dune", 2021, False))
        self.assertFalse(ba.convient("Dune Bande Annonce VF", "Dune", 2021, False))           # pas d'année : pas sûr
        self.assertTrue(ba.convient("Dune Bande Annonce VF", "Dune", 2021, False, True, "2021-07-01"))   # sauf chaîne officielle
        self.assertFalse(ba.convient("Dune Bande Annonce VF", "Dune", 2021, False, True))                 # date inconnue
        self.assertFalse(ba.convient("Dune Bande Annonce VF (1984)", "Dune", 2021, False, True))
        self.assertFalse(ba.convient("Dune Bande Annonce VF", "Dune", 2021, False, True, "2015-03-01T00:00:00Z"))
        self.assertTrue(ba.convient("Dune Bande Annonce VF", "Dune", 2021, False, True, "2020-09-09T00:00:00Z"))

    def test_serie_ou_film(self):
        """Une série et un film du même nom (Bleach) : la vidéo doit être du bon côté."""
        self.assertFalse(ba.convient("Bleach - Le film - Bande-annonce VF 2018", "Bleach", 2004, True))
        self.assertFalse(ba.convient("Bleach - Saison 1 Bande-annonce VF 2018", "Bleach", 2018, False))
        self.assertTrue(ba.convient("Black Clover - Saison 1 en VF : Bande-annonce", "Black Clover", 2017, True, False, "2018-01-01"))
        self.assertTrue(ba.convient("The Bear Saison 3 Bande-annonce VF 2024", "The Bear", 2022, True))

    def test_bande_annonce_avant_teaser(self):
        idx = ba.Index([("t1", "Dune Teaser VF 2021", "2021-03-01T00:00:00Z"),
                        ("b1", "Dune Bande-annonce VF 2021", "2021-06-01T00:00:00Z"),
                        ("b2", "Dune Bande-annonce 2 VF 2021", "2021-08-01T00:00:00Z"),
                        ("v1", "Dune Bande-annonce VOSTFR 2021", "2021-09-01T00:00:00Z")])
        self.assertEqual(idx.chercher("Dune", 2021, False)[0], "b2")
        self.assertEqual(len(idx.chercher("Dune", 2021, False)), 3)       # une VF : pas de marque « vost »
        self.assertIsNone(idx.chercher("Arrival", 2016, False))

    def test_vostfr_sans_vf(self):
        """Pas de VF : la VOSTFR, marquée « vost » ; jamais devant une VF."""
        idx = ba.Index([("v1", "Dune Bande-annonce VOSTFR 2021", "2021-09-01T00:00:00Z"),
                        ("x1", "Dune Bande-annonce 2021", "2021-09-01T00:00:00Z")])     # ni VF ni VOSTFR : jamais
        self.assertEqual(idx.chercher("Dune", 2021, False), ("v1", "Dune Bande-annonce VOSTFR 2021", "2021-09-01T00:00:00Z", "vost"))
        self.assertTrue(ba.convient("L'INSTITUT : SAISON 2 - Bande annonce VOSTFR | Horreur, Science-fiction, Thriller | HBO MAX",
                                    "L'Institut", 2025, True, False, "2026-10-25T00:00:00Z", vost=True))
        self.assertTrue(ba.convient("Bande-annonce VOSTFR : Dune 2021", "Dune", 2021, False, vost=True))
        self.assertFalse(ba.convient("Dune Bande-annonce VOSTFR 2021", "Dune", 2021, False))           # pas une VF
        self.assertFalse(ba.convient("Dune Bande-annonce VF 2021", "Dune", 2021, False, vost=True))     # pas une VOSTFR
        self.assertFalse(ba.convient("Dune Extrait VOSTFR 2021", "Dune", 2021, False, vost=True))       # pas une bande-annonce


class AutreOeuvre(unittest.TestCase):
    """Cas relevés au premier passage : une autre œuvre de la même famille."""
    def test_suite_ou_derive(self):
        self.assertFalse(ba.convient("Jumanji : Next Level - Bande-annonce Finale - VF", "Jumanji", 1996, False, True, "2019-06-01"))
        self.assertFalse(ba.convient("Godzilla x Kong : Le Nouvel Empire | Bande-annonce officielle 2 (VF)", "Godzilla", 2018, False, True, "2024-01-01"))
        self.assertFalse(ba.convient("Les Bisounours Et Les Cousinours | Bande-annonce VF | Netflix France", "Les Bisounours", 1985, True, True, "2020-01-01"))
        self.assertFalse(ba.convient("IP MAN LE COMBAT FINAL Bande Annonce VF", "Ip Man", 2008, False, True, "2013-01-01"))
        self.assertFalse(ba.convient("Dragon Ball Super: SUPER HERO | TRAILER VF", "Dragon Ball Super", 2015, True, True, "2022-01-01"))
        self.assertFalse(ba.convient("Luther : Soleil déchu | Bande-annonce officielle VF | Netflix France", "Luther", 2010, True, True, "2023-01-01"))

    def test_remake_et_cinema(self):
        titre = "Le Choc des Titans - Bande Annonce Officielle (VF) - Sam Worthington"
        self.assertFalse(ba.convient(titre, "Le Choc des Titans", 1981, False, True, "2010-01-15"))
        self.assertTrue(ba.convient(titre, "Le Choc des Titans", 2010, False, True, "2010-01-15"))
        self.assertFalse(ba.convient("Firestarter - Bande-annonce VF [Au cinéma le 1er juin]", "Firestarter", 2002, True, True, "2022-03-01"))

    def test_toujours_bons(self):
        self.assertTrue(ba.convient("LE JEU DE LA DAME Bande Annonce VF (NETFLIX, 2020) Anya Taylor-Joy", "Le Jeu de la dame", 2020, True))
        self.assertTrue(ba.convient("SEVERANCE Saison 2 Bande Annonce VF (2024)", "Severance", 2022, True))
        self.assertTrue(ba.convient("The Big Bang Theory - Bande Annonce Officielle Saison 5 (VF)", "The Big Bang Theory", 2007, True, True, "2012-01-01"))


class Series(unittest.TestCase):
    """Deuxième contrôle : remakes de séries, série et film du même nom."""
    def test_remake_apres_la_fin(self):
        titre = "Perdus dans l'espace | Bande-annonce officielle VF | Dernière saison | Netflix France"
        self.assertFalse(ba.convient(titre, "Perdus dans l'espace", 1965, True, "plateforme", "2021-11-01", fin=1968))
        self.assertTrue(ba.convient(titre, "Perdus dans l'espace", 2018, True, "plateforme", "2021-11-01", fin=2021))
        self.assertFalse(ba.convient("KINGDOM Bande Annonce VF (Série Netflix, 2019)", "Kingdom", 2014, True, fin=2017))
        self.assertTrue(ba.convient("KINGDOM Bande Annonce VF (Série Netflix, 2019)", "Kingdom", 2019, True))

    def test_serie_sans_saison_seulement_d_une_plateforme(self):
        titre = "Les Gardiens de la Galaxie - Bande-annonce VF - Marvel Officiel | HD"
        self.assertFalse(ba.convient(titre, "Les Gardiens de la Galaxie", 2015, True, True, "2014-03-01"))
        self.assertTrue(ba.convient("FX Adults - Bande annonce officielle (VF) l Disney+", "Adults", 2025, True, "plateforme", "2025-05-01"))
        self.assertFalse(ba.convient('BATMAN Bande Annonce VF ("Batman : The Movie " - 1966)', "Batman", 1966, True))


class Saisons(unittest.TestCase):
    """Série sans VF chez TMDB, mais une VF rangée dans une saison (Pokémon : saison 24)."""

    def setUp(self):
        self.appels = []
        self.videos = {
            25: [{"site": "YouTube", "type": "Trailer", "iso_639_1": "fr", "iso_3166_1": "CA", "key": "qc", "name": "BA"}],
            24: [{"site": "YouTube", "type": "Teaser", "iso_639_1": "fr", "iso_3166_1": "FR", "key": "teaser", "name": "Teaser"},
                 {"site": "YouTube", "type": "Trailer", "iso_639_1": "fr", "iso_3166_1": "FR", "key": "gXYvzmdR6Rs",
                  "name": "Pokémon, les voyages d’un Maître | Bande-annonce officielle"}],
            23: [{"site": "YouTube", "type": "Trailer", "iso_639_1": "fr", "iso_3166_1": "FR", "key": "vieille", "name": "BA"}],
        }

        def faux(path, **params):
            self.appels.append(path)
            n = int(path.split("/season/")[1].split("/")[0])
            return {"results": self.videos.get(n, [])}
        self.vrai, ba.tmdb = ba.tmdb, faux

    def tearDown(self):
        ba.tmdb = self.vrai

    def test_la_premiere_de_france_et_bande_annonce_avant_teaser(self):
        del self.videos[23]
        saisons = [{"season_number": n} for n in range(0, 26)]
        self.assertEqual(ba.vf_des_saisons(60572, saisons),
                         {"k": "gXYvzmdR6Rs", "t": "Pokémon, les voyages d’un Maître | Bande-annonce officielle"})
        self.assertEqual(self.appels[0], "/tv/60572/season/1/videos")
        self.assertEqual(self.appels[-1], "/tv/60572/season/24/videos")

    def test_jamais_la_suite_quand_une_saison_plus_ancienne_en_a_une(self):
        """Série pas encore commencée : la bande-annonce de la saison 23 plutôt que celle de la 24 (ni du Québec en 25)."""
        self.assertEqual(ba.vf_des_saisons(60572, [{"season_number": n} for n in range(1, 26)])["k"], "vieille")

    def test_rien_et_nombre_de_saisons_lues(self):
        self.videos = {}
        self.assertIsNone(ba.vf_des_saisons(1, [{"season_number": n} for n in range(0, 40)]))
        self.assertEqual(len(self.appels), ba.SAISONS_LUES)
        self.assertNotIn("/tv/1/season/0/videos", self.appels)


class Divers(unittest.TestCase):
    def test_norm_comme_l_addon(self):
        self.assertEqual(ba.norm("L'Été & Moi"), "l ete and moi")


if __name__ == "__main__":
    unittest.main()


class SansLangueDite(unittest.TestCase):
    """L'annonce d'une chaîne officielle francophone sans « VF » ni « VOST » dans son titre (Be tv, sous-titres incrustés)."""
    BETV = "C.B. STRIKE : SANG TROUBLE | dès le 23.03 sur Be tv"

    def fr(self, titre, nom="Strike", annee=2017, serie=True, officielle="plateforme", pub="2023-02-13T10:44:05Z", fin=None):
        return ba.convient(titre, nom, annee, serie, officielle, pub, fin, sans_marque=True)

    def test_be_tv_strike(self):
        self.assertTrue(self.fr(self.BETV))
        # ni VF ni VOSTFR au sens strict : ces deux-là ne la prennent pas
        self.assertFalse(ba.convient(self.BETV, "Strike", 2017, True, "plateforme", "2023-02-13T10:44:05Z"))
        self.assertFalse(ba.convient(self.BETV, "Strike", 2017, True, "plateforme", "2023-02-13T10:44:05Z", vost=True))

    def test_officielle_obligatoire(self):
        self.assertFalse(self.fr(self.BETV, officielle=False))            # FilmsActu, ou une recherche : pas sûr
        self.assertFalse(self.fr(self.BETV, officielle=""))

    def test_pas_une_annonce(self):
        self.assertFalse(self.fr("C.B. STRIKE : SANG TROUBLE | Interview de Tom Burke sur Be tv"))
        self.assertFalse(self.fr("C.B. STRIKE : SANG TROUBLE | extrait exclusif dès le 23.03"))
        self.assertFalse(self.fr("C.B. STRIKE : les coulisses du tournage | dès le 23.03 sur Be tv"))
        self.assertFalse(self.fr("C.B. STRIKE : SANG TROUBLE | l'épisode 3 en replay sur Be tv"))
        self.assertFalse(self.fr("C.B. STRIKE : SANG TROUBLE | notre sélection du mois"))   # aucune annonce dite

    def test_une_autre_oeuvre(self):
        self.assertFalse(self.fr("STRIKE BACK : SAISON 2 | dès le 23.03 sur Be tv"))        # « Strike Back » n'est pas « Strike »
        self.assertFalse(self.fr("STRIKE BACK | dès le 23.03 sur Be tv"))
        self.assertFalse(self.fr("LIGHTNING SEASON | dès le 23.03 sur Be tv"))
        self.assertFalse(self.fr("Le Prince Strike | bande-annonce", annee=2017))           # un mot devant le nom
        self.assertFalse(self.fr("THE BEAR : SAISON 3 | dès le 23.03 sur Be tv"))

    def test_sous_titre_pour_une_serie_seulement(self):
        # Un film garde la règle stricte : « Dune : Deuxième partie » n'est pas « Dune » (2021)
        self.assertFalse(self.fr("DUNE : DEUXIÈME PARTIE | dès le 28 février au cinéma", "Dune", 2021, False, True, "2023-05-01T00:00:00Z"))
        self.assertFalse(self.fr("DUNE : DEUXIÈME PARTIE | bande-annonce", "Dune", 2021, False, True, "2023-05-01T00:00:00Z"))
        # Une série avec son sous-titre de saison, d'une plateforme
        self.assertTrue(self.fr("THE BEAR : LA SAISON 3 | Bande-annonce | Disney+", "The Bear", 2022, True, "plateforme", "2024-05-01T00:00:00Z"))

    def test_annee_et_date(self):
        self.assertFalse(self.fr(self.BETV, pub="2012-02-13T10:44:05Z"))                    # publiée avant la série
        self.assertFalse(self.fr(self.BETV, fin=2019, pub="2023-02-13T10:44:05Z"))          # série finie en 2019
        self.assertTrue(self.fr("STRIKE : SAISON 5 | dès le 23.03 sur Be tv", pub="2021-02-13T10:44:05Z"))

    def test_initiales_seulement(self):
        self.assertTrue(self.fr("C.B. STRIKE | dès le 23.03 sur Be tv"))
        self.assertFalse(self.fr("LE NOUVEAU STRIKE | dès le 23.03 sur Be tv"))             # des mots, pas des initiales


class OrdreDesTroisSortes(unittest.TestCase):
    V = "2023-02-13T10:44:05Z"

    def test_vf_puis_vostfr_puis_sans_langue(self):
        be = ("be1", "C.B. STRIKE : SANG TROUBLE | dès le 23.03 sur Be tv", self.V, "plateforme")
        vost = ("vo1", "STRIKE Bande-annonce VOSTFR 2017", self.V, "plateforme")
        vf = ("vf1", "STRIKE Bande-annonce VF 2017", self.V, "plateforme")
        self.assertEqual(ba.Index([be]).chercher("Strike", 2017, True)[:2], ("be1", be[1]))
        self.assertEqual(ba.Index([be]).chercher("Strike", 2017, True)[4], "fr")
        self.assertEqual(ba.Index([be, vost]).chercher("Strike", 2017, True)[4], "vost")
        self.assertEqual(ba.Index([be, vost, vf]).chercher("Strike", 2017, True)[0], "vf1")
        self.assertEqual(len(ba.Index([be, vost, vf]).chercher("Strike", 2017, True)), 4)

    def test_sans_chaine_officielle_rien(self):
        # trois éléments seulement (pas de « officielle ») : jamais, comme avant
        self.assertIsNone(ba.Index([("x1", "STRIKE | dès le 23.03 sur Be tv", self.V)]).chercher("Strike", 2017, True))
        self.assertIsNone(ba.Index([("x1", "Dune Bande-annonce 2021", "2021-09-01T00:00:00Z")]).chercher("Dune", 2021, False))

    def test_rang(self):
        self.assertTrue(ba.RANG_LANGUE[None] < ba.RANG_LANGUE["vost"] < ba.RANG_LANGUE["fr"])

class FichesOuvertes(unittest.TestCase):
    """Les fiches ouvertes dans les applis (worker/oracle/ouvertes.mjs) : leur bande-annonce VF est cherchée aussi."""

    def test_titres_ouverts_hors_des_rangees(self):
        appels = []

        def faux_tmdb(chemin, **params):
            appels.append(chemin)
            if chemin == "/find/tt37458193":
                return {"movie_results": [{"id": 1257147, "title": "Entre amies", "release_date": "2026-09-03"}]}
            if chemin == "/find/tt9":
                return {"tv_results": [{"id": 9, "name": "Une série", "first_air_date": ""}]}
            return {}
        ancien, ba.tmdb = ba.tmdb, faux_tmdb
        try:
            ouvertes = {"titres": {"movie:tt37458193": "2026-12-20", "movie:tt1": "2026-12-19", "series:tt9": "2026-12-18",
                                   "movie:tt404": "2026-12-17", "rien": "2026-12-17"}}
            out = ba.titres_ouverts(ouvertes, {"movie:tt1"})
        finally:
            ba.tmdb = ancien
        self.assertEqual(out, [
            {"cle": "movie:tt37458193", "type": "movie", "imdb": "tt37458193", "nom": "Entre amies", "annee": 2026, "tmdb": 1257147},
            {"cle": "series:tt9", "type": "series", "imdb": "tt9", "nom": "Une série", "annee": None, "tmdb": 9},
        ])
        self.assertNotIn("/find/tt1", appels)    # déjà dans une rangée

    def test_rien_d_ouvert(self):
        self.assertEqual(ba.titres_ouverts({}, set()), [])

class VersionOriginale(unittest.TestCase):
    """Ni VF ni VOSTFR sur YouTube : la bande-annonce en VO, cherchée sous le titre d'origine (« l »: « vo »)."""
    P = "2026-08-20T00:00:00Z"

    def test_vo_par_le_titre_d_origine(self):
        self.assertTrue(ba.convient("Minha Melhor Amiga | Trailer Oficial | Netflix Brasil", "Minha Melhor Amiga", 2026, False,
                                    False, self.P, vo=True))
        self.assertTrue(ba.convient("My Best Friend | Official Trailer | Netflix", "My Best Friend", 2026, False, False, self.P, vo=True))
        self.assertTrue(ba.convient("Official Trailer: Heat (1995)", "Heat", 1995, False, vo=True))

    def test_vo_pas_une_vf_ni_une_vostfr(self):
        self.assertFalse(ba.convient("Minha Melhor Amiga - Bande-annonce VF", "Minha Melhor Amiga", 2026, False, False, self.P, vo=True))
        self.assertFalse(ba.convient("Minha Melhor Amiga - Trailer VOSTFR", "Minha Melhor Amiga", 2026, False, False, self.P, vo=True))

    def test_vo_memes_preuves(self):
        self.assertFalse(ba.convient("Minha Melhor Amiga 2 | Trailer Oficial", "Minha Melhor Amiga", 2026, False, False, self.P, vo=True))
        self.assertFalse(ba.convient("Minha Melhor Amiga | Bastidores", "Minha Melhor Amiga", 2026, False, False, self.P, vo=True))
        self.assertFalse(ba.convient("Minha Melhor Amiga | Trailer Oficial", "Minha Melhor Amiga", 2026, False, False, "2019-01-01", vo=True))
        self.assertFalse(ba.convient("Minha Melhor Amiga | Trailer Oficial", "Minha Melhor Amiga", 2026, False, False, "", vo=True))

    def test_vo_en_dernier(self):
        self.assertTrue(ba.RANG_LANGUE["fr"] < ba.RANG_LANGUE["vo"])

    def test_chercher_vo(self):
        vus = []

        def faux_yt(chemin, cout=1, **params):
            vus.append(params["q"])
            return {"items": [
                {"id": {"videoId": "bastidores01"}, "snippet": {"title": "Minha Melhor Amiga | Bastidores", "publishedAt": self.P}},
                {"id": {"videoId": "trailer0001"}, "snippet": {"title": "Minha Melhor Amiga | Trailer Oficial | Netflix Brasil",
                                                              "publishedAt": self.P}}]}
        ancien, ba.yt = ba.yt, faux_yt
        try:
            t = {"cle": "movie:tt37458193", "type": "movie", "imdb": "tt37458193", "nom": "Entre amies", "annee": 2026}
            v = ba.chercher_vo(t, "Minha Melhor Amiga", None)
        finally:
            ba.yt = ancien
        self.assertEqual(vus, ["Minha Melhor Amiga trailer 2026"])
        self.assertEqual(v, {"k": "trailer0001", "t": "Minha Melhor Amiga | Trailer Oficial | Netflix Brasil", "l": "vo"})

