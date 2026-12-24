// L'ordre de l'accueil choisi sur le site : collections placées entre les rangées du Catalogue FR (champ « ac » du
// lien), servi sur /accueil.json et écrit dans le compte Nuvio (réglages de l'accueil, sync_push_home_catalog_settings).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";
import { decodeConfig, COLLECTIONS } from "../worker/config.js";
import { fusionAccueil } from "../worker/compte-nuvio.js";
import { resetFails } from "../worker/hote.js";

const rows = [{ id: "a", home: true }, { id: "b", home: true }];
const seg = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
const pos = (id) => COLLECTIONS.findIndex((c) => c.id === id);
const ctx = { waitUntil: () => {} };
const env = { TMDB_API_KEY: "tmdb" };
const SOURCE = "https://nuvio-assets.xnzxflix.workers.dev";
const tuile = { id: "t", title: "T", sources: [] };
const COLLS = [
  { id: "plateformes-streaming", title: "Plateformes", pinToTop: true, folders: [tuile] },
  { id: "genres", title: "Genres", folders: [tuile] },
  { id: "envies", title: "Envies", folders: [tuile] },
  { id: "sagas", title: "Sagas", folders: [tuile] },
  { id: "studios", title: "Studios", folders: [tuile] },
];

beforeEach(() => {
  resetFails();
  const store = new Map();
  globalThis.caches = { default: {
    match: async (req) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
    put: async (req, res) => { store.set(req.url, await res.text()); },
  } };
  globalThis.fetch = async (url) => new Response(JSON.stringify(String(url).endsWith("/collections/collections.json") ? COLLS : { results: [] }),
    { headers: { "Content-Type": "application/json" } });
});
const get = async (path) => (await worker.fetch(new Request(`${SOURCE}${path}`), env, ctx)).json();
const rangees = async (cfg) => (await get(`/${seg(cfg)}/manifest.json`)).catalogs.filter((c) => c.showInHome && c.id !== "nouvelle-adresse").map((c) => ({ type: c.type, id: c.id }));

test("lien_place_des_collections", () => {
  const cfg = decodeConfig(seg({ ac: [[pos("sagas"), 2], [pos("genres"), 0], [999, 1], [pos("envies"), -3], "x"] }), rows, []);
  assert.deepEqual(cfg.ac, [{ id: "sagas", n: 2 }, { id: "genres", n: 0 }]);
  assert.deepEqual(decodeConfig("", rows, []).ac, []);
  assert.deepEqual(decodeConfig(seg({ c: 1 }), rows, []).ac, []);
});

test("accueil_par_defaut_plateformes_rangees_puis_collections", async () => {
  const cfg = { c: 0b11111 };
  const r = await rangees(cfg);
  const a = await get(`/${seg(cfg)}/accueil.json`);
  assert.equal(a.addon, "com.xnzx07.catalogue-fr");
  assert.deepEqual(a.ordre, [{ collection: "plateformes-streaming" }, ...r,
    { collection: "genres" }, { collection: "envies" }, { collection: "sagas" }, { collection: "studios" }]);
});

test("accueil_collections_placees_entre_les_rangees", async () => {
  const cfg = { c: 0b11111, ac: [[pos("sagas"), 1], [pos("genres"), 0], [pos("studios"), 1]] };
  const r = await rangees(cfg);
  assert.ok(r.length >= 2);
  const a = await get(`/${seg(cfg)}/accueil.json`);
  assert.deepEqual(a.ordre, [{ collection: "plateformes-streaming" }, { collection: "genres" }, r[0],
    { collection: "sagas" }, { collection: "studios" }, ...r.slice(1), { collection: "envies" }]);
});

test("fusion_avec_les_reglages_du_compte", () => {
  const ADDON = "com.xnzx07.catalogue-fr";
  const ordre = [{ collection: "plateformes-streaming" }, { type: "movie", id: "accueil-top10" }, { collection: "sagas" }, { type: "series", id: "accueil-tendances-series" }];
  const distants = [
    { addon_id: "autre.addon", type: "movie", catalog_id: "pop", enabled: false, order: 0, custom_title: "", is_collection: false, collection_id: "" },
    { addon_id: "", type: "", catalog_id: "", enabled: true, order: 1, custom_title: "", is_collection: true, collection_id: "ma-collection" },
    { addon_id: ADDON, type: "movie", catalog_id: "accueil-top10", enabled: true, order: 2, custom_title: "Top", is_collection: false, collection_id: "" },
    { addon_id: "", type: "", catalog_id: "", enabled: true, order: 3, custom_title: "", is_collection: true, collection_id: "sagas" },
  ];
  const items = fusionAccueil(distants, ordre, ADDON);
  const cle = (it) => (it.is_collection ? "c:" + it.collection_id : `${it.addon_id}/${it.type}/${it.catalog_id}`);
  assert.deepEqual(items.map(cle), ["c:plateformes-streaming", `${ADDON}/movie/accueil-top10`, "c:sagas", `${ADDON}/series/accueil-tendances-series`,
    "autre.addon/movie/pop", "c:ma-collection"]);
  assert.deepEqual(items.map((it) => it.order), [0, 1, 2, 3, 4, 5]);
  // Ce que la personne a réglé dans Nuvio reste : rangée masquée, titre renommé.
  assert.equal(items[1].custom_title, "Top");
  assert.equal(items[4].enabled, false);
  assert.ok(items.slice(0, 4).every((it) => it.enabled));
  assert.deepEqual(items[0], { addon_id: "", type: "", catalog_id: "", enabled: true, order: 0, custom_title: "", is_collection: true, collection_id: "plateformes-streaming" });
  // Rien dans le compte : notre ordre seul.
  assert.equal(fusionAccueil(null, ordre, ADDON).length, 4);
});

// L'ordre des plateformes choisi sur le site (cfg.p, dans l'ordre) est celui des tuiles de la collection Plateformes.
test("tuiles_des_plateformes_dans_l_ordre_choisi", async () => {
  const { PROVIDERS } = await import("../worker/config.js");
  const i = (nom) => PROVIDERS.findIndex((p) => p.name === nom);
  const avant = COLLS[0].folders;
  COLLS[0].folders = ["netflix", "prime-video", "disney-plus", "m6-plus", "autre"].map((id) => ({ ...tuile, id }));
  try {
    const tuiles = async (p) => (await get(`/${seg({ c: 0b11111, p })}/collections.json`)).find((c) => c.id === "plateformes-streaming").folders.map((f) => f.id);
    assert.deepEqual(await tuiles([i("M6+"), i("Netflix"), i("Disney+")]), ["m6-plus", "netflix", "disney-plus", "autre"]);
    assert.deepEqual(await tuiles([i("Netflix"), i("Prime Video")]), ["netflix", "prime-video", "autre"]);
  } finally { COLLS[0].folders = avant; }
});

// Une plateforme absente du pays choisi donnait une tuile vide (HBO Max et Canal+ au Québec, issue 9).
test("tuiles_des_plateformes_presentes_dans_le_pays", async () => {
  const { PROVIDERS } = await import("../worker/config.js");
  const avant = COLLS[0].folders;
  COLLS[0].folders = PROVIDERS.map((p) => ({ ...tuile, id: p.folder, sources: [
    { provider: "tmdb", tmdbSourceType: "DISCOVER", mediaType: "MOVIE", filters: { withWatchProviders: p.id, watchRegion: "FR" } }] }));
  try {
    const p = PROVIDERS.map((_, i) => i);
    const tuiles = async (g) => (await get(`/${seg({ c: 0b11111, p, g })}/collections.json`)).find((c) => c.id === "plateformes-streaming").folders;
    const noms = async (g) => (await tuiles(g)).map((f) => f.id);
    assert.equal((await noms("FR")).length, PROVIDERS.length);
    assert.deepEqual(await noms("CA"), ["netflix", "prime-video", "disney-plus", "paramount-plus", "hbo-max", "apple-tv-plus", "crunchyroll"]);
    assert.deepEqual(await noms("BE"), ["netflix", "prime-video", "disney-plus", "hbo-max", "apple-tv-plus", "crunchyroll"]);
    assert.deepEqual(await noms("CH"), ["netflix", "prime-video", "disney-plus", "paramount-plus", "hbo-max", "apple-tv-plus", "canal-plus", "crunchyroll"]);
    // Au Québec, HBO Max lit Crave ; ailleurs, HBO Max.
    const hbo = async (g) => (await tuiles(g)).find((f) => f.id === "hbo-max").sources[0].filters;
    assert.deepEqual(await hbo("CA"), { withWatchProviders: "230", watchRegion: "CA" });
    assert.deepEqual(await hbo("BE"), { withWatchProviders: "1899", watchRegion: "BE" });
  } finally { COLLS[0].folders = avant; }
});

test("fournisseurs_d_une_rangee_dans_le_pays", async () => {
  const { fournisseursIci } = await import("../worker/config.js");
  assert.equal(fournisseursIci("8|119|1899|350", "CA"), "8|119|230|350");
  assert.equal(fournisseursIci("8|1899", "FR"), "8|1899");
  assert.equal(fournisseursIci(undefined, "CA"), undefined);
});
