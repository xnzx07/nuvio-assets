"""Les edits (scripts/build_edits.py), sans réseau : python -m unittest discover -s tests/python"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))

import build_edits as ed  # noqa: E402


def video(vues=500_000, aime=20_000, duree="PT50S", prive=False, integrable=True, direct="none", age=False):
    return {"id": "x", "snippet": {"liveBroadcastContent": direct},
            "status": {"privacyStatus": "private" if prive else "public", "embeddable": integrable},
            "statistics": {"viewCount": str(vues), "likeCount": str(aime)},
            "contentDetails": {"duration": duree, **({"contentRating": {"ytRating": "ytAgeRestricted"}} if age else {})}}


class Titres(unittest.TestCase):
    def test_vrais_titres_de_la_nuit_d_essai(self):
        """Ceux que YouTube a rendus pour de vrais titres (9 décembre 2026)."""
        for titre, nom in [('"The Greatest Role" - Breaking Bad Edit | Crystal Castles - Suffocation (Slowed & Reverb)', "Breaking Bad"),
                           ('Thomas Shelby Edit ("Peaky Blinders") | Moondeity x Interworld', "Peaky Blinders"),
                           ('My Dad PROMISED Me - "Interstellar" Edit | VØJ & Narvent', "Interstellar"),
                           ("Paul atreides duke of arrakis 4K edit #dune #paulatreides #shorts", "Dune"),
                           ("F*ck you. watch this. | The Bear edit", "The Bear"),
                           ("Joker (2019) - Joaquin Phoenix | Sad Edit | Song - Kamin | #joker #edit #shorts", "Joker"),
                           ('Meet Tyler Durden - "Fight Club" Edit | Dj Orbital', "Fight Club")]:
            self.assertTrue(ed.convient_titre(titre, nom), titre)

    def test_un_mot_de_tous_les_jours(self):
        # « Strike » rendu par la recherche d'essai : un edit d'un autre film qui contient le mot
        self.assertFalse(ed.convient_titre("lightening could strike ❤️ #meetjoeblack #edit #movie", "Strike"))
        self.assertFalse(ed.convient_titre("a strike of luck | edit", "Strike"))
        self.assertTrue(ed.convient_titre("Strike edit | Cormoran and Robin", "Strike"))
        self.assertTrue(ed.convient_titre("STRIKE (BBC) - Cormoran Strike edit", "Strike"))

    def test_faux_positifs_des_chaines_d_edits(self):
        """Rendus par la lecture de 7 chaînes d'edits (2 988 vidéos, 9 décembre 2026) avant la règle du morceau exact."""
        for titre, nom in [("Joel's Death Scene Edit | The Last Of Us - Season 2 | Song - Kamin | #thelastofus #edit #shorts", "Scene"),
                           ("He Made It Awkard 😭 | Venom: The Last Dance Edit | Song - Fragment #edit #shorts", "The Last Dance"),
                           ('"Hope" - Superman Edit ("Man of Steel") | kill eva & encassator', "Hope"),
                           ('I am the CHOSEN One - "Harry Potter and the Half Blood Prince" Edit | How Deep Is Your Love', "The Chosen"),
                           ("The Bear Is Smart | His Dark Materials | Song - House Of Memories #edit #shorts", "The Bear"),
                           ("He Got The Worse Golf Club | Stick Edit | Song - Fragment #edit #shorts", "Golf"),
                           ("Bro Became Batman | The Office | Song - Raya (Slowed) #edit #shorts", "Batman"),
                           ("ghost the mask 💀 #callofduty #cod #modernwarfare #mw2 #ghost #ghostedit", "Ghost")]:
            self.assertFalse(ed.convient_titre(titre, nom), titre)
        for titre, nom in [("Bro Became Batman | The Office | Song - Raya (Slowed) #edit #shorts", "The Office"),
                           ("He Got The Worse Golf Club | Stick Edit | Song - Fragment #edit #shorts", "Stick"),
                           ("\"You Are Done\" - Gustavo Fring 'Breaking Bad' Edit | 21 Savage", "Breaking Bad")]:
            self.assertTrue(ed.convient_titre(titre, nom), titre)

    def test_pas_un_edit(self):
        for titre in ["Joker Official Trailer", "Joker edit reaction", "JOKER ending explained edit", "Joker review", "Joker theory edit",
                      "Joker full movie", "Joker interview", "Joker 2019 spoilers edit"]:
            self.assertFalse(ed.convient_titre(titre, "Joker"), titre)
        self.assertFalse(ed.convient_titre("Joker 2019", "Joker"))                    # pas dit « edit »

    def test_une_autre_oeuvre(self):
        self.assertFalse(ed.convient_titre("Dune 2 edit | Paul Atreides", "Dune"))
        self.assertFalse(ed.convient_titre("Dune Part Two edit", "Dune"))
        self.assertFalse(ed.convient_titre("Jumanji Next Level edit", "Jumanji"))
        self.assertTrue(ed.convient_titre("Dune 2021 edit", "Dune"))
        self.assertFalse(ed.convient_titre("Breaking Bad: El Camino edit", "Bad"))    # le nom entier, jamais un bout de mot
        self.assertFalse(ed.convient_titre("Better Call Saul edit", "Breaking Bad"))


class Chiffres(unittest.TestCase):
    def test_bon(self):
        self.assertTrue(ed.convient_chiffres(video()))

    def test_refus(self):
        self.assertFalse(ed.convient_chiffres(video(vues=10_000, aime=900)))          # peu vue
        self.assertFalse(ed.convient_chiffres(video(vues=1_000_000, aime=2_000)))     # peu aimée
        self.assertFalse(ed.convient_chiffres(video(prive=True)))
        self.assertFalse(ed.convient_chiffres(video(integrable=False)))               # Nuvio ne la lirait pas
        self.assertFalse(ed.convient_chiffres(video(duree="PT10S")))
        self.assertFalse(ed.convient_chiffres(video(duree="PT4M")))
        self.assertFalse(ed.convient_chiffres(video(direct="live")))
        self.assertFalse(ed.convient_chiffres(video(age=True)))

    def test_le_plus_vu(self):
        a, b, c = video(vues=600_000), video(vues=2_000_000, aime=80_000), video(vues=5_000_000, aime=1_000)
        for v, i in ((a, "a"), (b, "b"), (c, "c")):
            v["id"] = i
        self.assertEqual(ed.meilleur([a, b, c])["id"], "b")                            # c est peu aimée
        self.assertIsNone(ed.meilleur([c]))

    def test_duree(self):
        self.assertEqual(ed.duree_en_secondes("PT1M4S"), 64)
        self.assertEqual(ed.duree_en_secondes("PT45S"), 45)
        self.assertEqual(ed.duree_en_secondes("PT1H2M"), 3720)
        self.assertEqual(ed.duree_en_secondes("garbage"), 0)


class Recherche(unittest.TestCase):
    """chercher() avec YouTube simulé : le bon edit sort, les autres non."""
    def avec_youtube(self, items, fiches):
        appels = []

        def faux(chemin, cout=1, **p):
            appels.append((chemin, p))
            return {"items": items} if chemin == "search" else {"items": [fiches[i] for i in p["id"].split(",") if i in fiches]}
        vieux, ed.yt = ed.yt, faux
        self.addCleanup(setattr, ed, "yt", vieux)
        return appels

    def item(self, vid, titre):
        return {"id": {"videoId": vid}, "snippet": {"title": titre}}

    def fiche(self, vid, titre, **kw):
        return {**video(**kw), "id": vid, "snippet": {"title": titre, "liveBroadcastContent": "none"}}

    def test_le_plus_vu_des_edits_qui_conviennent(self):
        appels = self.avec_youtube(
            [self.item("a", "Joker Official Trailer"), self.item("b", "Joker edit | sad"), self.item("c", "JOKER (2019) edit"),
             self.item("d", "joker edit | private")],
            {"b": self.fiche("b", "Joker edit | sad", vues=900_000, aime=40_000), "c": self.fiche("c", "JOKER (2019) edit", vues=3_000_000, aime=100_000),
             "d": self.fiche("d", "joker edit | private", vues=9_000_000, prive=True)})
        r = ed.chercher("Joker", 2019, set())
        self.assertEqual((r["k"], r["v"], r["d"]), ("c", 3_000_000, 50))
        # une recherche, puis un seul appel de chiffres pour les trois titres qui ressemblent à un edit (pas la bande-annonce)
        self.assertEqual([a[0] for a in appels], ["search", "videos"])
        self.assertEqual(sorted(appels[1][1]["id"].split(",")), ["b", "c", "d"])
        self.assertEqual(appels[0][1]["videoEmbeddable"], "true")

    def test_refuses_et_rien(self):
        self.avec_youtube([self.item("c", "JOKER (2019) edit")], {"c": self.fiche("c", "JOKER (2019) edit", vues=3_000_000, aime=100_000)})
        self.assertIsNone(ed.chercher("Joker", 2019, {"c"}))                           # retiré à la main : jamais
        self.avec_youtube([self.item("z", "Autre chose")], {})
        self.assertIsNone(ed.chercher("Joker", 2019, set()))


class DesChaines(unittest.TestCase):
    """Les edits lus dans les chaînes d'edits, sans recherche (YouTube simulé)."""
    def installer(self, par_chaine, fiches):
        v1, v2 = ed.videos_de_la_chaine, ed.videos
        ed.videos_de_la_chaine = lambda cid: par_chaine.get(cid, [])
        ed.videos = lambda ids: [fiches[i] for i in ids if i in fiches]
        self.addCleanup(lambda: (setattr(ed, "videos_de_la_chaine", v1), setattr(ed, "videos", v2)))

    def fiche(self, vid, titre, vues=1_000_000, aime=50_000):
        return {**video(vues=vues, aime=aime), "id": vid, "snippet": {"title": titre, "liveBroadcastContent": "none"}}

    def test_un_edit_sert_a_un_seul_titre(self):
        self.installer({"C1": [("a", "Paul Atreides | Dune Edit | #dune"), ("b", "Another Dune edit | #dune #edit")]},
                       {"a": self.fiche("a", "Paul Atreides | Dune Edit | #dune", vues=9_000_000, aime=400_000), "b": self.fiche("b", "Another Dune edit | #dune #edit")})
        titres = [{"cle": "movie:tt1", "nom": "Dune", "annee": 2021}, {"cle": "series:tt2", "nom": "Dune", "annee": 2001}]
        r = ed.edits_des_chaines({"C1": "Chaîne"}, titres, set(), {})
        self.assertEqual({k: v["k"] for k, v in r.items()}, {"movie:tt1": "a", "series:tt2": "b"})    # le plus vu au premier, l'autre à l'autre
        self.assertEqual(r["movie:tt1"]["c"], "C1")

    def test_pas_les_refuses_ni_ceux_deja_la(self):
        self.installer({"C1": [("a", "Joker (2019) | Sad Edit | #joker"), ("b", "Joker edit | #joker")]},
                       {"a": self.fiche("a", "Joker (2019) | Sad Edit | #joker"), "b": self.fiche("b", "Joker edit | #joker")})
        titres = [{"cle": "movie:tt3", "nom": "Joker", "annee": 2019}]
        self.assertEqual(ed.edits_des_chaines({"C1": ""}, titres, {"a"}, {})["movie:tt3"]["k"], "b")        # a est refusé
        self.assertEqual(ed.edits_des_chaines({"C1": ""}, titres, set(), {"movie:tt3": {"k": "z"}}), {})      # déjà un edit : on n'y touche pas

    def test_nouvelles_chaines(self):
        def faux(chemin, cout=1, **p):
            if chemin == "channels":
                return {"items": [{"snippet": {"title": "Nom " + p["id"]}, "statistics": {"videoCount": "400" if p["id"] != "PETITE" else "5"}}]}
            edits = ["X Edit | Song", "Y edit", "Z amv"] * 4
            return {"items": [{"snippet": {"title": t if p["playlistId"] != "UUS_UNE" else "Vlog du jour"}} for t in edits]}
        vieux, ed.yt = ed.yt, faux
        self.addCleanup(setattr, ed, "yt", vieux)
        r = ed.verifier_nouvelles({"CONNUE": "x"}, {"CONNUE", "NOUVELLE", "PETITE", "PAS_UNE"})
        self.assertEqual(list(r), ["NOUVELLE"])           # connue : non ; peu de vidéos : non ; pas des edits : non
