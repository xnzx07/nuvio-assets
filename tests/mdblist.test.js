import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";
import { adresseListe } from "../worker/mdblist.js";
import { decodeConfig, contentKey } from "../worker/config.js";

const SITE = "https://nuvio-assets.xnzxflix.workers.dev";
const CLE = "abcdefghij0123456789klmno";
const ctx = { waitUntil: () => {} };
const env = { TMDB_API_KEY: "tmdb" };
const seg = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const rep = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
const item = (id, mediatype = "movie", rank = 1) => ({ id, mediatype, rank, title: `T${id}`, imdb_id: `tt00000${id}` });

let demandes, publiques, privees, miennes;
beforeEach(() => {
  demandes = [];
  publiques = { "ami/ma-liste": [item(3, "movie", 1), item(7, "show", 2), item(1, "movie", 3)] };
  privees = { "moi/secrete": [item(5, "movie", 1)], watchlist: [item(9, "show", 1)] };
  miennes = [{ id: 12, name: "Ma liste secrète", slug: "secrete", user_name: "moi", private: true, items: 1 }];
  const garde = new Map();
  globalThis.caches = { default: {
    match: async (r) => garde.get(r.url || String(r))?.clone(),
    put: async (r, v) => { garde.set(r.url || String(r), v.clone()); },
  } };
  globalThis.fetch = async (url) => {
    const u = new URL(String(url.url || url));
    demandes.push(u.href);
    if (u.hostname === "mdblist.com") {
      const m = /^\/lists\/([^/]+\/[^/]+)\/json$/.exec(u.pathname);
      const l = m && publiques[m[1]];
      return l ? rep(l) : new Response("<html>introuvable</html>", { status: 404 });
    }
    if (u.hostname === "api.mdblist.com") {
      if (u.searchParams.get("apikey") !== CLE) return rep({ error: "Invalid API key" }, 401);
      if (u.pathname === "/lists/user") return rep(miennes);
      const cle = u.pathname === "/watchlist/items" ? "watchlist"
        : u.pathname === "/lists/12/items" ? "moi/secrete"
        : (/^\/lists\/([^/]+\/[^/]+)\/items$/.exec(u.pathname) || [])[1];
      const l = privees[cle];
      if (!l) return rep({ error: "Not found" }, 404);
      return rep({ movies: l.filter((x) => x.mediatype === "movie"), shows: l.filter((x) => x.mediatype === "show") });
    }
    if (u.hostname === "api.themoviedb.org") {
      const m = /^\/3\/(movie|tv)\/(\d+)$/.exec(u.pathname);
      if (!m) return rep({ results: [] });
      const id = Number(m[2]), tele = m[1] === "tv";
      return rep({ id, ...(tele ? { name: `Série ${id}`, first_air_date: "2001-01-01" } : { title: `Film ${id}`, release_date: "1999-01-01", imdb_id: `tt00000${id}` }),
        original_language: "en", genres: [{ id: id === 1 ? 27 : 18 }], vote_average: 7 });
    }
    return rep({});
  };
});

const lire = async (cfg, type = "movie", extra = "") => {
  const r = await worker.fetch(new Request(`${SITE}/${seg(cfg)}/catalog/${type}/perso-0${extra}.json`), env, ctx);
  return (await r.json()).metas;
};
const config = (x, plus = {}) => ({ x: [x], r: ["p0"], ...plus });

test("adresse_de_liste", () => {
  assert.equal(adresseListe("https://mdblist.com/lists/ami/ma-liste"), "ami/ma-liste");
  assert.equal(adresseListe(" mdblist.com/lists/ami/ma-liste/json "), "ami/ma-liste");
  assert.equal(adresseListe("https://www.mdblist.com/lists/ami/ma-liste/?q=1"), "ami/ma-liste");
  assert.equal(adresseListe("ami/ma-liste"), "ami/ma-liste");
  for (const mauvais of ["https://exemple.com/lists/a/b", "https://mdblist.com/lists/a", "../..", "a/..", "a/b/c", "", "watchlist"]) assert.equal(adresseListe(mauvais), "", mauvais);
});

test("adresse_avec_accents_collee_telle_quelle_ou_encodee", () => {
  const attendu = "stohoner/téléfilms-de-noël";
  assert.equal(adresseListe("https://mdblist.com/lists/stohoner/téléfilms-de-noël"), attendu);
  assert.equal(adresseListe("https://mdblist.com/lists/stohoner/t%C3%A9l%C3%A9films-de-no%C3%ABl"), attendu);
  assert.equal(decodeConfig(seg({ x: [{ md: attendu }] }), [], []).x[0].md, attendu);
  for (const mauvais of ["a/%2e%2e", "a%2Fb/c", "a/%E9", "a/b%20c", "a/b%3Fc"]) assert.equal(adresseListe(mauvais), "", mauvais);
});

test("reglages_liste_et_cle", () => {
  const cfg = decodeConfig(seg({ x: [{ n: "A", md: "ami/ma-liste" }, { md: "watchlist" }, { md: "id:12" }, { md: "https://x" }, { n: "B" }], mk: CLE }), [], []);
  assert.deepEqual(cfg.x.map((x) => x.md), ["ami/ma-liste", "watchlist", "id:12", undefined, undefined]);
  assert.equal("md" in cfg.x[4], false);
  assert.equal(cfg.mk, CLE);
  assert.equal(decodeConfig(seg({ mk: "<script>" }), [], []).mk, "");
});

test("cache_selon_la_cle_seulement_avec_une_liste", () => {
  const sans = decodeConfig(seg({ x: [{ n: "B" }] }), [], []), autre = decodeConfig(seg({ x: [{ n: "B" }], mk: CLE }), [], []);
  assert.equal(contentKey(sans), contentKey(autre));
  const a = decodeConfig(seg({ x: [{ md: "moi/secrete" }] }), [], []), b = decodeConfig(seg({ x: [{ md: "moi/secrete" }], mk: CLE }), [], []);
  assert.notEqual(contentKey(a), contentKey(b));
});

test("manifest_rangee_de_liste", async () => {
  const r = await worker.fetch(new Request(`${SITE}/${seg(config({ n: "Ma sélection", t: 2, md: "ami/ma-liste" }))}/manifest.json`), env, ctx);
  const c = (await r.json()).catalogs.find((c) => c.id === "perso-0");
  assert.equal(c.name, "Ma sélection");
  assert.equal(c.type, "movie");
});

test("liste_publique_dans_son_ordre_films_et_series", async () => {
  const metas = await lire(config({ t: 2, md: "ami/ma-liste" }));
  assert.deepEqual(metas.map((m) => m.name), ["Film 3", "Série 7", "Film 1"]);
  assert.deepEqual(metas.map((m) => m.type), ["movie", "series", "movie"]);
  assert.ok(!("_tmdb" in metas[0]));
  assert.ok(!demandes.some((u) => u.includes("api.mdblist.com")));
});

test("liste_films_seuls_ou_series_seules", async () => {
  assert.deepEqual((await lire(config({ md: "ami/ma-liste" }))).map((m) => m.name), ["Film 3", "Film 1"]);
  assert.deepEqual((await lire(config({ t: 1, md: "ami/ma-liste" }), "series")).map((m) => m.name), ["Série 7"]);
});

test("filtres_du_lien_appliques_a_la_liste", async () => {
  const metas = await lire(config({ t: 2, md: "ami/ma-liste" }, { e: ["Horreur"] }));
  assert.deepEqual(metas.map((m) => m.name), ["Film 3", "Série 7"]);
});

test("pages_de_vingt", async () => {
  publiques["ami/longue"] = Array.from({ length: 25 }, (_, i) => item(100 + i, "movie", i + 1));
  const x = config({ md: "ami/longue" });
  assert.equal((await lire(x)).length, 20);
  assert.deepEqual((await lire(x, "movie", "/skip=20")).map((m) => m.name), ["Film 120", "Film 121", "Film 122", "Film 123", "Film 124"]);
});

test("liste_privee_avec_la_cle_seulement", async () => {
  for (const md of ["moi/secrete", "id:12"]) assert.deepEqual((await lire(config({ md }, { mk: CLE }))).map((m) => m.name), ["Film 5"], md);
  assert.deepEqual(await lire(config({ md: "moi/secrete" })), []);
  assert.deepEqual(await lire(config({ md: "moi/secrete" }, { mk: "mauvaise-cle-000000000000" })), []);
});

test("liste_de_suivi", async () => {
  assert.deepEqual((await lire(config({ t: 1, md: "watchlist" }, { mk: CLE }), "series")).map((m) => m.name), ["Série 9"]);
});

const poste = (corps, origine = SITE) => worker.fetch(new Request(`${SITE}/mdblist`, { method: "POST", headers: { origin: origine }, body: JSON.stringify(corps) }), env, ctx);

test("page_mes_listes", async () => {
  const j = await (await poste({ cle: CLE })).json();
  assert.deepEqual(j.listes, [{ md: "watchlist", nom: "Ma liste de suivi (watchlist)", privee: true }, { md: "moi/secrete", nom: "Ma liste secrète", nb: 1, privee: true }]);
});

test("page_verifie_une_liste_collee", async () => {
  assert.deepEqual(await (await poste({ liste: "https://mdblist.com/lists/ami/ma-liste" })).json(), { md: "ami/ma-liste", films: 2, series: 1 });
  assert.equal((await poste({ liste: "https://mdblist.com/lists/moi/secrete" })).status, 404);
  assert.equal((await (await poste({ liste: "moi/secrete", cle: CLE })).json()).films, 1);
});

test("page_cle_refusee_et_autre_site", async () => {
  assert.equal((await poste({ cle: "mauvaise-cle-000000000000" })).status, 401);
  assert.equal((await poste({ cle: CLE }, "https://ailleurs.example")).status, 403);
});

test("cle_absente_de_la_page_d_un_billet_partage", async () => {
  const j = await (await worker.fetch(new Request(`${SITE}/${seg(config({ md: "ami/ma-liste" }, { mk: CLE }))}/programmation.json`), env, ctx)).json();
  assert.ok(!JSON.stringify(j).includes(CLE));
});
