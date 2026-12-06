// L'année d'une saison à venir que TMDB ne date pas, lue dans le tableau des saisons de Wikipédia (anglais).
import test from "node:test";
import assert from "node:assert/strict";
import { anneeDuTableau, anneeSaison, resetAnnees } from "../lib/annee-saison.js";
import { titleFacts } from "../lib/tmdb.js";

test("annee_du_tableau", () => {
  const t = (v, n = 3) => anneeDuTableau(`{{Series overview\n| released1 = {{Start date|2023|8|31}}\n| released${n} = ${v}\n}}`, 3);
  assert.equal(t("{{Start date|2027}}"), "2027");
  assert.equal(t("{{start date|2027|||df=y}}"), "2027");
  assert.equal(t("2027"), "2027");
  assert.equal(anneeDuTableau("| start3 = {{Start date and age|df=y|2027|1|5}}", 3), "2027");
  // pas encore connue, hésitante, en commentaire, ou celle d'une autre saison : rien
  for (const v of ["TBA", "{{TableTBA}}", "2027 or 2028", "2027–28", "<!--{{Start date|2027}}-->", ""]) assert.equal(t(v), null, v);
  assert.equal(t("{{Start date|2027}}", 30), null);
});

const rep = (corps, ok = true) => ({ ok, status: ok ? 200 : 429, json: async () => corps });
const wd = (page) => rep({ results: { bindings: page ? [{ art: { value: `https://en.wikipedia.org/wiki/${page}` } }] : [] } });
const wp = (wikitext) => rep(wikitext === null ? { error: {} } : { parse: { wikitext } });
function faux(...reponses) {
  const urls = [];
  const f = async (url) => { urls.push(String(url)); const r = reponses.shift(); if (!r) throw new Error("réseau"); return r; };
  return { f, urls };
}

test("annee_saison : article, puis liste des épisodes ; gardée", async () => {
  resetAnnees();
  const { f, urls } = faux(wd("One_Piece_(2023_TV_series)"), wp("rien"), wp("| released3 = {{Start date|2027}}"));
  assert.equal(await anneeSaison("tt1", 3, f), "2027");
  assert.equal(await anneeSaison("tt1", 3, f), "2027");
  assert.equal(urls.length, 3);
  assert.match(decodeURIComponent(urls[0]), /wdt:P345 "tt1"/);
  assert.match(decodeURIComponent(urls[2]), /page=List of One Piece episodes/);
});

test("annee_saison : une panne n'est pas gardée, sans article rien", async () => {
  resetAnnees();
  assert.equal(await anneeSaison("tt2", 3, faux(wd("X"), wp(null), wp(null)).f), null);
  assert.equal(await anneeSaison("tt2", 3, faux(wd("X"), wp("| start3 = 2027")).f), "2027");
  const sans = faux(wd(null));
  assert.equal(await anneeSaison("tt3", 3, sans.f), null);
  assert.equal(sans.urls.length, 1);
});

test("faits : l'année demandée seulement pour une saison à venir sans date", async () => {
  resetAnnees();
  // un épisode récent : sans épisode depuis trois ans, aucune saison n'est tenue pour « à venir »
  const recent = new Date(Date.now() - 90 * 86400e3).toISOString().slice(0, 10);
  const serie = (saison3) => ({ id: 111110, name: "One Piece", first_air_date: "2023-08-31", status: "Returning Series", genres: [{ id: 10759 }],
    external_ids: { imdb_id: "tt11737520" }, images: { logos: [{ iso_639_1: "fr", file_path: "/l.png" }] },
    seasons: [{ season_number: 1, air_date: "2023-08-31" }, { season_number: 2, air_date: "2026-03-10" }, { season_number: 3, air_date: saison3 }],
    last_episode_to_air: { season_number: 2, episode_number: 8, air_date: recent } });
  const lire = async (saison3) => {
    const urls = [];
    const f = async (url) => {
      const u = String(url);
      urls.push(u);
      if (u.includes("wikidata")) return wd("One_Piece_(2023_TV_series)");
      if (u.includes("wikipedia")) return wp("| released3 = {{Start date|2027}}");
      return new Response(JSON.stringify(serie(saison3)));
    };
    const facts = await titleFacts({ TMDB_API_KEY: "c" }, { type: "series", id: "tmdb:111110", imdb: "" }, f);
    return { facts, urls };
  };
  const sans = await lire(null);
  assert.deepEqual(sans.facts.anneeSaison, { saison: 3, annee: "2027" });
  resetAnnees();
  const datee = await lire("2099-01-01");
  assert.equal(datee.facts.anneeSaison, undefined);
  assert.ok(!datee.urls.some((u) => u.includes("wiki")));
});
