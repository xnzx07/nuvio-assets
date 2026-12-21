import { test } from "node:test";
import assert from "node:assert/strict";
import { creerServeur, demandeDePage } from "../serveur.js";

test("demande_de_page_par_son_adresse", () => {
  assert.equal(demandeDePage({ referer: "https://kalyo.pages.dev/" }), true);
  assert.equal(demandeDePage({ origin: "https://exemple.test" }), true);
  assert.equal(demandeDePage({ "sec-fetch-dest": "image", "sec-fetch-mode": "no-cors" }), true, "Kalyo, sans son adresse");
  assert.equal(demandeDePage({}), false);
  assert.equal(demandeDePage({ "user-agent": "okhttp/4" }), false);
});

// Le soir, les dessins des applis attendent leur tour (24 à la fois) ; celui d'une page web part tout de suite.
test("dessins_a_la_demande_une_page_passe_devant", async () => {
  const vus = new Set();
  const bloques = [];
  const fetchImpl = (u) => {
    const m = /tt(\d+)/.exec(String(u));
    if (m) vus.add(Number(m[1]));
    return new Promise((ok) => bloques.push(() => ok(new Response("{}", { status: 404 }))));
  };
  const s = creerServeur({ env: { TMDB_API_KEY: "x", PORT: "8796", SERVEUR_URL: "https://srv.test", AFFICHES_PAR_SERVEUR: "on", AFFICHES_STATIQUES: "https://statiques.test" }, fetchImpl });
  s.enLigne.connu = new Map();
  const req = (n, headers = {}) => ({ url: `/maison/movie/poster/tt${n}.jpg`, headers });
  const appli = Array.from({ length: 26 }, (_, i) => i + 1).map((n) => s.route(req(n)));
  await new Promise((ok) => setTimeout(ok, 50));
  assert.deepEqual([...vus].sort((a, b) => a - b), Array.from({ length: 24 }, (_, i) => i + 1), "24 dessins d'appli à la fois");
  const page = s.route(req(99, { referer: "https://kalyo.pages.dev/" }));
  // l'affiche 26, déjà dans la file, demandée aussi par une page : elle part tout de suite
  const encore = s.route(req(26, { referer: "https://kalyo.pages.dev/" }));
  await new Promise((ok) => setTimeout(ok, 50));
  assert.ok(vus.has(99), "la page n'attend pas");
  assert.ok(vus.has(26), "l'affiche déjà en file part pour la page");
  assert.ok(!vus.has(25), "l'appli suivante attend toujours");
  // tout se débloque : chaque réponse finit (404 ici : rien chez le faux TMDB)
  const fin = setInterval(() => { while (bloques.length) bloques.shift()(); }, 5);
  const r = await Promise.all([...appli, page, encore]);
  clearInterval(fin);
  assert.ok(vus.has(25));
  for (const x of r) assert.equal(x.status, 404);
});
