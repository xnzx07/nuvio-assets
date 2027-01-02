import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STYLES, parametresDuStyle } from "../lib/styles.js";
import { lireReglages, lireReglagesPaysage, ecrireReglages } from "../lib/lien-affiches.js";
import { cheminValable, ENTETES } from "../lib/statiques.js";

// Le 1er novembre 2026, AppTV montrait encore les N° de la veille : un navigateur ressert la vieille copie pendant ce délai.
test("statique_pas_de_vieille_copie_servie_apres_max_age", () => {
  assert.match(ENTETES, /Cache-Control: public, max-age=3600\n/);
  assert.doesNotMatch(ENTETES, /stale-while-revalidate/);
});

test("styles_le_style_signature_est_garde_tel_quel", () => {
  assert.equal(STYLES.signature.s, "coD1faild1Wc0a10b02do3b13c13e11he1ia3f23h13i13j1");
  assert.equal(STYLES.signature.sp, "coD1xqfaild1Wc0a10b02do3b13c13e11ia3f23h13i13j1");
  const p = parametresDuStyle("signature");
  assert.equal(p.get("s"), "1." + STYLES.signature.s);
  assert.equal(p.get("sp"), "1." + STYLES.signature.sp);
  // Le paysage a bien ses propres réglages (texte plus grand, sans fondu).
  assert.notDeepEqual(lireReglagesPaysage(p), lireReglages(p));
});

test("styles_codes_canoniques", () => {
  // Chaque style s'écrit comme la régie l'écrirait : sinon le service renverrait (308) vers une autre adresse.
  for (const [nom, st] of Object.entries(STYLES)) {
    const p = parametresDuStyle(nom);
    assert.equal(ecrireReglages(lireReglages(p)), st.s, nom);
    if (st.sp) assert.equal(ecrireReglages(lireReglagesPaysage(p)), st.sp, nom);
  }
  assert.equal(parametresDuStyle("maison").toString(), "");
  assert.equal(parametresDuStyle("inconnu"), null);
  // Noms de dossier : des minuscules seulement (l'adresse du Worker les reconnaît ainsi).
  for (const nom of Object.keys(STYLES)) assert.match(nom, /^[a-z]+$/);
});

// Le Worker des affiches absentes, avec la liste des styles comme à sa mise en ligne.
async function worker() {
  const code = readFileSync(new URL("../statique/worker.js", import.meta.url), "utf8").replace("__STYLES__", JSON.stringify(Object.keys(STYLES)));
  return (await import("data:text/javascript," + encodeURIComponent(code))).default;
}
function base() {
  const ecrits = [];
  const DB = { prepare: (sql) => ({ bind: (...v) => ({ run: async () => { ecrits.push({ sql, v }); } }) }) };
  return { ecrits, env: { DB } };
}

test("statique_affiche_absente_mise_en_file", async () => {
  const w = await worker(), { ecrits, env } = base(), attentes = [];
  const ctx = { waitUntil: (p) => attentes.push(p) };
  const r = await w.fetch(new Request("https://a.test/signature/movie/poster/tmdb%3A550.jpg"), env, ctx);
  await Promise.all(attentes);
  assert.equal(r.status, 503);
  assert.equal(r.headers.get("Cache-Control"), "no-store");
  assert.equal(ecrits.length, 1);
  // Le chemin décodé : celui des fichiers publiés.
  assert.equal(ecrits[0].v[0], "/signature/movie/poster/tmdb:550.jpg");
  await w.fetch(new Request("https://a.test/maison/series/landscape/tt0903747.jpg"), env, ctx);
  await Promise.all(attentes);
  assert.equal(ecrits[1].v[0], "/maison/series/landscape/tt0903747.jpg");
});

// Réglages perso : /perso/<code>[-<code du paysage>]/, codes canoniques seulement (un même dessin, une seule adresse).
test("statique_adresses_perso", () => {
  assert.deepEqual(cheminValable("/perso/T0/movie/poster/tt1.jpg"), { s: "T0", sp: null, type: "movie", shape: "poster", id: "tt1" });
  assert.deepEqual(cheminValable("/perso/T0-S0T0G0A0/series/landscape/tmdb:2.jpg"), { s: "T0", sp: "S0T0G0A0", type: "series", shape: "landscape", id: "tmdb:2" });
  assert.deepEqual(cheminValable("/perso/0-T0/movie/landscape/tt1.jpg"), { s: "", sp: "T0", type: "movie", shape: "landscape", id: "tt1" });
  assert.equal(cheminValable("/maison/movie/poster/tt1.jpg").style, "maison");
  for (const c of ["/perso/Q0T0/movie/poster/tt1.jpg", "/perso/T0x/movie/poster/tt1.jpg", "/perso/T0-T0/movie/poster/tt1.jpg", "/perso//movie/poster/tt1.jpg", "/perso/T0-/movie/poster/tt1.jpg", "/perso/T0-S0-T0/movie/poster/tt1.jpg"]) {
    assert.equal(cheminValable(c), null, c);
  }
});

test("statique_affiche_perso_absente_mise_en_file", async () => {
  const w = await worker(), { ecrits, env } = base(), attentes = [];
  const ctx = { waitUntil: (p) => attentes.push(p) };
  assert.equal((await w.fetch(new Request("https://a.test/perso/T0-S0T0G0A0/movie/poster/tt1.jpg"), env, ctx)).status, 503);
  await Promise.all(attentes);
  assert.equal(ecrits[0].v[0], "/perso/T0-S0T0G0A0/movie/poster/tt1.jpg");
});

test("statique_adresses_refusees", async () => {
  const w = await worker(), { ecrits, env } = base(), ctx = { waitUntil: () => {} };
  for (const p of ["/inconnu/movie/poster/tt1.jpg", "/maison/movie/poster/kitsu:1.jpg", "/maison/film/poster/tt1.jpg", "/maison/movie/poster/tt1.png", "/", "/maison/movie/poster/%E0%A4%A.jpg", "/perso//movie/poster/tt1.jpg", "/perso/T0_/movie/poster/tt1.jpg"]) {
    assert.equal((await w.fetch(new Request("https://a.test" + p), env, ctx)).status, 404, p);
  }
  assert.equal(ecrits.length, 0);
});

// L'ancienne adresse (Vercel, ?s=…) renvoie vers le même style en fichiers statiques, sans lancer de fonction : un
// style tout prêt vers son dossier, un réglage perso vers /perso/<code>[-<code du paysage>]/, rien vers « maison ».
test("vercel_renvoie_chaque_style_vers_les_fichiers", () => {
  const v = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  // Aucune adresse ne lance de calcul chez Vercel (compte coupé 30 jours le 27 décembre 2026) : tout part ailleurs.
  assert.equal(v.rewrites, undefined, "rien n'est calculé chez Vercel");
  assert.ok(v.redirects.every((x) => /^https:\/\//.test(x.destination)));
  for (const p of ["/qualite/:type/:video.json", "/tendances/:type.json", "/notes/:imdb.json", "/vf.json", "/anilist.json", "/api/:chemin*"]) assert.ok(v.redirects.some((x) => x.source === p), p);
  const r = v.redirects.filter((x) => x.source.endsWith(".jpg"));
  for (const nom of Object.keys(STYLES)) {
    const s = parametresDuStyle(nom).get("s");
    if (!s) continue;
    const reg = r.find((x) => x.has && x.has[0].value === s);
    assert.ok(reg, nom);
    assert.equal(reg.destination, `https://affiches.xnzxflix.workers.dev/${nom}/:type/:shape/:id.jpg`);
    assert.equal(reg.permanent, false);
  }
  const perso = r.filter((x) => x.destination.includes("/perso/")).map((x) => x.destination.replace("https://affiches.xnzxflix.workers.dev", ""));
  assert.deepEqual(perso, ["/perso/:s-:sp/:type/:shape/:id.jpg", "/perso/0-:sp/:type/:shape/:id.jpg", "/perso/:s/:type/:shape/:id.jpg"]);
  const dernier = r[r.length - 1];
  assert.ok(!dernier.has);
  assert.match(dernier.destination, /\/maison\/:type\/:shape\/:id\.jpg$/);
});

// Serveur des affiches présent : une affiche absente est dessinée par lui et renvoyée aussitôt (pas de file) ; serveur
// en panne : la file et 503, comme sans serveur.
test("statique_affiche_absente_dessinee_par_le_serveur", async () => {
  const w = await worker(), { ecrits, env } = base(), attentes = [];
  const ctx = { waitUntil: (p) => attentes.push(p) };
  const avant = globalThis.fetch;
  const appels = [];
  try {
    globalThis.fetch = async (url, init) => {
      appels.push([String(url), new Headers(init.headers).get("X-Relais-Cle")]);
      return new Response(new Uint8Array([255, 216, 255]), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=600" } });
    };
    const e = { ...env, SERVEUR: "https://serveur.test", RELAIS_KEY: "k" };
    const r = await w.fetch(new Request("https://a.test/signature/movie/poster/tmdb%3A550.jpg"), e, ctx);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("Content-Type"), "image/jpeg");
    assert.deepEqual(appels, [["https://serveur.test/statique/signature/movie/poster/tmdb:550.jpg", "k"]]);
    await Promise.all(attentes);
    assert.equal(ecrits.length, 0);
    globalThis.fetch = async () => { throw new Error("injoignable"); };
    assert.equal((await w.fetch(new Request("https://a.test/maison/movie/poster/tt1.jpg"), e, ctx)).status, 503);
    await Promise.all(attentes);
    assert.equal(ecrits.length, 1);
  } finally {
    globalThis.fetch = avant;
  }
});

test("serveur_exige_la_cle_pour_les_affiches_statiques", async () => {
  const { creerServeur } = await import("../serveur.js");
  const s = creerServeur({ env: { RELAIS_KEY: "k", TMDB_API_KEY: "x", PORT: "8799" }, fetchImpl: async () => new Response("{}", { status: 404 }) });
  const req = (url, cle) => ({ url, headers: cle ? { "x-relais-cle": cle } : {} });
  assert.equal((await s.route(req("/statique/signature/movie/poster/tt1.jpg"))).status, 403);
  assert.equal((await s.route(req("/statique/signature/movie/poster/tt1.jpg", "mauvaise"))).status, 403);
  // Bonne clé, titre inconnu de TMDB : 404 (pas d'affiche à garder).
  assert.equal((await s.route(req("/statique/signature/movie/poster/tt1.jpg", "k"))).status, 404);
  assert.equal((await s.route(req("/inconnu"))).status, 404);
  const etat = await (await s.route(req("/etat"))).json();
  assert.equal(etat.enAttente, 0);
});

// Publication sous verrou : verrou pris ailleurs → rien ; sinon tout ce qui est en ligne part (avec la liste), la file
// est vidée de ce qui est publié. Plus rien n'est écrit dans la table fichiers.
test("publication_sous_verrou", async () => {
  const { publierEtEnregistrer } = await import("../lib/statiques.js");
  const journal = [];
  const cf = (libre) => ({
    verrouiller: async () => libre, liberer: async () => journal.push("libéré"),
    publier: async (fichiers) => { journal.push(`publié ${fichiers.length}`); return 1; },
    sql: async (s) => { journal.push(s.split(" ").slice(0, 2).join(" ")); return []; },
  });
  const parChemin = () => new Map([["/maison/movie/poster/tt1.jpg", { chemin: "/maison/movie/poster/tt1.jpg", hash: "a".repeat(32), taille: 3, cree: "2026-10-25", change: true }],
    ["/maison/movie/poster/tt2.jpg", { chemin: "/maison/movie/poster/tt2.jpg", hash: "b".repeat(32), taille: 3, cree: "2026-10-24" }]]);
  assert.deepEqual(await publierEtEnregistrer(cf(false), parChemin(), new Map(), { faits: ["/maison/movie/poster/tt1.jpg"] }), { publie: false, envoyes: 0, retirees: 0 });
  assert.deepEqual(journal, []);
  const p = await publierEtEnregistrer(cf(true), parChemin(), new Map(), { faits: ["/maison/movie/poster/tt1.jpg"] });
  assert.equal(p.publie, true);
  assert.deepEqual(journal, ["publié 3", "libéré", "DELETE FROM"]);
});

// Redemandée à chaque passage sur la carte : une seule écriture par instance en 10 minutes, et jamais de lecture de
// toute la file (5 millions de lignes lues par jour pour tout le compte, dépassées le 26 octobre 2026).
test("statique_meme_affiche_absente_une_seule_ecriture", async () => {
  const w = await worker(), { ecrits, env } = base(), attentes = [], ctx = { waitUntil: (p) => attentes.push(p) };
  for (let i = 0; i < 3; i++) assert.equal((await w.fetch(new Request("https://a.test/note/series/poster/tt7654321.jpg"), env, ctx)).status, 503);
  await Promise.all(attentes);
  assert.equal(ecrits.filter((e) => e.v[0] === "/note/series/poster/tt7654321.jpg").length, 1);
  assert.ok(ecrits.every((e) => !/COUNT/i.test(e.sql)));
});

// Le serveur des affiches lit la VF et la qualité par son propre relais /qualite, avec la clé, jamais avec StreamFusion (pas de
// &sf=1), et jamais chez Vercel, même si son réglage le dit encore.
test("serveur_lit_la_qualite_chez_lui_jamais_chez_vercel", async () => {
  const { creerServeur } = await import("../serveur.js");
  const appels = [];
  const fetchImpl = async (url, init) => {
    appels.push([String(url), new Headers((init && init.headers) || {}).get("X-Relais-Cle")]);
    return Response.json({ uhd: false, extra: null, vf: true, sources: 3, langue: "multi" });
  };
  const s = creerServeur({ env: { RELAIS_KEY: "k", TMDB_API_KEY: "x", PORT: "8798", QUALITE_RELAIS: "https://ancien.vercel.app" }, fetchImpl });
  const r = await s.route({ url: "/vf.json?v=movie/tt7777777", headers: { "x-relais-cle": "k" } });
  assert.deepEqual(await r.json(), { "movie/tt7777777": { vf: true, sources: 3, langue: "multi" } });
  assert.deepEqual(appels, [["http://127.0.0.1:8798/qualite/movie/tt7777777.json?v=3", "k"]]);
});

// Le serveur ménage Torrentio : demandes espacées, lectures gardées sur le disque (un redémarrage ne relit rien), plus rien
// pendant dix minutes après un refus. Ailleurs, un refus ne coûte que son titre (la lecture de nuit chez GitHub continue).
test("torrentio_menage_par_le_serveur", async () => {
  const { lireTorrentio, resetMemo, menagerTorrentio, noterRecent } = await import("../lib/qualite.js");
  const { creerTorrentioDisque } = await import("../lib/torrentio-disque.js");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dossier = mkdtempSync(join(tmpdir(), "torrentio-")), chemin = join(dossier, "t.json");
  try {
    resetMemo();
    let n = 0, statut = 200;
    const quand = [];
    const f = async () => { n++; quand.push(Date.now()); return statut === 200 ? Response.json({ streams: [{ name: "Torrentio\n1080p", title: "Film.2026.TRUEFRENCH.1080p" }] }) : new Response("", { status: statut }); };
    let heure = 0;
    const disque = creerTorrentioDisque({ chemin, horloge: () => heure });
    menagerTorrentio({ ecartMs: 60, disque });
    const lus = await Promise.all(["movie/tt1", "movie/tt2", "movie/tt3"].map((v) => lireTorrentio(v, f)));
    assert.ok(lus.every((q) => q && q.vf));
    assert.ok(quand[2] - quand[0] >= 100, `espacées : ${quand[2] - quand[0]} ms`);
    disque.sauver();
    // redémarrage : relu du disque, sans demande ; un titre récent périme 13 heures plus tard
    menagerTorrentio({ ecartMs: 0, disque: creerTorrentioDisque({ chemin, horloge: () => heure }) });
    assert.deepEqual(await lireTorrentio("movie/tt1", f), lus[0]);
    assert.equal(n, 3);
    heure = 13 * 3600 * 1000;
    noterRecent("movie", "tt1");
    await lireTorrentio("movie/tt1", f);
    assert.equal(n, 4);
    statut = 429;
    assert.equal(await lireTorrentio("movie/tt8", f), null);
    assert.equal(await lireTorrentio("movie/tt9", f), null);
    assert.equal(n, 5, "refusé : plus rien pendant la pause");
    resetMemo();
    await lireTorrentio("movie/tt8", f);
    await lireTorrentio("movie/tt9", f);
    assert.equal(n, 7, "ailleurs que sur le serveur : pas de pause");
  } finally { resetMemo(); rmSync(dossier, { recursive: true, force: true }); }
});

// 31 décembre 2026 : 5 000 lectures par nuit, surtout de vieux titres, puis plus aucune nouveauté lue de la journée.
test("torrentio_les_nouveautes_avant_les_vieux_titres", async () => {
  const { lireTorrentio, resetMemo, menagerTorrentio, noterRecent } = await import("../lib/qualite.js");
  const { creerTorrentioDisque } = await import("../lib/torrentio-disque.js");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dossier = mkdtempSync(join(tmpdir(), "torrentio-")), chemin = join(dossier, "t.json"), H = 3600 * 1000;
  try {
    resetMemo();
    let heure = 1, titre = "Film.TRUEFRENCH.1080p";
    const lus = [], f = async (u) => { lus.push(/tt\d+/.exec(u)[0]); return Response.json({ streams: [{ name: "Torrentio\n1080p", title: titre }] }); };
    const lire = async (...ids) => { lus.length = 0; for (const id of ids) await lireTorrentio(`movie/${id}`, f); return [...lus]; };
    const disque = creerTorrentioDisque({ chemin, horloge: () => heure });
    const tous = ["tt1", "tt2", "tt3", "tt35000000"];
    menagerTorrentio({ ecartMs: 0, disque: creerTorrentioDisque({ chemin: chemin + "0", horloge: () => heure }), vieuxParHeure: 1 });
    assert.deepEqual(await lire(...tous), ["tt1", "tt35000000"], "jamais lus : un seul vieux, et le récent");
    assert.equal(await lireTorrentio("movie/tt2", f), null);
    menagerTorrentio({ ecartMs: 0, disque, vieuxParHeure: 9 });
    assert.deepEqual(await lire(...tous), tous);
    menagerTorrentio({ ecartMs: 0, disque, vieuxParHeure: 1 });
    noterRecent("movie", "tt3");   // un numéro bas mais un film neuf (Avatar 3)
    heure = 13 * H;
    assert.deepEqual(await lire(...tous), ["tt3", "tt35000000"], "le lendemain : les récents seulement");
    disque.sauver();
    menagerTorrentio({ ecartMs: 0, disque: creerTorrentioDisque({ chemin, horloge: () => heure }), vieuxParHeure: 1 });
    heure = 26 * H;
    assert.deepEqual(await lire(...tous), ["tt3", "tt35000000"], "récent, même après un redémarrage");
    heure = 15 * 24 * H;
    assert.deepEqual(await lire("tt1", "tt2", "tt3"), ["tt1", "tt3"], "quinze jours : un seul vieux par heure ici, jamais au dépens d'un récent");
    assert.equal((await lireTorrentio("movie/tt2", f)).ancien, undefined);
    // un vieux film sans VF : relu avant la confirmation de la tournée « SANS VF », deux jours plus tard
    titre = "Film.VOSTFR.1080p";
    menagerTorrentio({ ecartMs: 0, disque: creerTorrentioDisque({ chemin: chemin + "2", horloge: () => heure }) });
    await lire("tt4");
    heure += 24 * H; assert.deepEqual(await lire("tt4"), []);
    heure += 24 * H; assert.deepEqual(await lire("tt4"), ["tt4"]);
  } finally { resetMemo(); rmSync(dossier, { recursive: true, force: true }); }
});

// 2 janvier 2027 : Torrentio refusait tout de 8 h à minuit, Games We Play n'a jamais été lu et passait pour « dispo ».
test("torrentio_tant_de_demandes_par_heure", async (t) => {
  const { lireTorrentio, resetMemo, menagerTorrentio } = await import("../lib/qualite.js");
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 });
  try {
    resetMemo();
    let n = 0;
    const avant = { vf: false, sources: 1 }, f = async () => { n++; return Response.json({ streams: [{ name: "Torrentio", title: "Film.VFF" }] }); };
    menagerTorrentio({ ecartMs: 0, parHeure: 3, relusParHeure: 2, disque: { lire: () => null, ancienne: (v) => (v.includes("lu") ? avant : null), ecrire() {}, estRecent: () => true } });
    await lireTorrentio("movie/lu1", f); await lireTorrentio("movie/lu2", f);
    assert.deepEqual(await lireTorrentio("movie/lu3", f), { ...avant, ancien: true }, "déjà lu : sa lecture d'avant");
    assert.equal(n, 2);
    assert.equal((await lireTorrentio("movie/neuf1", f)).vf, true, "la dernière place est pour un titre jamais lu");
    assert.equal(await lireTorrentio("movie/neuf2", f), null, "l'heure est pleine");
    t.mock.timers.setTime(Date.now() + 3600 * 1000);
    await lireTorrentio("movie/neuf2", f);
    assert.equal(n, 4);
  } finally { menagerTorrentio(null); resetMemo(); }
});

test("sources_les_recents_jamais_lus_d_abord", async () => {
  const { ordreSources } = await import("../lib/statiques.js");
  const t = ["tt1", "tt2", "tt3", "1234", "tt38000001", "tt38000002", "tt38000003"].map((id) => ({ type: "movie", id }));
  const lus = new Map([["movie/tt38000003", "2027-01-02"], ["movie/tt38000001", "2027-01-01"]]);
  const ids = (passage, max) => ordreSources(t, lus, passage, max).map((x) => x.id);
  assert.deepEqual(ids(0, 4), ["tt38000002", "tt38000001", "tt1", "tt2"]);
  assert.deepEqual(ids(1, 4), ["tt38000002", "tt38000001", "tt3", "1234"], "le passage suivant commence plus loin");
  assert.equal(new Set(ids(5, 100)).size, 7, "chacun une fois");
});

// Refusé de nouveau à la fin de la pause : la suivante est deux fois plus longue, une heure au plus.
test("torrentio_pause_qui_s_allonge", async (t) => {
  const { lireTorrentio, resetMemo, menagerTorrentio } = await import("../lib/qualite.js");
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 });
  try {
    resetMemo();
    let n = 0, statut = 429;
    const f = async () => { n++; return statut === 200 ? Response.json({ streams: [] }) : new Response("", { status: statut }); };
    menagerTorrentio({ ecartMs: 0, disque: { lire: () => null, ancienne: () => null, ecrire() {}, estRecent: () => true } });
    const demande = async (minutes) => { t.mock.timers.setTime(Date.now() + minutes * 60000); const avant = n; await lireTorrentio("movie/tt1", f); return n > avant; };
    assert.deepEqual([await demande(0), await demande(9), await demande(1)], [true, false, true]);
    assert.deepEqual([await demande(19), await demande(1)], [false, true]);
    assert.deepEqual([await demande(40), await demande(59), await demande(1)], [true, false, true]);
    statut = 200; assert.equal(await demande(60), true);
    statut = 429; await demande(1);
    assert.deepEqual([await demande(9), await demande(1)], [false, true], "accepté entre-temps : on repart de dix minutes");
  } finally { menagerTorrentio(null); resetMemo(); }
});

// I Play Rocky, le 28 décembre 2026 : en VFQ depuis le 15, il n'était plus « dispo ». Torrentio refusait (429), et la lecture
// prise à la place perdait la VFQ en vue : l'avis de Lumio, qui écarte la VFQ, la remplaçait par « pas de VF ».
test("torrentio_refuse_la_vfq_deja_vue_reste", async () => {
  const { lireTorrentio, resetMemo, menagerTorrentio, qualityOf, definirSecours } = await import("../lib/qualite.js");
  const { creerTorrentioDisque } = await import("../lib/torrentio-disque.js");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dossier = mkdtempSync(join(tmpdir(), "torrentio-")), chemin = join(dossier, "t.json"), H = 3600 * 1000;
  try {
    resetMemo();
    let heure = 0, rep = () => Response.json({ streams: [{ name: "Torrentio\n1080p", title: "I.Play.Rocky.2026.MULTi.VFQ.1080p.WEB.H265-SUPPLY" }] });
    const f = async () => rep(), neuf = () => menagerTorrentio({ ecartMs: 0, disque: creerTorrentioDisque({ chemin, horloge: () => heure }) });
    const disque = creerTorrentioDisque({ chemin, horloge: () => heure });
    menagerTorrentio({ ecartMs: 0, disque });
    const vue = await lireTorrentio("movie/tt1", f);
    assert.equal(vue.vfqDoute, true);
    disque.sauver();
    // dix jours plus tard, après un redémarrage : une liste vide, un refus, puis la pause
    heure = 240 * H; neuf();
    rep = () => Response.json({ streams: [] });
    assert.deepEqual(await lireTorrentio("movie/tt1", f), { ...vue, ancien: true }, "liste vide");
    rep = () => new Response("", { status: 429 });
    assert.deepEqual(await lireTorrentio("movie/tt1", f), { ...vue, ancien: true }, "refusé");
    assert.deepEqual(await lireTorrentio("movie/tt1", f), { ...vue, ancien: true }, "pendant la pause");
    // Torrentio traîne : l'ancienne lecture à temps, avant que le relais n'abandonne (3 s)
    neuf(); rep = () => new Promise((ok) => setTimeout(() => ok(Response.json({ streams: [] })), 2400));
    const t = Date.now();
    assert.equal((await lireTorrentio("movie/tt1", f)).ancien, true);
    assert.ok(Date.now() - t < 2300);
    // trois mois plus tard, elle ne dit plus rien
    heure = 2400 * H; neuf(); rep = () => new Response("", { status: 429 });
    assert.equal(await lireTorrentio("movie/tt1", f), null);
    // le relais garde la marque
    const q = await qualityOf("movie", "tt5", null, async () => Response.json({ uhd: false, extra: null, vf: true, sources: 1, langue: "vf", quebec: true, ancien: true }), "https://r.test");
    assert.ok(q.quebec && q.ancien);
  } finally { definirSecours(null); resetMemo(); rmSync(dossier, { recursive: true, force: true }); }
});

test("serveur_secours_garde_la_vfq_en_vue", async () => {
  const { qualiteDeSecours } = await import("../serveur.js");
  const cf = { sql: async () => [{ q: JSON.stringify({ uhd: true, extra: "DV", fhd: true, hdr10p: true, atmos: true, vf: true, sources: 88, langue: "multi", vfqDoute: true }) }] };
  const jour = (n) => new Date(Date.now() + n * 86400000).toISOString();
  const tmdb = async () => Response.json({ original_language: "en", release_dates: { results: [
    { iso_3166_1: "US", release_dates: [{ type: 3, release_date: jour(-50) }, { type: 4, release_date: jour(-13) }] },
    { iso_3166_1: "FR", release_dates: [{ type: 3, release_date: jour(-5) }] }] } });
  const q = await qualiteDeSecours(cf, { TMDB_API_KEY: "k" }, "movie/tt11995650", tmdb);
  assert.ok(q.vf && q.quebec && q.vfqPossible && q.ancien);
  assert.equal(await qualiteDeSecours({ sql: async () => [] }, { TMDB_API_KEY: "k" }, "movie/tt1", tmdb), null);
});

// La file se lit par l'index sur apres, sans OR (qui relisait toute la table à chaque passage, 26 octobre 2026) ; une
// adresse qui ne se dessinera jamais en sort aussitôt.
test("file_lue_par_index", async () => {
  const { lireEtat } = await import("../lib/statiques.js");
  const lus = [];
  const cf = { sql: async (s) => {
    lus.push(s);
    if (/apres IS NULL/.test(s)) return [{ chemin: "/maison/movie/poster/tt1.jpg", essais: 0 }, { chemin: "/perso/zz/movie/poster/tt2.jpg", essais: 0 }];
    if (/apres <= \?/.test(s)) return [{ chemin: "/note/series/poster/tt3.jpg", essais: 2 }];
    return [];
  } };
  const { aFaire } = await lireEtat(cf, { connu: new Map() });
  assert.deepEqual([...aFaire], [["/maison/movie/poster/tt1.jpg", 0], ["/note/series/poster/tt3.jpg", 2]]);
  assert.ok(lus.every((s) => !/ OR /.test(s)));
  assert.ok(lus.some((s) => s.startsWith("DELETE FROM demandes WHERE chemin IN ('/perso/zz/movie/poster/tt2.jpg')")));
});

// Titre inconnu : redemandé le lendemain, et au troisième essai il sort de la file.
test("inconnue_sort_de_la_file", async () => {
  const { dessinerTout } = await import("../lib/statiques.js");
  const r = await dessinerTout([["/maison/movie/poster/tt1.jpg", 0], ["/maison/movie/poster/tt2.jpg", 2]], async () => ({ statut: 404 }), new Map());
  assert.deepEqual(r.reessais, [["/maison/movie/poster/tt1.jpg", 1, 24 * 60]]);
  assert.deepEqual(r.faits, ["/maison/movie/poster/tt2.jpg"]);
});

// Les aperçus des pages du site (/affiche/…) : servis par le serveur sans clé, comme le relais de l'addon (qui comptait
// une requête de plus par aperçu chez Cloudflare) ; titre inconnu : 404 lisible par la page (CORS), gardé une heure.
test("serveur_apercus_du_site", async () => {
  const { creerServeur } = await import("../serveur.js");
  const s = creerServeur({ env: { TMDB_API_KEY: "x", PORT: "8797" }, fetchImpl: async () => new Response("{}", { status: 404 }) });
  const r = await s.route({ url: "/affiche/movie/poster/tmdb%3A550?imdb=tt0137523&s=1.Q0N0G0A03c1&v=3&essai=1", headers: {} });
  assert.equal(r.status, 404);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(r.headers.get("Cache-Control"), "public, max-age=3600");
  assert.equal((await s.route({ url: "/affiche/movie/poster/kitsu:1", headers: {} })).status, 404);
});

// La nuit (tout redessiner après la photo des tendances) passait par le disjoncteur de l'adresse publique (300 dessins
// par minute) : le 27 octobre 2026, il a sauté après ~1 400 affiches, les autres ont gardé les N° de la veille (Bleach
// N°15, N°2 du jour). Les passages du serveur ont leur propre service, sans ce plafond.
test("passages_du_serveur_sans_disjoncteur", async () => {
  const { envDesPassages } = await import("../serveur.js");
  const { disjoncteurDe } = await import("../lib/disjoncteur.js");
  const public_ = disjoncteurDe({ RENDUS_MINUTE: "300", RENDUS_HEURE: "6000" });
  const passages = disjoncteurDe(envDesPassages({ RENDUS_MINUTE: "300", RENDUS_HEURE: "6000", TMDB_API_KEY: "x" }));
  for (let i = 0; i < 9000; i++) { public_.compte(); passages.compte(); }
  assert.ok(public_.plein());
  assert.ok(!passages.plein());
  assert.equal(envDesPassages({ TMDB_API_KEY: "x" }).TMDB_API_KEY, "x");
});

// Les affiches demandées par le Worker (avec la clé) : plafond à part, plus haut que l'adresse publique. Le 1er novembre
// 2026, 34 disjoncteurs en 24 h (6 000 par heure, partagés avec elle) : des affiches d'origine, redemandées ensuite.
test("demandes_du_worker_plafond_a_part", async () => {
  const { envDuWorker, envDuService } = await import("../serveur.js");
  const { disjoncteurDe } = await import("../lib/disjoncteur.js");
  const service = envDuService({ TMDB_API_KEY: "x" });
  const public_ = disjoncteurDe(service), worker = disjoncteurDe(envDuWorker(service));
  for (let i = 0; i < 6000; i++) public_.compte();
  assert.ok(public_.plein());
  for (let i = 0; i < 600; i++) worker.compte();
  assert.ok(worker.plein(), "600 par minute");
  const lent = disjoncteurDe({ ...envDuWorker(service), RENDUS_MINUTE: "1000000000" });
  for (let i = 0; i < 19999; i++) lent.compte();
  assert.ok(!lent.plein(), "moins de 20 000 par heure");
  lent.compte();
  assert.ok(lent.plein(), "20 000 par heure");
  assert.equal(envDuWorker(service).TMDB_API_KEY, "x");
});

// Les notes passent par le disque du serveur : une seule lecture chez MDBList pour deux demandes.
test("serveur_notes_sur_le_disque", async (t) => {
  const { creerServeur } = await import("../serveur.js");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const d = mkdtempSync(join(tmpdir(), "notes-"));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  let appels = 0;
  const s = creerServeur({ env: { RELAIS_KEY: "k", TMDB_API_KEY: "x", MDBLIST_API_KEY: "m", PORT: "8797", NOTES_DISQUE: join(d, "notes.json") },
    fetchImpl: async () => { appels++; return Response.json({ ratings: [{ source: "tomatoes", value: 90 }] }); } });
  const req = { url: "/notes/tt987654.json", headers: { "x-relais-cle": "k" } };
  assert.deepEqual(await (await s.route(req)).json(), { rt: 90, mc: null, lb: null });
  assert.deepEqual(await (await s.route(req)).json(), { rt: 90, mc: null, lb: null });
  assert.equal(appels, 1);
});

// Relancer « tout » à la main (une nuit ratée) : avec la clé seulement, sans attendre la fin.
test("serveur_relance_tout_avec_la_cle", async () => {
  const { creerServeur } = await import("../serveur.js");
  const s = creerServeur({ env: { RELAIS_KEY: "k", TMDB_API_KEY: "x", PORT: "8796" }, fetchImpl: async () => new Response("{}", { status: 404 }) });
  const req = (cle) => ({ url: "/passage?tout=1", headers: cle ? { "x-relais-cle": cle } : {} });
  assert.equal((await s.route(req())).status, 403);
  assert.equal((await s.route(req("mauvaise"))).status, 403);
  assert.equal((await s.route(req("k"))).status, 202);
});

// Titre récent sans VF d'après l'avis du jour (« revoir ») : publié tel quel, et redessiné une heure plus tard (The
// Dog Stars : sans VF à 4 h, en VF dans la journée, resté gris jusqu'au lendemain). Chaque passage : sans compter
// d'essai, il reste à revoir tant que la VF n'est pas là.
test("a_revoir_redessinee_une_heure_plus_tard", async () => {
  const { dessinerTout, dessinerStatique } = await import("../lib/statiques.js");
  const r = await dessinerTout([["/maison/movie/poster/tt1.jpg", 0], ["/maison/movie/poster/tt2.jpg", null]], async () => ({ jpg: Buffer.from("x"), revoir: true }), new Map());
  assert.deepEqual(r.reessais, [["/maison/movie/poster/tt1.jpg", 0, 60], ["/maison/movie/poster/tt2.jpg", 0, 60]]);
  assert.deepEqual(r.faits, []);
  assert.equal(r.nouveaux.size, 1);
  const affiche = async () => new Response(Buffer.from("jpg"), { headers: { "Content-Type": "image/jpeg", "X-Affiche-Etat": "revoir" } });
  const d = await dessinerStatique(affiche, "https://s.test", "/maison/movie/poster/tt1.jpg");
  assert.equal(d.revoir, true);
  assert.equal(d.retard, false);
});

// Le service du serveur demande l'avis VF du jour à l'addon (Lumio, sinon StreamFusion), jamais StreamFusion lui-même.
test("serveur_avec_l_avis_du_jour", async () => {
  const { envDuService } = await import("../serveur.js");
  const e = envDuService({ TMDB_API_KEY: "x", RELAIS_KEY: "k" });
  assert.equal(e.AVIS_DU_JOUR, "on");
  assert.equal(e.STREAMFUSION, "off");
  assert.equal(e.RESERVE, "off");
});

// Un réessai entre dans la file même s'il n'y était pas (affiche redessinée la nuit, « revoir » ou « retard ») : avant,
// seule une demande déjà en file était repoussée, les autres n'étaient jamais redessinées avant la nuit suivante.
// Par lots de 25 (100 valeurs au plus par requête D1).
test("reessai_mis_en_file_meme_absent", async () => {
  const { publierEtEnregistrer } = await import("../lib/statiques.js");
  const requetes = [];
  const cf = { verrouiller: async () => true, liberer: async () => {}, publier: async () => 1,
    sql: async (s, v = []) => { requetes.push([s, v]); return []; } };
  const reessais = Array.from({ length: 30 }, (_, i) => [`/maison/movie/poster/tt${i}.jpg`, 0, 360]);
  await publierEtEnregistrer(cf, new Map(), new Map(), { reessais });
  const mises = requetes.filter(([s]) => s.startsWith("INSERT INTO demandes"));
  assert.equal(mises.length, 2);
  assert.match(mises[0][0], /ON CONFLICT\(chemin\) DO UPDATE SET essais = excluded\.essais, apres = excluded\.apres/);
  assert.equal(mises[0][1].length, 100);
  assert.equal(mises[1][1].length, 20);
  assert.equal(mises[0][1][0], "/maison/movie/poster/tt0.jpg");
});

// La liste de ce qui est en ligne part avec les affiches (un de leurs fichiers, au plus toutes les 30 minutes), plus dans
// la base : le stock plein se renouvelle chaque jour, et ses ~76 000 lignes écrites ont dépassé, le 27 octobre 2026, la
// limite gratuite du compte (l'addon compris). Les affiches retirées sortent aussi de la mémoire.
test("liste_publiee_avec_les_affiches", async () => {
  const { publierEtEnregistrer, lireListe, LISTE, FICHIERS_MAX } = await import("../lib/statiques.js");
  const publies = [], requetes = [];
  const cf = { verrouiller: async () => true, liberer: async () => {}, sql: async (s) => { requetes.push(s); return []; },
    publier: async (fichiers, nouveaux) => { publies.push({ fichiers, nouveaux: new Map(nouveaux) }); return 1; } };
  const affiche = (i, change = false) => [`/maison/movie/poster/tt${i}.jpg`, { chemin: `/maison/movie/poster/tt${i}.jpg`, hash: String(i).padStart(32, "0"), taille: 3, cree: `2026-10-${String(10 + (i % 18)).padStart(2, "0")}`, change }];
  const parChemin = new Map([affiche(1, true), affiche(2)]);
  const liste = { entree: null, t: 0 };
  await publierEtEnregistrer(cf, parChemin, new Map(), { liste });
  const entree = publies[0].fichiers.find((f) => f.chemin === LISTE);
  assert.ok(entree, "la liste est publiée");
  const lue = lireListe(publies[0].nouveaux.get(entree.hash));
  assert.deepEqual(lue.fichiers.map((f) => f.chemin).sort(), ["/maison/movie/poster/tt1.jpg", "/maison/movie/poster/tt2.jpg"]);
  assert.ok(!requetes.some((s) => /fichiers/.test(s)), "rien dans la table fichiers");
  // Moins de 30 minutes après : la même liste, pas renvoyée.
  parChemin.get("/maison/movie/poster/tt2.jpg").change = true;
  await publierEtEnregistrer(cf, parChemin, new Map(), { liste });
  assert.equal(publies[1].fichiers.find((f) => f.chemin === LISTE).hash, entree.hash);
  assert.equal(publies[1].nouveaux.size, 0);
  // Stock plein : les plus anciennes partent, de la mémoire aussi.
  const plein = new Map(Array.from({ length: FICHIERS_MAX + 2 }, (_, i) => affiche(i + 10, i === 0)));
  const r = await publierEtEnregistrer(cf, plein, new Map());
  assert.equal(r.retirees, 2);
  assert.equal(plein.size, FICHIERS_MAX);
  assert.equal(publies[2].fichiers.length, FICHIERS_MAX + 1);
});

// Au démarrage : la plus récente des listes (disque du serveur, publiée) ; sans aucune, l'ancienne table, une fois.
test("liste_relue_sans_la_base", async () => {
  const { chargerListe, contenuListe, lireListe } = await import("../lib/statiques.js");
  const f = (i) => ({ chemin: `/maison/movie/poster/tt${i}.jpg`, hash: "a".repeat(32), taille: 3, cree: "2026-10-27" });
  const lus = [];
  const cf = (publiee) => ({ lireListePubliee: async () => publiee, sql: async (s) => { lus.push(s); return [f(9)]; } });
  const disque = lireListe(contenuListe([f(1)], "2026-10-28T01:00:00Z"));
  const publiee = lireListe(contenuListe([f(2)], "2026-10-28T00:30:00Z"));
  assert.deepEqual((await chargerListe(cf(publiee), () => disque)).map((x) => x.chemin), ["/maison/movie/poster/tt1.jpg"]);
  assert.deepEqual((await chargerListe(cf(publiee), () => { throw new Error("pas de fichier"); })).map((x) => x.chemin), ["/maison/movie/poster/tt2.jpg"]);
  assert.equal(lus.length, 0);
  assert.deepEqual((await chargerListe(cf(null))).map((x) => x.chemin), ["/maison/movie/poster/tt9.jpg"]);
  assert.equal(lus.length, 1);
});

test("titre sans rien à dessiner : l'image de TMDB, pas une erreur", async () => {
  const { dessinerStatique } = await import("../lib/statiques.js");
  const affiche = async () => new Response(null, { status: 302, headers: { Location: "https://image.tmdb.org/t/p/w500/x.jpg", "Vercel-CDN-Cache-Control": "max-age=604800" } });
  const r = await dessinerStatique(affiche, "http://x", "/maison/movie/poster/tt1.jpg", async (u) => new Response(`image ${u}`, { headers: { "Content-Type": "image/jpeg" } }));
  assert.equal(r.jpg.toString(), "image https://image.tmdb.org/t/p/w500/x.jpg");
  assert.equal(r.duree, 604800);
  assert.equal((await dessinerStatique(affiche, "http://x", "/maison/movie/poster/tt1.jpg", async () => { throw new Error("panne"); })).statut, 503);
});
