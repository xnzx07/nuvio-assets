// Un épisode daté demain par TMDB mais déjà en VFF chez soi : sorti (Dexter : Résurrection S2É7, le 12 décembre 2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import { episodeEnAvance } from "../worker/index.js";

const liste = () => [
  { season: 2, episode: 6, released: "2026-12-06T00:00:00.000Z", _aired: true },
  { season: 2, episode: 7, released: "2026-12-13T00:00:00.000Z", _aired: false },
  { season: 2, episode: 8, released: "2026-12-20T00:00:00.000Z", _aired: false },
];
const VFF = { vf: true, vff: true, vffDepuis: "2026-12-12", vffVu: "2026-12-12" };

test("VFF prouvée : l'épisode de demain est sorti, au jour où on l'a vu arriver", async () => {
  const v = liste(), cles = [];
  const r = await episodeEnAvance(v, "tt1", "2026-12-12", async (c) => { cles.push(c); return VFF; });
  assert.deepEqual(cles, ["series/tt1:2:7"]);
  assert.equal(r.released, "2026-12-12T00:00:00.000Z");
  assert.equal(v[1]._aired, true);
  assert.equal(v[2]._aired, false);   // le suivant n'est pas touché
});
test("VFF jamais vue arriver : aujourd'hui", async () => {
  const v = liste();
  await episodeEnAvance(v, "tt1", "2026-12-12", async () => ({ vf: true, vff: true }));
  assert.equal(v[1].released, "2026-12-12T00:00:00.000Z");
});
test("pas de VF, ou VF sans preuve de VFF (VFQ) : la date de TMDB reste", async () => {
  for (const a of [{ vf: false, sources: 1 }, { vf: true }, undefined]) {
    const v = liste();
    assert.equal(await episodeEnAvance(v, "tt1", "2026-12-12", async () => a), undefined);
    assert.equal(v[1].released, "2026-12-13T00:00:00.000Z");
    assert.equal(v[1]._aired, false);
  }
});
test("pas de lecture (donc rien au compte AllDebrid) hors des 3 jours, ou sans épisode à venir", async () => {
  let appels = 0;
  const lire = async () => { appels++; return VFF; };
  assert.equal(await episodeEnAvance(liste(), "tt1", "2026-12-07", lire), undefined);   // sort dans 6 jours
  assert.equal(await episodeEnAvance(liste().slice(0, 1), "tt1", "2026-12-12", lire), undefined);
  assert.equal(await episodeEnAvance(liste(), "tmdb:5", "2026-12-12", lire), undefined);   // pas d'IMDb
  assert.equal(await episodeEnAvance([{ season: 2, episode: 7, released: "2026-12-12T00:00:00.000Z", _aired: false }], "tt1", "2026-12-12", lire), undefined);   // le jour même : TMDB suffit
  assert.equal(appels, 0);
});
test("une seule lecture, même avec plusieurs épisodes à venir", async () => {
  let appels = 0;
  await episodeEnAvance(liste(), "tt1", "2026-12-12", async () => { appels++; return undefined; });
  assert.equal(appels, 1);
});
test("attente dépassée : null (la fiche n'est pas gardée)", async () => {
  assert.equal(await episodeEnAvance(liste(), "tt1", "2026-12-12", async () => null), null);
});
