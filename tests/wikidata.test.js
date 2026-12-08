import { test } from "node:test";
import assert from "node:assert/strict";
import { wikidataDe, referencesDe } from "../worker/wikidata.js";

// La recherche par nom répond sans liste (Wikidata en limite), celle en plein texte trouve un élément qui ne correspond
// pas : « Cannot read properties of undefined (reading 'some') » faisait croire Wikidata en panne.
test("recherche_par_nom_sans_liste", async (t) => {
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  t.mock.method(globalThis, "fetch", async (u) => {
    const s = String(u);
    if (s.includes("wbsearchentities")) return Response.json({ error: { code: "maxlag" } });
    if (s.includes("list=search")) return Response.json({ query: { search: [{ title: "Q1" }] } });
    return Response.json({ results: { bindings: [{ item: { value: "http://www.wikidata.org/entity/Q1" }, itemLabel: { value: "Autre chose" } }] } });
  });
  assert.deepEqual(await wikidataDe("mot inconnu"), []);
});

// Wikidata refuse (429) : plus rien pendant une minute, la recherche continue sans lui.
test("pause_apres_refus", async (t) => {
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  let appels = 0;
  t.mock.method(globalThis, "fetch", async () => { appels++; return new Response("", { status: 429 }); });
  assert.equal(await wikidataDe("un titre"), null);
  const avant = appels;
  assert.equal(await wikidataDe("autre titre"), null);
  assert.equal(appels, avant);
});

// « elsa » : l'actrice Elsa Lanchester (plus de pages Wikipédia) passait devant le personnage de La Reine des neiges.
// Le nom identique à la requête l'emporte sur un nom qui ne fait que commencer par elle.
test("nom_identique_avant_le_plus_connu", () => {
  const ligne = (item, extra) => ({ item: { value: `http://www.wikidata.org/entity/${item}` }, ...extra });
  const lignes = [
    ligne("Q233009", { pers: { value: "2926" }, isl: { value: "60" } }),
    ligne("Q15620419", { isl: { value: "40" }, w: { value: "x" }, wfilm: { value: "109445" }, sl: { value: "90" } }),
  ];
  const refs = referencesDe([{ id: "Q233009", nom: "Elsa Lanchester" }, { id: "Q15620419", nom: "Elsa", exact: true }], lignes);
  assert.deepEqual(refs[0], { type: "movie", id: 109445, nom: "Elsa" });
  // Sans nom identique : le plus connu, comme avant.
  assert.equal(referencesDe([{ id: "Q233009", nom: "Elsa Lanchester" }, { id: "Q15620419", nom: "Elsa" }], lignes)[0].type, "person");
  // Un nom identique bien moins connu ne passe pas devant : « gabin » garde Jean Gabin, pas le groupe Gabin.
  const gabin = [ligne("Q1", { pers: { value: "11" }, isl: { value: "70" } }), ligne("Q2", { pers: { value: "22" }, isl: { value: "9" } })];
  assert.equal(referencesDe([{ id: "Q1", nom: "Jean Gabin" }, { id: "Q2", nom: "Gabin", exact: true }], gabin)[0].id, 11);
  // Une personne au nom identique ne passe pas devant une œuvre : « jojo » garde JoJo's Bizarre Adventure.
  const jojo = [ligne("Q215219", { pers: { value: "57855" }, isl: { value: "60" } }), ligne("Q9", { tv: { value: "45790" }, isl: { value: "75" } })];
  assert.equal(referencesDe([{ id: "Q215219", nom: "JoJo", exact: true }, { id: "Q9", nom: "JoJo's Bizarre Adventure" }], jojo)[0].type, "tv");
});
