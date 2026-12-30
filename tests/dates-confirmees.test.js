// Klara et le Soleil, NAZA, Clayface, le 4 décembre 2026 : date numérique annoncée, absents de l'Agenda d'AppTV.
import { test } from "node:test";
import assert from "node:assert/strict";
import { candidatsVf, releaseNote } from "../worker/index.js";

const jour = (n) => new Date(Date.parse("2026-12-04") + n * 86400000).toISOString().slice(0, 10);

test("Bientôt dispo : un film à date numérique n'est pas chassé par les films en salle plus populaires", async () => {
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    const page = Number(u.searchParams.get("page") || 1);
    if (!u.pathname.endsWith("/discover/movie")) return Response.json({ results: [] });
    if (u.searchParams.get("with_release_type") === "3|2") {
      return Response.json({ total_pages: 3, results: Array.from({ length: 40 }, (_, i) => ({ id: page * 1000 + i, popularity: 50 })) });
    }
    const aVenir = u.searchParams.get("release_date.gte") >= "2026-12-04";
    return Response.json({ total_pages: 1, results: aVenir && page === 1 ? [{ id: 7, popularity: 5, vote_count: 0 }] : [] });
  };
  const def = { id: "accueil-vod-bientot", digital: [1, 45], discover: { sort_by: "popularity.desc", "vote_count.gte": 10 } };
  const films = await candidatsVf({ TMDB_API_KEY: "x" }, def, "movie", "2026-12-04", { cfg: { e: [] }, lang: "fr-FR", region: "FR" });
  assert.ok(films.some((f) => f.id === 7));
});

const sorties = (us4) => [
  { iso_3166_1: "US", release_dates: [{ type: 3, release_date: jour(-40) }, { type: 4, release_date: us4 }] },
  { iso_3166_1: "FR", release_dates: [{ type: 3, release_date: jour(-40) }] },
];

test("VFQ possible : la ligne garde le jour de sortie, avant comme après", () => {
  assert.equal(releaseNote(sorties(jour(4)), "en", jour(0), { vfq: true, vffLe: "2027-02-21" }), "VFQ possible · VFF le 21 févr. · Dispo le 8 déc.");
  assert.equal(releaseNote(sorties(jour(-4)), "en", jour(0), { vfq: true, vffLe: "2027-02-21" }), "VFQ possible · VFF le 21 févr. · Dispo depuis le 30 nov.");
  assert.equal(releaseNote(sorties(jour(-1)), "en", jour(0), { vfq: true }), "VFQ possible · Dispo depuis le 3 déc.");
  // la VF vue arriver après la sortie en VO : ce jour-là ; sorti depuis plus de 60 jours : plus de date
  assert.equal(releaseNote(sorties(jour(-9)), "en", jour(0), { vfq: true, vfDepuis: jour(-2) }), "VFQ possible · Dispo depuis le 2 déc.");
  assert.equal(releaseNote(sorties(jour(-61)), "en", jour(0), { vfq: true }), "VFQ possible");
});

// L'Inconnue, film français en numérique le 24 décembre 2026 : 81e au moins des sorties numériques du monde entier par popularité,
// jamais examiné (trois pages), donc absent de « Dispo depuis peu » et de l'Agenda.
test("Dispo depuis peu : les sorties numériques françaises examinées à part, d'abord", async () => {
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  const vus = [];
  globalThis.fetch = async (url) => {
    const u = new URL(String(url)), p = u.searchParams, page = Number(p.get("page") || 1);
    if (!u.pathname.endsWith("/discover/movie")) return Response.json({ results: [] });
    if (p.get("region") === "FR") { vus.push(p); return Response.json({ total_pages: 1, results: [{ id: 7, popularity: 9 }] }); }
    return Response.json({ total_pages: 9, results: Array.from({ length: 20 }, (_, i) => ({ id: page * 1000 + i + (p.get("with_release_type") === "4" ? 0 : 500), popularity: 50 })) });
  };
  const def = { id: "accueil-vod-semaine", digital: [-30, 0], discover: { sort_by: "popularity.desc", "vote_count.gte": 20 } };
  const films = await candidatsVf({ TMDB_API_KEY: "x" }, def, "movie", "2026-12-27", { cfg: { e: [] }, lang: "fr-FR", region: "FR" });
  assert.equal(films[0].id, 7);
  assert.equal(vus.length, 1);
  assert.deepEqual(["with_release_type", "vote_count.gte", "release_date.gte", "release_date.lte"].map((k) => vus[0].get(k)), ["4", "10", "2026-11-27", "2026-12-27"]);
});

// The Take (15 janv.) et À Contre-Sens 3 : Londres (22 janv.) : films de plateforme à 0 vote avant leur sortie.
test("Bientôt dispo : les sorties numériques à venir n'exigent pas de votes TMDB, mais écartent les titres inconnus", async () => {
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  const numeriquesFuturs = [], salles = [];
  globalThis.fetch = async (url) => {
    const u = new URL(String(url)), p = u.searchParams;
    if (!u.pathname.endsWith("/discover/movie")) return Response.json({ results: [] });
    if (p.get("with_release_type") === "4" && p.get("release_date.gte") >= "2026-12-30") {
      numeriquesFuturs.push(p.get("vote_count.gte"));
      if (p.get("region") === "FR") {
        return Response.json({ total_pages: 1, results: [
          { id: 701244, popularity: 8.2, vote_count: 0 },
          { id: 1807361, popularity: 0.9, vote_count: 0 },
          { id: 1532610, popularity: 1.5, vote_count: 14 },
        ] });
      }
    }
    if (p.get("with_release_type") === "3|2") salles.push(p.get("vote_count.gte"));
    return Response.json({ total_pages: 1, results: [] });
  };
  const def = { id: "accueil-vod-bientot", digital: [1, 45], discover: { sort_by: "popularity.desc", "vote_count.gte": 10 } };
  const films = await candidatsVf({ TMDB_API_KEY: "x" }, def, "movie", "2026-12-30", { cfg: { e: [] }, lang: "fr-FR", region: "FR" });
  assert.ok(numeriquesFuturs.length >= 2);
  assert.ok(numeriquesFuturs.every((v) => v === null));
  assert.ok(salles.every((v) => v === "10"));
  assert.deepEqual(films.map((f) => f.id), [701244, 1532610]);
});
