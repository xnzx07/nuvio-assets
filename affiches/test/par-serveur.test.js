import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STYLES } from "../lib/styles.js";
import { creerCloudflare, publierEtEnregistrer, PREFIXE, LISTE, reglesRedirection, empreinte } from "../lib/statiques.js";
import { creerServeur } from "../serveur.js";

// Une publication vers une fausse API de Cloudflare : la liste des fichiers envoyée et la configuration du Worker.
async function publication(parServeur) {
  const vu = {};
  const fetchImpl = async (u, init = {}) => {
    const s = String(u);
    if (s.endsWith("/assets-upload-session")) { vu.manifest = JSON.parse(init.body).manifest; return Response.json({ success: true, result: { jwt: "j", buckets: [] } }); }
    if (s.endsWith("/workers/scripts/affiches") && init.method === "PUT") { vu.metadata = JSON.parse(await init.body.get("metadata").text()); return Response.json({ success: true, result: {} }); }
    return Response.json({ success: true, result: {} });
  };
  const cf = creerCloudflare({ jeton: "j", compte: "c", base: "b", fetchImpl, parServeur });
  await cf.publier([{ chemin: "/maison/movie/poster/tt1.jpg", hash: "a".repeat(32), taille: 3 }, { chemin: LISTE, hash: "b".repeat(32), taille: 2 }], new Map());
  return vu;
}

// Servies par le serveur : les fichiers sous /f (Cloudflare suit une redirection même quand le fichier existe), et une
// règle par style et pour les réglages perso, qui renvoie au serveur sans lancer le Worker.
test("publication_affiches_par_le_serveur", async () => {
  const vu = await publication("https://srv.test");
  assert.deepEqual(Object.keys(vu.manifest).sort(), [LISTE, `${PREFIXE}/maison/movie/poster/tt1.jpg`].sort());
  const regles = vu.metadata.assets.config._redirects.trim().split("\n");
  assert.equal(regles.length, Object.keys(STYLES).length + 1);
  assert.ok(regles.includes("/maison/* https://srv.test/maison/:splat 302"));
  assert.ok(regles.includes("/perso/* https://srv.test/perso/:splat 302"));
  // Rien sous /f ni la liste : pas de boucle.
  for (const r of regles) assert.doesNotMatch(r.split(" ")[0], /^\/(f|_liste)/);
  assert.match(vu.metadata.assets.config._headers, /Access-Control-Allow-Origin/);
});

// Coupé (serveur absent, machine GitHub) : comme avant, les fichiers à leur adresse, sans redirection.
test("publication_affiches_sans_le_serveur", async () => {
  const vu = await publication(null);
  assert.deepEqual(Object.keys(vu.manifest).sort(), [LISTE, "/maison/movie/poster/tt1.jpg"].sort());
  assert.equal(vu.metadata.assets.config._redirects, undefined);
  assert.equal(reglesRedirection("https://s.test").includes("?"), false);
});

// Forcée : republiée même sans rien de nouveau (changement de mode).
test("publication_forcee_sans_changement", async () => {
  let publiees = 0;
  const cf = { verrouiller: async () => true, liberer: async () => {}, publier: async () => { publiees++; return 0; }, sql: async () => [] };
  const parChemin = new Map([["/maison/movie/poster/tt1.jpg", { chemin: "/maison/movie/poster/tt1.jpg", hash: "a", taille: 1, cree: "2026-11-01" }]]);
  assert.equal((await publierEtEnregistrer(cf, parChemin, new Map())).publie, false);
  assert.equal((await publierEtEnregistrer(cf, parChemin, new Map(), { forcer: true })).publie, true);
  assert.equal(publiees, 1);
});

// Le Worker : un fichier sous /f absent (publication en cours) se traite comme l'adresse sans /f.
test("worker_affiche_sous_f", async () => {
  const code = readFileSync(new URL("../statique/worker.js", import.meta.url), "utf8").replace("__STYLES__", JSON.stringify(Object.keys(STYLES)));
  const w = (await import("data:text/javascript," + encodeURIComponent(code))).default;
  const ecrits = [], attentes = [];
  const env = { DB: { prepare: (sql) => ({ bind: (...v) => ({ run: async () => { ecrits.push(v); } }) }) } };
  await w.fetch(new Request(`https://a.test${PREFIXE}/maison/movie/poster/tt0133093.jpg`), env, { waitUntil: (p) => attentes.push(p) });
  await Promise.all(attentes);
  assert.equal(ecrits[0][0], "/maison/movie/poster/tt0133093.jpg");
});

// Le serveur, à l'adresse d'une affiche : déjà en ligne (ou liste pas encore lue), renvoyée au fichier statique ; en
// attente de publication, servie d'ici ; inconnue, dessinée ici (sans le Worker).
test("serveur_aiguille_les_affiches", async () => {
  const s = creerServeur({ env: { TMDB_API_KEY: "x", PORT: "8798", SERVEUR_URL: "https://srv.test", AFFICHES_PAR_SERVEUR: "on", AFFICHES_STATIQUES: "https://statiques.test" },
    fetchImpl: async () => new Response("{}", { status: 404 }) });
  const req = (url) => ({ url, headers: {} });
  const r = await s.route(req("/maison/movie/poster/tmdb%3A550.jpg"));
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("Location"), `https://statiques.test${PREFIXE}/maison/movie/poster/tmdb%3A550.jpg`);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "*");
  s.enAttente.set("/maison/movie/poster/tt2.jpg", { jpg: Buffer.from("jpg"), hash: "h", retard: false });
  const a = await s.route(req("/maison/movie/poster/tt2.jpg"));
  assert.equal(a.status, 200);
  assert.equal(await a.text(), "jpg");
  s.enLigne.connu = new Map();
  // Titre inconnu chez TMDB (ici, tout répond 404) : dessiné ici, donc 404, pas une redirection.
  assert.equal((await s.route(req("/maison/movie/poster/tt3.jpg"))).status, 404);
  assert.equal((await s.route(req("/inconnu/movie/poster/tt3.jpg"))).status, 404);
});

// Un fichier que Cloudflare n'a pas et qu'on ne sait plus relire : écarté, la publication passe quand même (le 11 novembre
// 2026, il les bloquait toutes pendant 20 heures).
test("publication_ecarte_un_fichier_sans_contenu", async () => {
  const sessions = [];
  const fetchImpl = async (u, init = {}) => {
    const s = String(u);
    if (s.endsWith("/assets-upload-session")) {
      const m = JSON.parse(init.body).manifest;
      sessions.push(Object.keys(m));
      return Response.json({ success: true, result: { jwt: "j", buckets: sessions.length === 1 ? [["a".repeat(32)]] : [] } });
    }
    if (s.endsWith("/workers/subdomain")) return Response.json({ success: true, result: { subdomain: "x" } });
    if (s.includes(".workers.dev/")) return new Response("", { status: s.includes("/f/") ? 503 : 302 });
    return Response.json({ success: true, result: {} });
  };
  const cf = creerCloudflare({ jeton: "j", compte: "c", base: "b", fetchImpl, parServeur: "https://srv.test" });
  const ecartes = [];
  await cf.publier([{ chemin: "/perso/Q0Hv/movie/poster/tt1.jpg", hash: "a".repeat(32), taille: 3 }, { chemin: "/maison/movie/poster/tt2.jpg", hash: "c".repeat(32), taille: 3 }], new Map(), [], ecartes);
  assert.deepEqual(ecartes, ["/perso/Q0Hv/movie/poster/tt1.jpg"]);
  assert.deepEqual(sessions[1], [`${PREFIXE}/maison/movie/poster/tt2.jpg`]);
});

// Les films passés en VFF dans la journée (/vff/nouvelles.json de l'addon, avec la clé) : leurs affiches en ligne
// redessinées tout de suite, chacun une fois ; pas les autres. L'Odyssée, le 13 novembre 2026.
test("serveur_redessine_les_nouvelles_vff", async () => {
  const appels = [];
  const fetchImpl = async (u, init = {}) => {
    const s = String(u);
    appels.push(s);
    if (s === "https://addon.test/vff/nouvelles.json") {
      assert.equal(init.headers["X-Relais-Cle"], "cle");
      return Response.json({ nouvelles: [{ cle: "movie/tt5", t: 1 }, { cle: "series/tt7:1:1", t: 1 }] });
    }
    return new Response("{}", { status: 404 });
  };
  const s = creerServeur({ env: { TMDB_API_KEY: "x", PORT: "8797", RELAIS_KEY: "cle", ADDON_URL: "https://addon.test" }, fetchImpl });
  assert.equal(await s.nouvellesVff(), 0, "liste en ligne pas encore lue : rien");
  s.enLigne.connu = new Map(["/maison/movie/poster/tt5.jpg", "/maison/movie/landscape/tt5.jpg", "/maison/movie/poster/tt6.jpg", "/maison/movie/poster/tt55.jpg"].map((c) => [c, {}]));
  appels.length = 0;
  await s.nouvellesVff();
  const dessins = appels.filter((u) => !u.startsWith("https://addon.test"));
  assert.ok(dessins.some((u) => /tt5\b/.test(u)), "tt5 redessiné");
  assert.ok(!dessins.some((u) => /tt6\b|tt55\b|tt7\b/.test(u)), "seulement tt5");
  appels.length = 0;
  await s.nouvellesVff();
  assert.deepEqual(appels, ["https://addon.test/vff/nouvelles.json"], "une fois seulement");
});

test("tendances_bougees_redessine_seulement_les_rangs_deplaces", async () => {
  const appels = [];
  let topMovies = [101, 102, 103];
  const extIds = { 101: "tt101", 102: "tt102", 103: "tt103", 104: "tt104" };
  const fetchImpl = async (url) => {
    const u = String(url);
    appels.push(u);
    if (u.endsWith("/tendances/movie.json")) return Response.json({ ids: topMovies });
    if (u.endsWith("/tendances/series.json")) return Response.json({ ids: [] });
    const ext = /\/movie\/(\d+)\/external_ids/.exec(u);
    if (ext) return Response.json({ imdb_id: extIds[Number(ext[1])] });
    return new Response(null, { status: 404 });
  };
  const s = creerServeur({ env: { TMDB_API_KEY: "x", PORT: "8795", ADDON_URL: "https://addon.test" }, fetchImpl });
  assert.equal(await s.tendancesBougees(), 0, "liste en ligne pas encore lue : rien");
  s.enLigne.connu = new Map([
    "/maison/movie/poster/tt101.jpg",
    "/maison/movie/poster/tt102.jpg",
    "/maison/movie/landscape/tt102.jpg",
    "/maison/movie/poster/tt103.jpg",
    "/maison/movie/poster/tt104.jpg",
  ].map((c) => [c, {}]));
  appels.length = 0;
  assert.equal(await s.tendancesBougees(), 0, "premier relevé : pose la référence sans redessiner");
  // 102 monte au rang 1 (inchangé pour 103, 101 descend au rang 2)
  topMovies = [102, 101, 103];
  appels.length = 0;
  await s.tendancesBougees();
  const dessins = appels.filter((u) => !u.startsWith("https://addon.test") && !u.includes("/external_ids"));
  assert.ok(dessins.some((u) => /tt101\b/.test(u)), "tt101 redessiné (rang 1 → 2)");
  assert.ok(dessins.some((u) => /tt102\b/.test(u)), "tt102 redessiné (rang 2 → 1)");
  assert.ok(!dessins.some((u) => /tt103\b|tt104\b/.test(u)), "tt103 (rang 3 inchangé) et tt104 non redessinés");
  appels.length = 0;
  await s.tendancesBougees();
  assert.deepEqual(appels, ["https://addon.test/tendances/movie.json", "https://addon.test/tendances/series.json"], "plus de changement : aucun redessin");
});

// Une affiche en ligne : lue une fois à son fichier, puis servie d'ici (un renvoi de moins pour chaque affiche).
function serveurEnLigne(fichier) {
  const lus = [];
  const s = creerServeur({ env: { TMDB_API_KEY: "x", PORT: "8798", SERVEUR_URL: "https://srv.test", AFFICHES_PAR_SERVEUR: "on", AFFICHES_STATIQUES: "https://statiques.test" },
    fetchImpl: async (u) => { lus.push(String(u)); return fichier(); } });
  const chemin = "/maison/movie/poster/tt9.jpg";
  const image = () => new Response("octets", { headers: { "Content-Type": "image/jpeg" } });
  return { s, lus, image, chemin, req: (entetes = {}) => ({ url: chemin, headers: entetes }) };
}
const HASH = empreinte(Buffer.from("octets"));

test("serveur_sert_lui_meme_une_affiche_en_ligne", async () => {
  const t = serveurEnLigne(() => t.image());
  t.s.enLigne.connu = new Map([[t.chemin, { chemin: t.chemin, hash: HASH }]]);
  for (let i = 0; i < 2; i++) {
    const r = await t.s.route(t.req());
    assert.equal(r.status, 200);
    assert.equal(await r.text(), "octets");
    assert.equal(r.headers.get("ETag"), `"${HASH}"`);
    assert.equal(r.headers.get("Cache-Control"), "public, max-age=3600, stale-while-revalidate=604800");
    assert.equal(r.headers.get("Access-Control-Allow-Origin"), "*");
    assert.equal(r.headers.get("Content-Type"), "image/jpeg");
  }
  assert.deepEqual(t.lus, [`https://statiques.test${PREFIXE}${t.chemin}`]);
  const inchangee = await t.s.route(t.req({ "if-none-match": `"${HASH}"` }));
  assert.equal(inchangee.status, 304);
});

// Un titre des tendances : son N° change dans la journée, l'appareil revérifie au lieu de ressortir l'ancienne affiche
// (Spider-Man « N°2 » à côté du grand 3 de sa rangée, le 22 décembre 2026). Les autres titres gardent leur semaine.
test("serveur_affiche_classee_toujours_reverifiee", async () => {
  const s = creerServeur({ env: { TMDB_API_KEY: "x", PORT: "8798", SERVEUR_URL: "https://srv.test", AFFICHES_PAR_SERVEUR: "on", AFFICHES_STATIQUES: "https://statiques.test", ADDON_URL: "https://addon.test" },
    fetchImpl: async (u) => {
      const a = String(u);
      if (a === "https://addon.test/tendances/movie.json") return Response.json({ ids: [9, 0] });
      if (a.includes("/movie/9/external_ids")) return Response.json({ imdb_id: "tt9" });
      if (a.startsWith("https://statiques.test")) return new Response("octets", { headers: { "Content-Type": "image/jpeg" } });
      return new Response("{}", { status: 404 });
    } });
  await s.lireClasses();
  const enLigne = "/maison/movie/landscape/tt9.jpg", enAttente = "/signature/movie/landscape/tt9.jpg", autre = "/maison/movie/landscape/tt8.jpg";
  s.enLigne.connu = new Map([enLigne, autre].map((c) => [c, { chemin: c, hash: HASH }]));
  s.enAttente.set(enAttente, { jpg: Buffer.from("octets"), hash: HASH, retard: false });
  const req = (url, entetes = {}) => s.route({ url, headers: entetes });
  for (const c of [enLigne, enAttente]) {
    const r = await req(c);
    assert.equal(r.status, 200, c);
    assert.equal(r.headers.get("Cache-Control"), "public, max-age=300", c);
    assert.equal(r.headers.get("ETag"), `"${HASH}"`, c);
    assert.equal((await req(c, { "if-none-match": `"${HASH}"` })).status, 304, c);
  }
  assert.match((await req(autre)).headers.get("Cache-Control"), /stale-while-revalidate/);
});

// Publication en cours : la liste annonce déjà la nouvelle, le fichier est encore l'ancien. Montré, jamais gardé.
test("serveur_ne_garde_pas_une_affiche_d_avant_la_publication", async () => {
  const t = serveurEnLigne(() => t.image());
  t.s.enLigne.connu = new Map([[t.chemin, { chemin: t.chemin, hash: "f".repeat(32) }]]);
  const r = await t.s.route(t.req());
  assert.equal(await r.text(), "octets");
  assert.equal(r.headers.get("ETag"), null);
  assert.equal(r.headers.get("Cache-Control"), "public, max-age=300");
  await t.s.route(t.req());
  assert.equal(t.lus.length, 2);
});

// Fichier illisible d'ici (panne, pas encore en ligne) : renvoyé à son adresse, comme avant.
test("serveur_renvoie_au_fichier_s_il_ne_peut_pas_le_lire", async () => {
  for (const fichier of [() => new Response("non", { status: 404 }), () => { throw new Error("réseau"); }]) {
    const t = serveurEnLigne(fichier);
    t.s.enLigne.connu = new Map([[t.chemin, { chemin: t.chemin, hash: HASH }]]);
    const r = await t.s.route(t.req());
    assert.equal(r.status, 302);
    assert.equal(r.headers.get("Location"), `https://statiques.test${PREFIXE}${t.chemin}`);
  }
});
