import { test } from "node:test";
import { empreinte } from "../lib/statiques.js";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { creerReserveDisque } from "../lib/reserve-disque.js";
import { creerServeur } from "../serveur.js";

const HEURE = 3600000, C = "/signature/movie/landscape/tt1.jpg", D = "/maison/movie/poster/tt1.jpg";
const jpg = Buffer.from("image");
function essai(t, opts = {}) {
  const dossier = mkdtempSync(join(tmpdir(), "dessins-"));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const h = { now: Date.UTC(2026, 11, 21, 20) };
  return { dossier, h, r: creerReserveDisque({ dossier, horloge: () => h.now, ...opts }) };
}

test("reserve_relit_puis_perime", async (t) => {
  const { r, h } = essai(t);
  await r.garder(C, { jpg, duree: 7200 });
  const lu = await r.lire(C);
  assert.equal(lu.jpg.toString(), "image");
  assert.equal(lu.fraiche, true);
  assert.equal(await r.lire(D), null, "un style n'est pas l'autre");
  h.now += 2 * HEURE;
  assert.equal(await r.lire(C), null);
});

test("reserve_affiche_stable_montree_trente_jours_revue_apres_trois", async (t) => {
  const { r, h } = essai(t);
  await r.garder(C, { jpg, duree: 604800 });
  await r.garder(D, { jpg, duree: 604800 });
  h.now += 71 * HEURE; assert.equal((await r.lire(C)).fraiche, true);
  h.now += 2 * HEURE; assert.equal((await r.lire(C)).fraiche, false);
  h.now += 5 * 24 * HEURE; assert.equal(await r.lire(D), null);
  assert.ok(await r.lire(C));
  h.now += 23 * 24 * HEURE; assert.equal(await r.lire(C), null);
});

test("reserve_a_revoir_montrable_jusqu_a_la_bascule", async (t) => {
  const { r, h } = essai(t);
  await r.garder(C, { jpg, revoir: true, duree: 3600 }, 8 * 3600);
  h.now += HEURE; assert.equal((await r.lire(C)).fraiche, true);
  h.now += 2 * HEURE; assert.equal((await r.lire(C)).fraiche, false);
  h.now += 5 * HEURE; assert.equal(await r.lire(C), null);
});

test("reserve_en_retard_jamais_gardee_et_remplace_l_ancienne", async (t) => {
  const { r } = essai(t);
  await r.garder(C, { jpg, duree: 7200 });
  await r.garder(C, { jpg, retard: true, duree: 7200 });
  assert.equal(await r.lire(C), null);
});

test("reserve_oublie_un_titre_tous_styles", async (t) => {
  const { r } = essai(t);
  const autre = "/maison/movie/poster/tmdb:1.jpg";
  for (const c of [C, D, autre]) await r.garder(c, { jpg, duree: 7200 });
  await r.oublier("movie", "tt1");
  assert.equal(await r.lire(C), null);
  assert.equal(await r.lire(D), null);
  assert.ok(await r.lire(autre));
});

test("reserve_nettoyer", async (t) => {
  const { r, h, dossier } = essai(t, { octetsMax: 50 });
  mkdirSync(join(dossier, "ancien-code"));
  await r.garder("/maison/movie/poster/tt2.jpg", { jpg, duree: 700 });
  h.now += HEURE;
  await r.garder(C, { jpg, duree: 7200 });
  for (const n of [3, 4]) await r.garder(`/maison/movie/poster/tt${n}.jpg`, { jpg, duree: 86400 });
  // tt2 périmée ; 3 fichiers de 21 octets pour 50 : la plus près de sa fin part.
  assert.equal((await r.nettoyer()).affiches, 2);
  assert.equal(await r.lire(C), null);
  assert.equal(existsSync(join(dossier, "ancien-code")), false);
});

test("serveur_sert_la_reserve_sans_dessiner", async (t) => {
  const dossier = mkdtempSync(join(tmpdir(), "dessins-"));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  let appels = 0;
  const s = creerServeur({ env: { TMDB_API_KEY: "x", PORT: "8794", SERVEUR_URL: "https://srv.test", AFFICHES_PAR_SERVEUR: "on", AFFICHES_STATIQUES: "https://statiques.test", DESSINS_DISQUE: dossier, VUES_DISQUE: join(dossier, "v.json") },
    fetchImpl: async () => { appels++; return new Response("{}", { status: 404 }); } });
  s.enLigne.connu = new Map();
  await s.surDisque.garder(C, { jpg, duree: 7200 });
  const r = await s.route({ url: C, headers: {} });
  assert.equal(r.status, 200);
  assert.equal(await r.text(), "image");
  assert.equal(appels, 0);
  assert.equal(s.etat.relues, 1);
  assert.equal(await s.preparerKalyo(), 0, "déjà fraîche : rien à préparer");
});

test("serie_finie_depuis_longtemps", async () => {
  const { serieFinie } = await import("../lib/statut.js");
  const f = { type: "series", status: "Ended", nextEpisode: null, lastEpisode: "2020-01-01" };
  assert.equal(serieFinie(f, "2026-12-21"), true);
  assert.equal(serieFinie({ ...f, lastEpisode: "2026-12-18" }, "2026-12-21"), false, "nouvel épisode encore affiché");
  assert.equal(serieFinie({ ...f, status: "Returning Series" }, "2026-12-21"), false);
  assert.equal(serieFinie({ ...f, nextEpisode: "2027-01-01" }, "2026-12-21"), false);
});

// Une affiche dessinée pour Nuvio : les deux de Kalyo suivent, sans redemander la fiche à TMDB.
test("serveur_prepare_les_affiches_de_kalyo_derriere_les_autres", async (t) => {
  const sharp = (await import("sharp")).default;
  const image = await sharp({ create: { width: 800, height: 1200, channels: 3, background: "#456" } }).jpeg().toBuffer();
  const dossier = mkdtempSync(join(tmpdir(), "dessins-"));
  t.after(() => rmSync(dossier, { recursive: true, force: true, maxRetries: 5 }));
  const fiches = [];
  const fetchImpl = async (u) => {
    const s = String(u);
    if (s.includes("image.tmdb.org")) return new Response(image, { headers: { "Content-Type": "image/jpeg" } });
    if (/themoviedb\.org\/3\/movie\/tt77\?/.test(s)) {
      fiches.push(s);
      return Response.json({ id: 77, title: "Essai", original_language: "en", release_date: "1990-01-01", poster_path: "/p.jpg", backdrop_path: "/b.jpg", genres: [], external_ids: { imdb_id: "tt77" }, images: { posters: [{ file_path: "/p.jpg", iso_639_1: null }], backdrops: [{ file_path: "/b.jpg", iso_639_1: null }], logos: [] } });
    }
    return new Response("{}", { status: 404 });
  };
  const s = creerServeur({ env: { TMDB_API_KEY: "x", PORT: "8793", SERVEUR_URL: "https://srv.test", AFFICHES_PAR_SERVEUR: "on", AFFICHES_STATIQUES: "https://statiques.test", DESSINS_DISQUE: dossier, VUES_DISQUE: join(dossier, "v.json") }, fetchImpl });
  s.enLigne.connu = new Map();
  assert.equal((await s.route({ url: "/maison/movie/poster/tt77.jpg", headers: {} })).status, 200);
  for (let i = 0; i < 150 && s.etat.prevues < 2; i++) await new Promise((ok) => setTimeout(ok, 100));
  assert.equal(s.etat.prevues, 2);
  assert.equal(fiches.length, 1, "la fiche de TMDB relue en mémoire");
});

// Cliff Booth, « DÈS LE 23 DÉC. » en gris, ressorti par l'appareil le 27 décembre 2026 alors que le film était là.
test("une_affiche_datee_n_est_jamais_ressortie_perimee_par_l_appareil", async (t) => {
  const { dossier, r, h } = essai(t);
  const films = { calme: "tt1", datee: "tt2", aRevoir: "tt3" };
  const lien = (id, style = "signature") => `/${style}/movie/landscape/${id}.jpg`;
  for (const style of ["signature", "maison"]) {
    await r.garder(lien(films.calme, style), { jpg, duree: 604800 });
    await r.garder(lien(films.datee, style), { jpg, duree: 7200 });
    await r.garder(lien(films.aRevoir, style), { jpg, revoir: true, duree: 3600 }, 8 * 3600);
  }
  const s = creerServeur({ horloge: () => h.now, env: { TMDB_API_KEY: "x", PORT: "8798", SERVEUR_URL: "https://srv.test", AFFICHES_PAR_SERVEUR: "on", AFFICHES_STATIQUES: "https://statiques.test", DESSINS_DISQUE: dossier, LISTE_DISQUE: join(dossier, "..", "x-liste.json") },
    fetchImpl: async () => new Response("image", { headers: { "Content-Type": "image/jpeg" } }) });
  // « maison » : en ligne ; « signature » : seulement sur le disque
  s.enLigne.connu = new Map(Object.values(films).map((id) => [lien(id, "maison"), { chemin: lien(id, "maison"), hash: empreinte(jpg) }]));
  for (const style of ["signature", "maison"]) {
    const garde = async (id) => (await s.route({ url: lien(id, style), headers: {} })).headers.get("Cache-Control");
    assert.match(await garde(films.calme), /stale-while-revalidate=604800$/, style);
    assert.equal(await garde(films.datee), "public, max-age=300", style);
    assert.equal(await garde(films.aRevoir), "public, max-age=300", style);
  }
});
