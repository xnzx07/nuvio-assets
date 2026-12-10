import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { dateSuite, resetSuites } from "../lib/suite-addon.js";

beforeEach(resetSuites);

const env = { RELAIS_KEY: "k", ADDON_URL: "https://addon.test" };
const faux = (corps, ok = true) => {
  const appels = [];
  const f = async (url, init) => { appels.push({ url, cle: init.headers["X-Relais-Cle"] }); return { ok, json: async () => corps }; };
  return { f, appels };
};

test("date de la suite lue chez l'addon, gardée en mémoire", async () => {
  const { f, appels } = faux({ saison: 2, date: "2027-03" });
  assert.equal(await dateSuite(env, 222766, 2, f), "2027-03");
  assert.equal(await dateSuite(env, 222766, 2, f), "2027-03");
  assert.equal(appels.length, 1);
  assert.deepEqual(appels[0], { url: "https://addon.test/suite/tv/222766.json", cle: "k" });
  // une autre saison que celle de l'addon : rien
  assert.equal(await dateSuite(env, 222766, 3, f), null);
});

test("sans clé, date vide, illisible ou panne : rien", async () => {
  assert.equal(await dateSuite({}, 1, 2, faux({ saison: 2, date: "2027" }).f), null);
  assert.equal(await dateSuite(env, 2, 2, faux({ saison: 2, date: "" }).f), null);
  assert.equal(await dateSuite(env, 3, 2, faux({ saison: 2, date: "mars 2027" }).f), null);
  assert.equal(await dateSuite(env, 4, 2, faux({ error: "refusé" }).f), null);
  assert.equal(await dateSuite(env, 5, 2, faux(null, false).f), null);
  assert.equal(await dateSuite(env, 6, 2, async () => { throw new Error("panne"); }), null);
});
