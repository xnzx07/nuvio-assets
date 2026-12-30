"""Les GIF légers de Nuvio sur iPhone (scripts/tuiles_iphone.py)."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent / "scripts"))
import tuiles_iphone as ti  # noqa: E402


def couleur(n: int) -> Image.Image:
    return Image.new("RGB", (640, 360), (n % 256, (n * 7) % 256, (n * 13) % 256))


def defile(pas: int) -> list:
    """Comme scripts/tuiles.py : un repos de 1,1 s puis 24 images de 20 ms, « pas » fois."""
    images, n = [], 0
    for _ in range(pas):
        images.append((couleur(n), 1100))
        for _ in range(24):
            n += 10
            images.append((couleur(n), 20))
        n += 10
    return images


class Alleger(unittest.TestCase):
    def test_defile_sous_la_limite_et_meme_duree(self):
        for pas in (4, 5, 6, 7, 8):
            images = defile(pas)
            choix, pas_ms = ti.alleger(images, once=False)
            self.assertLessEqual(len(choix), ti.IMAGES_MAX)
            self.assertAlmostEqual(sum(n for _, n in choix) * pas_ms, sum(ms for _, ms in images), delta=pas_ms)

    def test_repos_coupe_en_deux_par_gifski_reuni(self):
        # gifski écrit parfois un repos en deux images presque pareilles : une seule en mémoire suffit.
        a, b = couleur(10), couleur(10)
        b.putpixel((3, 3), (12, 71, 131))
        choix, _ = ti.alleger([(a, 1000), (b, 1100), (couleur(200), 1000)], once=False)
        self.assertEqual(len(choix), 2)

    def test_arrivee_finit_sur_sa_derniere_image_tenue_une_minute(self):
        images = [(couleur(i * 9), 20) for i in range(58)] + [(couleur(777), 655350)]
        choix, pas_ms = ti.alleger(images, once=True)
        self.assertEqual(choix[-1][0], len(images) - 1)
        self.assertEqual(choix[-1][1] * pas_ms, ti.ARRET_MS)
        # Ce que l'iPhone met dans sa liste : une entrée par pas. 65 657 avec le GIF de la télé.
        self.assertLess(sum(n for _, n in choix), 1200)


class Delais(unittest.TestCase):
    def test_lus_et_reecrits_sans_toucher_au_reste(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "a.gif"
            images = [couleur(i * 40).quantize(256) for i in range(3)]
            images[0].save(p, save_all=True, append_images=images[1:], duration=[20, 20, 20], loop=0)
            avant = p.read_bytes()
            self.assertEqual(ti.delais(avant), [2, 2, 2])
            apres = ti.avec_delais(avant, [6, 120, 6000])
            self.assertEqual(ti.delais(apres), [6, 120, 6000])
            self.assertEqual(len(apres), len(avant))
            with self.assertRaises(ValueError):
                ti.avec_delais(avant, [6, 6])

    def test_liste_de_l_iphone(self):
        self.assertEqual(ti.liste_iphone([8, 2, 2, 65535]), 65547)
        self.assertEqual(ti.liste_iphone([6, 6, 120]), 22)


class Tuiles(unittest.TestCase):
    def test_toutes_les_tuiles_animees_du_fichier(self):
        chemins = ti.chemins(json.loads((ti.ROOT / "collections" / "collections.json").read_text(encoding="utf-8")))
        self.assertGreater(len(chemins), 140)
        self.assertEqual(len(chemins), len(set(chemins)))
        for c in chemins:
            self.assertRegex(c, r"^(main|tuiles-vivantes|tuiles-optionnelles)/[a-z0-9/-]+\.gif$")
        self.assertIn("tuiles-vivantes/plateformes/netflix.gif", chemins)

    def test_jouees_une_fois(self):
        self.assertTrue(ti.une_fois("main/studios/studio-1.gif"))
        self.assertTrue(ti.une_fois("tuiles-vivantes/plateformes/netflix.gif"))
        self.assertTrue(ti.une_fois("tuiles-optionnelles/chaines/tf1.gif"))
        self.assertFalse(ti.une_fois("tuiles-vivantes/genres/genre-action.gif"))


if __name__ == "__main__":
    unittest.main()
