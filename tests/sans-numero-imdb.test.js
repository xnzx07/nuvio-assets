// « Avengers: Doomsday World Premiere », le 26 décembre 2026 : la soirée du tapis rouge, sans numéro IMDb, « Dispo depuis
// le 14 déc. » sur sa seule date TMDB, alors qu'aucun addon de sources ne peut la trouver.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker, { oublierInfos } from "../worker/index.js";
import { etatSortie } from "../affiches/lib/statut.js";

const jour = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const dates = (type, d) => [{ iso_3166_1: "US", release_dates: [{ type, release_date: `${d}T00:00:00.000Z` }] }];
const film = (id, plus = {}) => ({ id, title: `Film ${id}`, imdb_id: null, original_language: "en", release_date: jour(-12),
  release_dates: { results: dates(4, jour(-12)) }, ...plus });
const enFrance = { "watch/providers": { results: { FR: { flatrate: [{ provider_id: 337, provider_name: "Disney Plus" }] } } } };
const FICHES = {
  1: film(1),
  2: film(2, { imdb_id: "tt902" }),
  3: film(3, enFrance),
  4: film(4, { release_dates: { results: dates(4, jour(20)) } }),
  5: film(5, { release_date: "2001-05-01", release_dates: { results: dates(4, "2001-05-01") } }),
  6: film(6, { original_language: "fr" }),
};
let muet;
beforeEach(() => {
  oublierInfos();
  muet = false;
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/vf.json")) return new Response("{}");
    if (u.includes("/search/movie")) return Response.json({ results: Object.values(FICHES).map((f) => ({ ...f, popularity: 10 })), page: 1, total_pages: 1 });
    const m = /\/movie\/(\d+)\?/.exec(u);
    if (m && muet) return new Response("", { status: 500 });
    if (m && FICHES[m[1]]) return Response.json(FICHES[m[1]]);
    return Response.json({ results: [] });
  };
});
const get = async (path) => (await worker.fetch(new Request(`https://x${path}`), { TMDB_API_KEY: "x" }, { waitUntil: () => {} })).json();
const ligne = (m) => (m.description || "").split("\n")[0];

const attendu = {
  1: /Aucune date/, // rien ne peut être lancé
  2: /Dispo depuis le/, // un numéro IMDb, sources muettes : la date
  3: /Dispo depuis le/, // Disney+ en France
  4: /Dispo le/, // pas encore sorti : sa date annoncée
  6: /Aucune date/,
};

test("fiche : sans numéro IMDb ni plateforme en France, la date seule ne dit plus « Dispo depuis »", async () => {
  for (const [id, re] of Object.entries(attendu)) assert.match(ligne((await get(`/meta/movie/tmdb:${id}.json`)).meta), re, `film ${id}`);
  assert.doesNotMatch(ligne((await get("/meta/movie/tmdb:5.json")).meta), /Aucune date|Dispo/, "vieux film : rien à dire");
});

test("cartes : la même ligne que la fiche", async () => {
  const { toMetas } = await import("../worker/addon/cartes.js");
  const cartes = async () => toMetas({ TMDB_API_KEY: "x" }, null, Object.values(FICHES), "movie", { search: true }, jour(0));
  const metas = await cartes();
  for (const [id, re] of Object.entries(attendu)) assert.match(ligne(metas[id - 1]), re, `film ${id}`);
  // TMDB muet : on ne sait pas s'il a un numéro, on ne dit rien
  oublierInfos();
  muet = true;
  assert.doesNotMatch(ligne((await cartes())[0]), /Aucune date/);
});

test("affiche : pas sortie, sauf sur une plateforme en France", () => {
  const facts = { type: "movie", imdbId: null, originalLanguage: "en", releaseDate: jour(-12), releases: dates(4, jour(-12)) };
  assert.deepEqual(etatSortie(facts, jour(0)), { sorti: false, statut: "bientot" });
  assert.equal(etatSortie({ ...facts, plateformeFrance: true }, jour(0)).sorti, true);
  assert.equal(etatSortie({ ...facts, imdbId: "tt902" }, jour(0)).sorti, true);
});
