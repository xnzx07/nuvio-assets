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
    if (u.hostname === "raw.githubusercontent.com" && u.pathname.endsWith("/collections/collections.json")) {
      return rep([{ id: "genres", title: "Genres", folders: [{ id: "genre-action", title: "Action", tileShape: "LANDSCAPE", sources: [] }] },
        { id: "sagas", title: "Sagas", folders: [{ id: "saga-a", title: "A", tileShape: "POSTER", sources: [] }] }]);
    }
    if (u.hostname === "api.themoviedb.org") {
      const m = /^\/3\/(movie|tv)\/(\d+)$/.exec(u.pathname);
      if (!m) return rep({ results: [] });
      const id = Number(m[2]), tele = m[1] === "tv";
      return rep({ id, ...(tele ? { name: `Série ${id}`, first_air_date: "2001-01-01" } : { title: `Film ${id}`, release_date: "1999-01-01", imdb_id: `tt00000${id}` }),
        original_language: "en", genres: [{ id: id === 1 ? 27 : 18 }], vote_average: 7,
        backdrop_path: `/fond${id}.jpg`, poster_path: `/affiche${id}.jpg` });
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

// ---------- une liste MDBList rangée dans une collection (une tuile de plus, pas une rangée d'accueil) ----------
const dansGenres = (plus = {}) => ({ x: [{ n: "Psycho", t: 2, md: "ami/ma-liste", dc: "genres", ...plus }], r: ["p0"] });
const lien = (cfg, chemin) => worker.fetch(new Request(`${SITE}/${seg(cfg)}${chemin}`), env, ctx);

test("collection_de_liste_gardee_seulement_si_elle_existe", () => {
  const cfg = decodeConfig(seg({ x: [{ md: "ami/ma-liste", dc: "genres" }, { md: "ami/ma-liste", dc: "nimporte" }, { n: "B", dc: "genres" }] }), [], []);
  assert.deepEqual(cfg.x.map((x) => x.dc), ["genres", undefined, undefined]);
});

test("liste_en_collection_hors_de_l_accueil_mais_au_manifest", async () => {
  const cats = (await (await lien(dansGenres(), "/manifest.json")).json()).catalogs;
  const c = cats.find((c) => c.id === "perso-0");
  assert.equal(c.name, "Psycho");
  assert.equal(c.showInHome, false);
  assert.equal(cats.filter((c) => c.id === "perso-0").length, 1);
});

test("liste_en_collection_tuile_au_bout_de_la_collection", async () => {
  const colls = await (await lien(dansGenres(), "/collections.json")).json();
  const g = colls.find((c) => c.id === "genres");
  const t = g.folders.at(-1);
  assert.equal(g.folders[0].id, "genre-action");
  assert.equal(t.title, "Psycho");
  assert.equal(t.tileShape, "LANDSCAPE");
  assert.equal(t.hideTitle, false);
  assert.deepEqual(t.sources, [{ provider: "addon", addonId: "com.xnzx07.catalogue-fr", type: "movie", catalogId: "perso-0" }]);
  assert.match(t.coverImageUrl, new RegExp(`^${SITE}/[^/]+/couverture/0\\.jpg\\?f=paysage$`));
  assert.equal(colls.find((c) => c.id === "sagas").folders.length, 1);
});

test("liste_en_collection_lisible_par_son_catalogue", async () => {
  const metas = (await (await lien(dansGenres(), "/catalog/movie/perso-0.json")).json()).metas;
  assert.deepEqual(metas.map((m) => m.name), ["Film 3", "Série 7", "Film 1"]);
});

test("collection_montree_meme_decochee_quand_elle_porte_une_liste", async () => {
  const colls = await (await lien({ ...dansGenres(), c: 0 }, "/collections.json")).json();
  assert.deepEqual(colls.map((c) => c.id), ["genres"]);
});

test("couverture_de_la_tuile_premier_titre_de_la_liste", async () => {
  const r = await lien(dansGenres(), "/couverture/0.jpg?f=paysage");
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("Location"), "https://image.tmdb.org/t/p/w780/fond3.jpg");
  const p = await lien(dansGenres({ t: 1 }), "/couverture/0.jpg?f=portrait");
  assert.equal(p.headers.get("Location"), "https://image.tmdb.org/t/p/w500/affiche7.jpg");
  assert.equal((await lien(dansGenres(), "/couverture/3.jpg")).status, 404);
});

test("couverture_dessinee_par_le_serveur_des_affiches", async () => {
  const avant = globalThis.fetch;
  let demandee = null;
  globalThis.fetch = async (url, o) => {
    const u = new URL(String(url.url || url));
    if (u.hostname === "affiches.test") { demandee = u; return new Response(new Uint8Array([0xff, 0xd8, 0xff]), { headers: { "Content-Type": "image/jpeg" } }); }
    return avant(url, o);
  };
  const avecServeur = { ...env, RELAIS_URL: "https://affiches.test/" };
  const r = await worker.fetch(new Request(`${SITE}/${seg(dansGenres())}/couverture/0.jpg?f=paysage`), avecServeur, ctx);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Content-Type"), "image/jpeg");
  assert.equal(demandee.pathname, "/tuile-liste.jpg");
  assert.equal(demandee.searchParams.get("t"), "Psycho");
  assert.equal(demandee.searchParams.get("f"), "/fond3.jpg");
  assert.equal(demandee.searchParams.get("p"), "/affiche3.jpg,/affiche7.jpg,/affiche1.jpg");
  // Une réponse qui n'est pas une image (serveur pas encore à jour) : le fond, et rien de gardé.
  globalThis.fetch = async (url, o) => (new URL(String(url.url || url)).hostname === "affiches.test" ? new Response("introuvable") : avant(url, o));
  const pasImage = await worker.fetch(new Request(`${SITE}/${seg(dansGenres({ n: "Encore" }))}/couverture/0.jpg?f=paysage`), avecServeur, ctx);
  assert.equal(pasImage.status, 302);
  // Le serveur en panne : le fond du premier titre, comme avant.
  globalThis.fetch = async (url, o) => (new URL(String(url.url || url)).hostname === "affiches.test" ? new Response(null, { status: 502 }) : avant(url, o));
  const s = await worker.fetch(new Request(`${SITE}/${seg(dansGenres({ n: "Autre" }))}/couverture/0.jpg?f=paysage`), avecServeur, ctx);
  assert.equal(s.status, 302);
  assert.equal(s.headers.get("Location"), "https://image.tmdb.org/t/p/w780/fond3.jpg");
  globalThis.fetch = avant;
});
