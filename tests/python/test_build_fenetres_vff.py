import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import build_fenetres_vff as mod  # noqa: E402


class TestBuildFenetresVff(unittest.TestCase):
    def test_calcule_vff_avec_us_et_mediane_fr_des_5_films(self):
        obs = []
        # Studio Rapide : 5 films en anglais, 4 VFF dès la VOD US, délai salle FR → VFF médian = 90 j
        for i, delai_fr in enumerate([80, 85, 90, 95, 100]):
            obs.append({
                "langue": "en",
                "studios": ["Studio Rapide"],
                "vod_us": "2026-10-01",
                "jour_vff": "2026-10-03" if i < 4 else "2026-11-20",
                "salle_fr": (mod.dt.date(2026, 10, 3) - mod.dt.timedelta(days=delai_fr)).isoformat() if i < 4 else (mod.dt.date(2026, 11, 20) - mod.dt.timedelta(days=delai_fr)).isoformat(),
            })
        # Studio Petit : seulement 3 films (< FILMS_MIN = 5) -> ignoré
        for _ in range(3):
            obs.append({
                "langue": "en",
                "studios": ["Studio Petit"],
                "vod_us": "2026-10-01",
                "jour_vff": "2026-10-02",
                "salle_fr": "2026-07-01",
            })
        res = mod.calculer_studios(obs)
        self.assertIn("studio rapide", res)
        self.assertTrue(res["studio rapide"]["vffAvecUs"])
        self.assertEqual(res["studio rapide"]["joursFr"], 90)
        self.assertNotIn("studio petit", res)

    def test_studio_lent_pas_vff_avec_us_mais_delai_fr_appris(self):
        obs = []
        for delai_fr in [105, 110, 112, 115, 120]:
            salle = mod.dt.date(2026, 6, 1)
            jour_vff = salle + mod.dt.timedelta(days=delai_fr)
            obs.append({
                "langue": "en",
                "studios": ["Studio Lent"],
                "vod_us": "2026-07-01",
                "jour_vff": jour_vff.isoformat(),
                "salle_fr": salle.isoformat(),
            })
        res = mod.calculer_studios(obs)
        self.assertIn("studio lent", res)
        self.assertFalse(res["studio lent"]["vffAvecUs"])
        self.assertEqual(res["studio lent"]["joursFr"], 112)


if __name__ == "__main__":
    unittest.main()
