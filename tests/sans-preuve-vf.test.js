// « Games We Play », le 2 janvier 2027 : sorti aux États-Unis, jamais en France, sans VF. Torrentio refusait le serveur, le
// film n'avait jamais été lu, et la date américaine seule le disait « Dispo depuis le 4 déc. ».
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker, { oublierInfos, oublierAvis, arriveesVff, candidatsVf } from "../worker/index.js";
import { cinemaNote, avecDispoChezSoi, releaseNote } from "../worker/addon/notes-films.js";
import { vffAbonnement } from "../worker/addon/sorties.js";
import { dureeCatalogue, CACHE_CATALOG_S } from "../worker/addon/constantes.js";

const jour = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const film = (id, plus = {}) => ({ id, title: `Film ${id}`, imdb_id: `tt80${id}`, original_language: "en", release_date: jour(-29),
  release_dates: { results: [{ iso_3166_1: "US", release_dates: [{ type: 4, release_date: `${jour(-29)}T00:00:00.000Z` }] }] }, ...plus });
const FICHES = {
  1: film(1),
  2: film(2, { "watch/providers": { results: { FR: { rent: [{ provider_id: 2, provider_name: "Apple TV" }] } } } }),
  3: film(3, { original_language: "fr" }),
  4: film(4, { release_date: "2001-05-01", release_dates: { results: [{ iso_3166_1: "US", release_dates: [{ type: 4, release_date: "2001-05-01" }] }] } }),
};
let vf;
beforeEach(() => {
  oublierInfos(); oublierAvis();
  vf = null;
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/vf.json")) return Response.json(Object.fromEntries(new URL(u).searchParams.get("v").split(",").map((c) => [c, vf])));
    const m = /\/movie\/(\d+)\?/.exec(u);
    if (m && FICHES[m[1]]) return Response.json(FICHES[m[1]]);
    return Response.json({ results: [] });
  };
});
const ligne = async (id, env = { RELAIS_KEY: "cle" }) =>
  ((await (await worker.fetch(new Request(`https://x/meta/movie/tmdb:${id}.json`), { TMDB_API_KEY: "x", ...env }, { waitUntil: () => {} })).json()).meta.description || "").split("\n")[0];

test("fiche : un film récent que personne n'a pu lire n'est plus « Dispo depuis »", async () => {
  assert.match(await ligne(1), /Aucune date/);
  assert.match(await ligne(2), /Dispo depuis le/, "sur une plateforme en France");
  assert.match(await ligne(3), /Dispo depuis le/, "film français");
  assert.doesNotMatch(await ligne(4), /Aucune date/, "vieux film");
  assert.match(await ligne(1, {}), /Dispo depuis le/, "copie de l'addon, sans la clé du relais : les dates, comme avant");
  vf = { vf: true, sources: 3 };
  assert.match(await ligne(1), /Dispo depuis le/, "lu en VF");
});

test("cartes : la même ligne que la fiche", async () => {
  const { toMetas } = await import("../worker/addon/cartes.js");
  const metas = await toMetas({ TMDB_API_KEY: "x", RELAIS_KEY: "cle" }, null, Object.values(FICHES), "movie", { lireSources: true }, jour(0));
  assert.match(metas[0].description, /Aucune date/);
  assert.equal(metas[0]._vf, false);
  assert.match(metas[1].description, /Dispo depuis le/);
  assert.match(metas[2].description, /Dispo depuis le/);
});

test("un film pas lu n'est pas noté « vu sans VFF » : sa VFF prendrait une fausse date", async () => {
  const notes = [];
  const stmt = (sql) => ({ bind: (...a) => ({ sql, a, all: async () => ({ results: [] }) }), run: async () => {} });
  const env = { LIENS: { prepare: stmt, batch: async (l) => { notes.push(...l.map((x) => x.a[0])); } } };
  await arriveesVff(env, new Map([["tt1", { vf: false, sources: 0, pasLu: true }], ["tt2", { vf: false, sources: 2 }]]));
  assert.deepEqual(notes, ["movie/tt2"]);
});

// Lilo & Scratch, le 1er janvier 2027 : l'affiche disait « NOUVEAU EN VFF », l'Agenda « VF pas confirmée », gardé 3 heures.
test("rangée gardée 15 minutes quand un film sort aujourd'hui sans VF confirmée", () => {
  assert.equal(dureeCatalogue([{ description: "📅 Dispo le 1 janv. · VF pas encore confirmée.\nRésumé" }]), 900);
  assert.equal(dureeCatalogue([{ description: "📅 Dispo le 5 janv.\nVF pas encore confirmée" }, {}]), CACHE_CATALOG_S);
});

// La Reine des neiges 3, le 2 janvier 2027 : « Dispo vers le 26 déc. », rangé par l'Agenda de Kalyo au 26 décembre 2026.
test("une date à plus de dix mois porte son année, même dans l'année en cours", () => {
  const sorties = [{ iso_3166_1: "FR", release_dates: [{ type: 3, release_date: "2027-11-24" }] }];
  const note = (t) => avecDispoChezSoi(cinemaNote(sorties, "FR", "2027-11-24", t), { date: "2027-12-26", vers: true }, t);
  assert.equal(note("2027-01-02"), "Au cinéma le 24 nov. 2027 · Dispo vers le 26 déc. 2027");
  assert.equal(note("2027-06-01"), "Au cinéma le 24 nov. · Dispo vers le 26 déc.");
  assert.equal(note("2026-12-20"), "Au cinéma le 24 nov. 2027 · Dispo vers le 26 déc. 2027");
});

// La fiche a sa propre phrase (releaseNote), oubliée par la première correction.
test("la fiche écrit aussi l'année d'une date à plus de dix mois", () => {
  const sorties = [{ iso_3166_1: "US", release_dates: [{ type: 3, release_date: "2027-11-24" }] }, { iso_3166_1: "FR", release_dates: [{ type: 3, release_date: "2027-11-24" }] }];
  const note = (t) => releaseNote(sorties, "en", t, {});
  assert.match(note("2027-01-02"), /^Dispo vers le \d+ (déc|janv)\.? 202[78]$/u);
  assert.match(note("2027-06-01"), /^Dispo vers le \d+ (déc|janv)\.?$/u);
});

// Lilo & Scratch, le 2 janvier 2027 : VFF vue arriver la veille, 18 votes. Sorti de « Bientôt dispo », jamais entré dans
// « Dispo depuis peu » : disparu de l'Agenda.
test("une VF qui vient d'arriver reste dans « Dispo depuis peu », même avec peu de votes", async () => {
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  const trouves = { tt1: { id: 1, popularity: 10.2, vote_count: 18 }, tt2: { id: 2, popularity: 0.4, vote_count: 1 } };
  globalThis.fetch = async (url) => {
    const u = new URL(String(url)), id = u.pathname.split("/find/")[1];
    return Response.json(id ? { movie_results: [trouves[id]] } : { results: [] });
  };
  const all = async () => ({ results: Object.keys(trouves).map((id) => ({ cle: `movie/${id}` })) });
  const LIENS = { prepare: () => ({ bind: () => ({ all, run: async () => {}, first: async () => null }), all, run: async () => {} }), batch: async () => [] };
  const def = { id: "accueil-vod-semaine", digital: [-60, 0], discover: { sort_by: "popularity.desc", "vote_count.gte": 50 } };
  const films = await candidatsVf({ TMDB_API_KEY: "x", LIENS }, def, "movie", "2027-01-02", { cfg: { e: [] }, lang: "fr-FR", region: "FR" });
  assert.deepEqual(films.map((f) => f.id), [1]);
});

// Assaut, le 2 janvier 2027 : en VO aux États-Unis le 6 octobre, en VF sur Prime Video le 30 décembre. En tête de « Dispo
// depuis peu », sans date sur la fiche, absent de l'Agenda (etat.vff est coupé pour un film en abonnement en France).
// Et Sacrifice : en VF sur Netflix le 16 octobre, remarqué par l'addon le 13 novembre seulement. Le jour prouvé, ou aucun.
test("un film en abonnement : le jour prouvé de l'arrivée de sa VF, jamais celui où on l'a remarquée", () => {
  const sorties = (us, fr) => [["US", us], ["FR", fr]].filter(([, d]) => d).map(([iso_3166_1, d]) => ({ iso_3166_1, release_dates: [{ type: 4, release_date: `${d}T00:00:00.000Z` }] }));
  const note = (us, fr, lu, t = "2027-01-02") => releaseNote(sorties(us, fr), "en", t,
    { vf: true, vff: false, abonnement: true, vffDepuis: vffAbonnement(sorties(us, fr), lu, t) });
  const vu = (vffDepuis, franche) => ({ vf: true, vff: true, vffDepuis, franche });
  assert.equal(note("2026-10-06", "2026-12-30", vu("2026-12-30", true)), "Dispo en VFF depuis le 30 déc.");
  assert.equal(note("2026-10-06", "2026-12-30", vu("2026-12-20", true)), "Dispo en VFF depuis le 20 déc.");   // un fichier daté d'avant
  assert.equal(note("2026-10-06", null, vu("2026-12-30", true)), "Dispo en VFF depuis le 30 déc.");
  assert.equal(note("2026-10-06", null, vu("2026-12-30")), "");            // remarquée, pas prouvée
  assert.equal(note("2026-10-16", "2026-10-16", vu("2026-11-13"), "2026-11-20"), "Dispo depuis le 16 oct.");   // Sacrifice
  assert.equal(note("2026-12-29", null, vu("2026-12-30", true)), "Dispo depuis le 29 déc.");
  assert.equal(note("2026-10-06", "2026-12-30", vu("2026-12-30", true), "2027-04-01"), "");
});
