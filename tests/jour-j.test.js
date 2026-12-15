// La ligne de la fiche le jour de la sortie chez soi, tant que les sources n'ont pas la VF.
import { test } from "node:test";
import assert from "node:assert/strict";
import { releaseNote } from "../worker/index.js";

const sorties = (us4) => [
  { iso_3166_1: "US", release_dates: [{ type: 3, release_date: "2026-10-30" }, { type: 4, release_date: us4 }] },
  { iso_3166_1: "FR", release_dates: [{ type: 3, release_date: "2026-10-30" }] },
];
const VO = { vf: false, vo: true };

test("le jour même : la date reste, VF pas encore confirmée", () => {
  assert.equal(releaseNote(sorties("2026-12-08"), "en", "2026-12-08", VO), "Dispo le 8 déc. · VF pas encore confirmée");
});
test("le lendemain : la date française, comme avant", () => {
  assert.equal(releaseNote(sorties("2026-12-08"), "en", "2026-12-09", VO), "Dispo vers le 2 mars");
});
test("un film français le jour même : rien de changé", () => {
  assert.doesNotMatch(releaseNote(sorties("2026-12-08"), "fr", "2026-12-08", VO), /confirmée/);
});
test("« VFQ possible » le jour même : la ligne garde le jour de sortie", () => {
  assert.equal(releaseNote(sorties("2026-12-08"), "en", "2026-12-08", { vfq: true, vffLe: "2027-02-17" }), "VFQ possible · VFF le 17 févr. · Dispo le 8 déc.");
});

// « En avance » : seulement avant la sortie numérique américaine (How to Rob a Bank, en VFF le jour de sa sortie, le
// 8 décembre 2026 : « en avance » alors qu'il était attendu ce jour-là).
const vffLe = (vffDepuis) => ({ vf: true, vff: true, vffDepuis });
test("VFF arrivée le jour de la sortie américaine : pas « en avance »", () => {
  assert.equal(releaseNote(sorties("2026-12-08"), "en", "2026-12-08", vffLe("2026-12-08")), "Dispo en VFF depuis le 8 déc.");
});
test("VFF arrivée avant la sortie américaine : « en avance », encore dit après ce jour", () => {
  assert.equal(releaseNote(sorties("2026-12-08"), "en", "2026-12-09", vffLe("2026-12-05")), "Dispo en VFF depuis le 5 déc. · en avance");
});
test("VFF jamais vue arriver : « en avance » seulement tant que la sortie américaine est à venir", () => {
  assert.equal(releaseNote(sorties("2026-12-08"), "en", "2026-12-07", vffLe()), "Déjà dispo en VFF · en avance");
  assert.equal(releaseNote(sorties("2026-12-08"), "en", "2026-12-08", vffLe()), "Déjà dispo en VFF");
});

// Un film dont les sources sont regardables avant sa date : le jour où on l'a vu arriver entre dans l'Agenda, le même
// pour tous (Tombé du ciel, le 11 décembre 2026 : « Déjà dispo » sans date, absent de l'Agenda).
const sortieFutureFr = [{ iso_3166_1: "FR", release_dates: [{ type: 3, release_date: "2026-12-15" }] }];
test("film français regardable avant sa date, vu arriver : « Dispo depuis le » ce jour-là", () => {
  assert.equal(releaseNote(sortieFutureFr, "fr", "2026-12-11", { vf: true, torDepuis: "2026-12-10" }), "Dispo depuis le 10 déc.");
});
test("jamais vu arriver : « Déjà dispo » sans date, comme avant", () => {
  assert.equal(releaseNote(sortieFutureFr, "fr", "2026-12-11", { vf: true }), "Déjà dispo");
});
test("film étranger : seule la VF lue compte, pas Torrentio", () => {
  assert.equal(releaseNote(sortieFutureFr, "en", "2026-12-11", { vf: true, torDepuis: "2026-12-10" }), "Déjà dispo");
  assert.equal(releaseNote(sortieFutureFr, "en", "2026-12-11", { vf: true, vfDepuis: "2026-12-10" }), "Dispo depuis le 10 déc.");
});

// Le 15 décembre 2026, Tombé du ciel : VFF vue sur les trackers le 10, et « Dispo depuis le 15 déc. » (la sortie en DVD).
const dvdFr = [{ iso_3166_1: "FR", release_dates: [{ type: 3, release_date: "2026-08-12" }, { type: 5, release_date: "2026-12-15" }] }];
test("film français vu arriver avant la date annoncée : le jour vu, pas la date", () => {
  for (const today of ["2026-12-11", "2026-12-15", "2026-12-20"]) {
    assert.equal(releaseNote(dvdFr, "fr", today, { vf: true, vff: true, vffDepuis: "2026-12-10" }), "Dispo depuis le 10 déc.");
  }
});
test("film français vu arriver après la date annoncée : la date annoncée reste", () => {
  assert.equal(releaseNote(dvdFr, "fr", "2026-12-20", { vf: true, vff: true, vffDepuis: "2026-12-18" }), "Dispo depuis le 15 déc.");
});
