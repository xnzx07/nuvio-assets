// La VFF des noms de fichiers n'est pas crue pour un film indépendant avant sa date française.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker, { oublierInfos, oublierAvis } from "../worker/index.js";
import { grandStudio } from "../affiches/lib/studios-vff.js";
import { readFileSync } from "node:fs";
import { fakeD1 } from "./support/d1.mjs";

test("grands studios et indépendants, d'après les films vérifiés le 3 décembre 2026", () => {
  for (const s of ["Legendary Pictures", "20th Century Studios", "Columbia Pictures", "Universal Pictures", "Paramount Pictures", "DreamWorks Animation", "Amazon MGM Studios", "3000 Pictures"]) assert.ok(grandStudio([s]), s);
  for (const s of ["A24", "NEON", "Focus Features", "Orion Pictures", "StudioCanal", "Black Bear Pictures", "Annapurna Pictures", "Blumhouse Atomic", "Sony Pictures Classics"]) assert.ok(!grandStudio([s]), s);
  assert.ok(grandStudio([]));
});

const jour = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const date = (type, n) => ({ type, release_date: `${jour(n)}T00:00:00.000Z` });
let studio, store, env;
beforeEach(() => {
  oublierInfos();
  oublierAvis();
  store = new Map();
  globalThis.caches = { default: {
    match: async (req) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
    put: async (req, res) => { store.set(req.url, await res.text()); },
  } };
  globalThis.fetch = async (url) => (/\/movie\/901\?/.test(String(url)) ? Response.json({ id: 901, title: "Film", original_language: "en", imdb_id: "tt901",
    release_date: jour(-120), production_companies: [{ name: studio }],
    release_dates: { results: [{ iso_3166_1: "US", release_dates: [date(3, -120), date(4, -90)] }, { iso_3166_1: "FR", release_dates: [date(3, -60)] }] } })
    : String(url).includes("/find/tt901") ? Response.json({ movie_results: [{ id: 901, title: "Film", original_language: "en", release_date: jour(-120), genre_ids: [18], vote_count: 500 }] })
    : Response.json({ results: [], page: 1, total_pages: 1 }));
  env = { TMDB_API_KEY: "tmdb", LUMIO_URL: "https://lumio.test/c/manifest.json", LIENS: fakeD1() };
  env.LIENS.avis.set("movie/tt901", { cle: "movie/tt901", avis: JSON.stringify({ vf: true, vff: true, sources: 5, l: 4, vffDepuis: jour(-3), vffVu: jour(-3) }), t: Date.now(), depuis: null });
});
const rangee = async () => (await (await worker.fetch(new Request("https://x/catalog/movie/accueil-vod-semaine.json"), env, { waitUntil: () => {} })).json()).metas.map((m) => m.name);

test("grand studio : la VFF des noms est crue", async () => {
  studio = "Universal Pictures";
  assert.deepEqual(await rangee(), ["Film"]);
});

test("indépendant avant sa date française : VFQ possible, pas dans « Dispo depuis peu »", async () => {
  studio = "A24";
  assert.deepEqual(await rangee(), []);
  const meta = (await (await worker.fetch(new Request("https://x/meta/movie/tt901.json"), env, { waitUntil: () => {} })).json()).meta;
  assert.match(meta.description, /^📅 VFQ possible/u);
});

test("indépendant, mais VFF franche sur les trackers : crue", async () => {
  studio = "A24";
  env.LIENS.avis.set("movie/tt901", { cle: "movie/tt901", avis: JSON.stringify({ vf: true, vff: true, franche: true, sources: 5, l: 4, vffDepuis: jour(-3), vffVu: jour(-3) }), t: Date.now(), depuis: null });
  assert.deepEqual(await rangee(), ["Film"]);
  const meta = (await (await worker.fetch(new Request("https://x/meta/movie/tt901.json"), env, { waitUntil: () => {} })).json()).meta;
  assert.doesNotMatch(meta.description, /VFQ possible/u);
});

test("la même règle chez les affiches", () => {
  const lire = (p) => readFileSync(new URL(p, import.meta.url), "utf8").replace(/\r/g, "");
  assert.ok(lire("../worker/studios-vff.js").endsWith(lire("../affiches/lib/studios-vff.js")));
});
