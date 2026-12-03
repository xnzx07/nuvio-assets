// « Dispo depuis peu » : une VFF arrivée tard, sur un film sorti depuis longtemps (L'Invitation, Pressure, L'Île des
// souvenirs, le 3 décembre 2026 : « Dispo en VFF depuis le 14 nov. » sur la fiche, absents de la rangée).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker, { oublierInfos, oublierAvis } from "../worker/index.js";
import { fakeD1 } from "./support/d1.mjs";

const jour = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const date = (type, n) => ({ type, release_date: `${jour(n)}T00:00:00.000Z` });
const DATES = { results: [
  { iso_3166_1: "US", release_dates: [date(3, -160), date(4, -110)] },
  { iso_3166_1: "FR", release_dates: [date(3, -80)] },
] };

let store, env;
beforeEach(() => {
  oublierInfos();
  oublierAvis();
  store = new Map();
  globalThis.caches = { default: {
    match: async (req) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
    put: async (req, res) => { store.set(req.url, await res.text()); },
  } };
  const film = { id: 900, title: "Tard", original_language: "en", release_date: jour(-160), genre_ids: [18], vote_count: 500 };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/find/tt900")) return Response.json({ movie_results: [film] });
    if (/\/movie\/900\?/.test(u)) return Response.json({ id: 900, original_language: "en", imdb_id: "tt900", release_dates: DATES });
    return Response.json({ results: [], page: 1, total_pages: 1 });
  };
  env = { TMDB_API_KEY: "tmdb", LUMIO_URL: "https://lumio.test/c/manifest.json", LIENS: fakeD1() };
});
const noms = async () => (await (await worker.fetch(new Request("https://x/catalog/movie/accueil-vod-semaine.json"), env, { waitUntil: () => {} })).json()).metas.map((m) => m.name);
const avis = (extra) => env.LIENS.avis.set("movie/tt900", { cle: "movie/tt900", avis: JSON.stringify({ vf: true, vff: true, sources: 5, l: 4, ...extra }), t: Date.now(), depuis: null });

test("VFF arrivée il y a 3 jours, introuvable par les recherches : dans la rangée", async () => {
  avis({ vffDepuis: jour(-3), vffVu: jour(-3) });
  assert.deepEqual(await noms(), ["Tard"]);
});

test("VFF arrivée il y a 40 jours : plus dans la rangée", async () => {
  avis({ vffDepuis: jour(-40), vffVu: jour(-40) });
  assert.deepEqual(await noms(), []);
});

test("VFF en avance seulement vue (vffVu), film ramené par la recherche : dans la rangée, comme sa fiche", async () => {
  const fiches = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url).includes("/discover/movie")
    ? Response.json({ results: [{ id: 900, title: "Tard", original_language: "en", release_date: jour(-160), genre_ids: [18] }], page: 1, total_pages: 1 })
    : fiches(url));
  avis({ vffVu: jour(-3) });
  assert.deepEqual(await noms(), ["Tard"]);
});

test("sous le minimum de votes de la rangée : pas ajouté", async () => {
  const fiches = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url).includes("/find/tt900")
    ? Response.json({ movie_results: [{ id: 900, title: "Tard", original_language: "en", release_date: jour(-160), genre_ids: [18], vote_count: 2 }] })
    : fiches(url));
  avis({ vffDepuis: jour(-3), vffVu: jour(-3) });
  assert.deepEqual(await noms(), []);
});
