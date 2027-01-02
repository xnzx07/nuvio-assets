import { test, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { shortDate } from "../worker/addon/notes-series.js";
import worker, { oublierAvis, lireVfPhoto, avecAvisDuJour, tourneeVfq, tourneeVeille, joursVffCommuns, arriveesVff } from "../worker/index.js";
import { fakeD1 } from "./support/d1.mjs";

let store, appels, env;
beforeEach(() => {
  oublierAvis();
  store = new Map();
  appels = [];
  globalThis.caches = { default: {
    match: async (req) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
    put: async (req, res) => { store.set(req.url, await res.text()); },
  } };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith("https://sf.test/c/stream/")) {
      appels.push(u);
      return new Response(JSON.stringify({ streams: u.includes("tt802") ? [{ name: "Stream-Fusion", title: "Aucun résultat trouvé, 4 exclus" }]
        : [{ name: "instant / AllDebrid / (2160p)", title: "Film.2026.MULTi.VFF.2160p.WEB.DV" }] }));
    }
    return new Response("{}");
  };
  env = { TMDB_API_KEY: "tmdb", RELAIS_KEY: "cle-relais", STREAMFUSION_URL: "https://sf.test/c/manifest.json", SF_PLAFOND: "2", LIENS: fakeD1() };
});
const ctx = { waitUntil: () => {} };
// La réserve de la photo tombe après 7 h à Paris : ces tests fixent l'heure.
const aHeure = async (iso, fn) => { const h = mock.method(Date, "now", () => Date.parse(iso)); try { return await fn(); } finally { h.mock.restore(); } };
const LA_NUIT = "2026-11-01T02:00:00Z";
// Une tournée « n » heures plus tard (une tournée ne relit pas un film lu depuis moins de 2 h).
const plusTard = (n, fn) => aHeure(new Date(Date.now() + n * 3600000).toISOString(), fn);
const sf = (video, cle = "cle-relais", e = env) => worker.fetch(new Request(`https://x/sf/${video}.json`, { headers: cle ? { "X-Relais-Cle": cle } : {} }), e, ctx);

// L'avis de StreamFusion pour le service d'affiches : seulement avec la clé du relais ; gardé un jour (un titre n'est
// demandé qu'une fois) ; jamais au-delà du plafond du jour (ici 2), même pour un titre nouveau.
test("streamfusion_avis_cle_cache_et_plafond", async () => {
  assert.equal((await sf("movie/tt801", null)).status, 403);
  assert.equal((await sf("movie/tt801", "mauvaise")).status, 403);
  assert.equal(appels.length, 0);
  assert.deepEqual(await (await sf("movie/tt801")).json(), { vf: true, sources: 1, qualite: { u: 1, x: "DV", p: 0, f: 0, a: 0 }, vff: true });
  assert.deepEqual(await (await sf("movie/tt801")).json(), { vf: true, sources: 1, qualite: { u: 1, x: "DV", p: 0, f: 0, a: 0 }, vff: true });
  assert.equal(appels.length, 1, "gardé : pas redemandé");
  assert.deepEqual(await (await sf("series/tt802:1:1")).json(), { vf: false, sources: 4 });
  assert.deepEqual(await (await sf("movie/tt803")).json(), { plafond: true });
  assert.equal(appels.length, 2, "plafond : StreamFusion pas appelé");
  // Sans clé du relais réglée, ou sans StreamFusion : rien.
  assert.equal((await sf("movie/tt804", "cle-relais", { ...env, RELAIS_KEY: "" })).status, 403);
  assert.deepEqual(await (await sf("movie/tt805", "cle-relais", { ...env, STREAMFUSION_URL: "" })).json(), { plafond: true });
});

// Filmé dans une salle de cinéma (CAM, TS) : pas une sortie, ni VF ni sources (Tombé du ciel, au cinéma : « FRENCH
// CAM » seulement). Les vraies sources à côté comptent seules.
test("streamfusion_sans_les_flux_filmes_en_salle", async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (!u.startsWith("https://sf.test/c/stream/")) return new Response("{}");
    return new Response(JSON.stringify({ streams: u.includes("tt811")
      ? [{ name: "instant / AllDebrid / (1080p)", title: "Tombe.Du.Ciel.2026.1080p.FRENCH.CAM.x264-FS" }, { name: "instant / AllDebrid / (720p)", title: "Tombe.du.Ciel.2026.FRENCH.HDTS" }]
      : [{ name: "instant / AllDebrid / (1080p)", title: "Film.2026.FRENCH.CAM" }, { name: "instant / AllDebrid / (1080p)", title: "Film.2026.MULTi.VFF.1080p.WEB" }] }));
  };
  const e = { ...env, SF_PLAFOND: "10" };
  assert.deepEqual(await (await sf("movie/tt811", "cle-relais", e)).json(), { vf: false, sources: 0 });
  assert.deepEqual(await (await sf("movie/tt812", "cle-relais", e)).json(), { vf: true, sources: 1, qualite: { u: 0, x: null, p: 0, f: 1, a: 0 }, vff: true });
});

// Un fichier japonais marqué 🇫🇷 par StreamFusion (Godzilla Minus Zero, 26 déc. 2026) : une source, pas une VF. Le français
// lu dans le fichier (« ✓ »), ou dit par le nom, reste une VF ; un mot du titre n'est pas une langue.
test("streamfusion_un_nom_japonais_n_est_pas_une_vf", async () => {
  const noms = {
    tt814: "Godzilla.Minus.Zero.2026.JAPANESE.WEBDL-720p.8bit.x264.AAC.2.0-rothebehap\n🔊 🇫🇷  ☠️ rothebehap\n🔍 V3X - Cache 💾 1.04GB",
    tt815: "Film.2026.JAPANESE.1080p.WEB-DL.x264-ABC\n🔊 🇫🇷 • 🇯🇵   ✓  ☠️ ABC",
    tt816: "Film.2026.KOREAN.MULTi.1080p.WEB-DL.x264-ABC\n🔊 🇫🇷",
    tt817: "The.German.Doctor.2026.FRENCH.1080p.WEB-DL.x264-ABC\n🔊 🇫🇷",
    tt818: "The.German.Doctor.2026.1080p.WEB-DL.x264-ABC\n🔊 🇫🇷",
  };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (!u.startsWith("https://sf.test/c/stream/")) return new Response("{}");
    return Response.json({ streams: [{ name: "⚡instant\nAllDebrid\n(720p)", description: noms[(/tt\d+/.exec(u) || [])[0]], url: "https://sf.test/play" }] });
  };
  const e = { ...env, SF_PLAFOND: "10" };
  assert.deepEqual(await (await sf("movie/tt814", "cle-relais", e)).json(), { vf: false, sources: 1 });
  for (const id of ["tt815", "tt816", "tt817", "tt818"]) assert.equal((await (await sf(`movie/${id}`, "cle-relais", e)).json()).vf, true, id);
});

// Un seul fichier, ni 1080p ni 4K, pour un film sorti depuis moins d'un an : il ne prouve rien (Godzilla Minus Zero, 26 déc.
// 2026 : un « 720p » seul). Pas d'avis : Torrentio et les dates décident (Onslaught : un seul fichier ici, 30 en français chez
// Torrentio). Relu comme un « pas de VF ». Un vieux film, un film français, une série, une VFF dans le nom : rien ne change.
test("un_seul_fichier_sans_1080p_ne_prouve_pas_la_vf", async () => {
  const jour = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const films = {
    tt8201: { release_date: jour(-60), original_language: "ja" }, tt8202: { release_date: jour(-60), original_language: "en" },
    tt8203: { release_date: jour(-60), original_language: "en" }, tt8204: { release_date: jour(-60), original_language: "en" },
    tt8205: { release_date: "2004-05-01", original_language: "en" }, tt8206: { release_date: jour(-60), original_language: "fr" },
  };
  const petit = "Film.FRENCH.720p.WEB-DL.x264-ABC\n🔊 🇫🇷", grand = "Film.FRENCH.1080p.WEB-DL.x264-ABC\n🔊 🇫🇷";
  const noms = { tt8202: [grand], tt8203: [petit, "Film.FRENCH.720p.WEB-DL.x264-DEF\n🔊 🇫🇷"], tt8204: ["Film.MULTi.VFF.720p.WEB-DL.x264-ABC\n🔊 🇫🇷"] };
  let plein = false;
  globalThis.fetch = async (url) => {
    const u = String(url), id = (/tt\d+/.exec(u) || [])[0];
    if (u.includes("api.themoviedb.org/3/find/")) return Response.json({ movie_results: films[id] ? [{ id: 1, ...films[id] }] : [] });
    if (!u.startsWith("https://sf.test/c/stream/")) return new Response("{}");
    appels.push(u);
    return Response.json({ streams: (plein ? [grand, petit] : noms[id] || [petit]).map((description) => ({ name: "⚡instant\nAllDebrid", description, url: "https://sf.test/play" })) });
  };
  const e = { ...env, SF_PLAFOND: "50" };
  const lire = async (cle) => (await sf(cle, "cle-relais", e)).json();
  assert.deepEqual(await lire("movie/tt8201"), { erreur: true }, "un seul 720p, film récent : pas d'avis");
  assert.deepEqual(await lire("movie/tt8201"), { erreur: true });
  assert.equal(appels.length, 1, "gardé : pas redemandé");
  for (const cle of ["movie/tt8202", "movie/tt8203", "movie/tt8204", "movie/tt8205", "movie/tt8206", "movie/tt8207", "series/tt8208:1:1"]) assert.equal((await lire(cle)).vf, true, cle);
  // Une rangée : Torrentio garde la main, qu'il ait vu du français ou non.
  const f = { ...e, LUMIO_URL: "https://lumio.muet/p/manifest.json", LUMIO_PLAFOND: "0" };
  for (const vf of [true, false]) {
    const rangee = new Map([["tt8201", { vf, sources: 22 }]]);
    await avecAvisDuJour(f, rangee, [["tt8201", "movie/tt8201"]]);
    assert.deepEqual(rangee.get("tt8201"), { vf, sources: 22 });
  }
  // La vraie VF arrive : vue quatre heures plus tard, avec son jour d'arrivée.
  plein = true;
  await plusTard(4, async () => { const a = await lire("movie/tt8201"); assert.equal(a.vf, true); assert.ok(a.vfDepuis); });
  // Relue plus tard, avec un seul petit fichier encore là : une VF déjà vue ne disparaît pas.
  plein = false;
  await plusTard(24 * 8, async () => {
    const avant = appels.length, a = await lire("movie/tt8201");
    assert.equal(appels.length, avant + 1, "relue");
    assert.equal(a.vf, true);
    assert.equal(a.sources, 2);
  });
});

// « Aucun résultat » sans source écartée (film sorti en numérique la veille, pas encore de fichier : 空枪) : pas de VF,
// compté comme une source en VO, pour que la date ne décide pas seule. Et le compte par origine.
test("streamfusion_aucun_resultat_veut_dire_sans_vf", async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (!u.startsWith("https://sf.test/c/stream/")) return new Response("{}");
    appels.push(u);
    return new Response(JSON.stringify({ streams: [{ name: "Stream-Fusion", title: "Aucun résultat trouvé" }] }));
  };
  const e = { ...env, SF_PLAFOND: "1" };
  assert.deepEqual(await (await sf("movie/tt821", "cle-relais", e)).json(), { vf: false, sources: 1 });
  assert.deepEqual(await (await sf("movie/tt822", "cle-relais", e)).json(), { plafond: true });
  const jour = [...e.LIENS.budget.keys()].find((k) => /^\d{4}-\d{2}-\d{2}$/.test(k));
  assert.equal(e.LIENS.budget.get(jour), 1);
  assert.equal(e.LIENS.budget.get(`${jour}:affiches`), 1);
  assert.equal(e.LIENS.budget.get(`${jour}:refus`), 1);
});

// Lumio (LUMIO_URL : un profil réglé sur les langues vérifiées, sans VFQ) donne l'avis VF en premier : il lit la langue
// dans le fichier (By Any Means, en VFQ seulement : « aucune ne passe vos filtres »). StreamFusion n'est demandé, et
// compté dans son plafond, que si Lumio ne répond pas (panne, ou un message qui ne dit rien de la VF).
test("lumio_d_abord_streamfusion_en_secours", async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith("https://lumio.test/p/stream/")) {
      appels.push(u);
      if (u.includes("tt831")) return Response.json({ streams: [
        { name: "[AD⚡️] Lumio", description: "4K • WEB-DL • DV | 🇫🇷 🇬🇧 ✓ | 🔎 C411 | 🗂️ Film.2026.MULTi.VF2.2160p.WEB.DV.mkv", url: "https://lumio.test/play/a" },
        { name: "[AD⚡️] Lumio", description: "1080p • WEB-DL | 🇫🇷 ✓ | 🗂️ Film.2026.FRENCH.1080p.WEB.mkv", url: "https://lumio.test/play/b" }] });
      if (u.includes("tt832")) return Response.json({ streams: [{ name: "⚙️ Lumio", description: "68 sources, mais aucune ne passe vos filtres\nAssouplissez « Seulement les langues vérifiées »." }] });
      if (u.includes("tt833")) return new Response("panne", { status: 502 });
      // Rien du tout (film encore au cinéma : Resident Evil, L'Odyssée) : un message sans lien de lecture.
      if (u.includes("tt835")) return Response.json({ streams: [{ name: "🔴 Lumio", description: "Aucune source trouvée pour ce titre", externalUrl: "https://lumio.test/configure" }] });
      // Un fichier MULTI sans français lu dedans (The Mongoose, 4 nov. 2026) : « 🌍 🇬🇧 », pas de 🇫🇷. Pas une VF.
      if (u.includes("tt836")) return Response.json({ streams: [
        { name: "[AD⚡️] Lumio", description: "4K • WEB-DL • DV • HDR10 • 📶 9,9 Mb/s\n🌍 🇬🇧 • 💾 7,4 Go • 🔎 DMM\n🗂️ The.Mongoose.2026.MULTI.2160p.SREENER.WEB.DL.HDR.DV.HEVC.DDP5.1-MAXX.mkv", url: "https://lumio.test/play/m" }] });
      // Des sous-titres seulement (« 💬 », Scene, 8 déc. 2026) : pas de drapeau, nom muet. Pas une VF.
      if (u.includes("tt839")) return Response.json({ streams: [
        { name: "[AD⚡️] Lumio", description: "4K • WEB-DL • 📶 16 Mb/s\n💬 • 💾 18,2 Go • 🔎 C411\n🗂️ Scene.2026.2160p.NF.WEB-DL.DDP5.1.H.265-TeamXEBEC.mkv", url: "https://lumio.test/play/s" }] });
      if (u.includes("tt837")) return Response.json({ streams: [
        { name: "[AD⚡️] Lumio", description: "1080p • WEB-DL • 📶 4,4 Mb/s\n🇫🇷 🇬🇧 ✓ • 💾 3,1 Go • 🔎 V3X\n🗂️ Thief.1981.MULTi.1080p.WEB.H265-CHiLL.mkv", url: "https://lumio.test/play/t" }] });
      if (u.includes("tt838")) return Response.json({ streams: [
        { name: "[AD⚡️] Lumio", description: "1080p • WEB-DL\n🇫🇷 🇬🇧 ✓\n🗂️ 1917.2019.MULTi.1080p.BluRay.x264.mkv", url: "https://lumio.test/play/u" }] });
    }
    if (u.includes("api.themoviedb.org/3/find/tt837")) return Response.json({ movie_results: [{ release_date: "2026-07-10" }] });
    if (u.includes("api.themoviedb.org/3/find/tt838")) return Response.json({ movie_results: [{ release_date: "2019-12-25" }] });
    if (u.startsWith("https://lumio.test/p/stream/")) {
      return Response.json({ streams: [{ name: "⚙️ Lumio", description: "Votre clé AllDebrid a expiré." }] });
    }
    if (u.startsWith("https://sf.test/c/stream/")) {
      appels.push(u);
      return Response.json({ streams: [{ name: "instant / AllDebrid / (1080p)", title: "Film.2026.MULTi.VFF.1080p.WEB" }] });
    }
    return new Response("{}");
  };
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json", SF_PLAFOND: "10" };
  const parSf = { vf: true, sources: 1, qualite: { u: 0, x: null, p: 0, f: 1, a: 0 }, vff: true };
  assert.deepEqual(await (await sf("movie/tt831", "cle-relais", e)).json(), { vf: true, sources: 2, qualite: { u: 1, x: "DV", p: 0, f: 1, a: 0 }, vff: true });
  assert.deepEqual(await (await sf("movie/tt832", "cle-relais", e)).json(), { vf: false, sources: 68 });
  assert.deepEqual(await (await sf("movie/tt835", "cle-relais", e)).json(), { vf: false, sources: 1 });
  assert.deepEqual(await (await sf("movie/tt836", "cle-relais", e)).json(), { vf: false, sources: 1 });
  assert.deepEqual(await (await sf("movie/tt839", "cle-relais", e)).json(), { vf: false, sources: 1 });
  // Le seul fichier est celui d'un autre film (The Isolate Thief, 2026 : « Thief.1981 ») : écarté, pas de VF.
  assert.deepEqual(await (await sf("movie/tt837", "cle-relais", e)).json(), { vf: false, sources: 0 });
  // Une année dans le titre (« 1917 », sorti en 2019) : gardé.
  assert.equal((await (await sf("movie/tt838", "cle-relais", e)).json()).vf, true);
  assert.ok(!appels.some((u) => u.startsWith("https://sf.test")), "Lumio a répondu : StreamFusion pas demandé");
  assert.deepEqual(await (await sf("movie/tt833", "cle-relais", e)).json(), parSf);
  assert.deepEqual(await (await sf("series/tt834:2:1", "cle-relais", e)).json(), parSf);
  assert.equal(appels.filter((u) => u.startsWith("https://sf.test")).length, 2);
  assert.ok(appels.includes("https://lumio.test/p/stream/series/tt834:2:1.json"));
});

// Un « pas de VF » ne tient que 3 heures : la VF sort souvent le jour même de la sortie numérique (The Dog Stars, gris
// toute la journée du 27 octobre avec l'avis de 4 h). Une VF trouvée, elle, n'est pas redemandée dans la journée.
test("pas_de_vf_redemande_trois_heures_plus_tard", async () => {
  let vf = false;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (!u.startsWith("https://lumio.test/p/stream/")) return new Response("{}");
    appels.push(u);
    return Response.json({ streams: vf ? [{ name: "[AD⚡️] Lumio", description: "1080p • WEB-DL | 🇫🇷 ✓", url: "https://lumio.test/play/c" }]
      : [{ name: "⚙️ Lumio", description: "12 sources, mais aucune ne passe vos filtres" }] });
  };
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json" };
  const debut = Date.parse("2026-10-27T04:00:00Z");
  const horloge = mock.method(Date, "now", () => debut);
  try {
    assert.equal((await (await sf("movie/tt841", "cle-relais", e)).json()).vf, false);
    vf = true;
    horloge.mock.mockImplementation(() => debut + 2 * 3600000);
    assert.equal((await (await sf("movie/tt841", "cle-relais", e)).json()).vf, false, "gardé moins de 3 h");
    horloge.mock.mockImplementation(() => debut + 3 * 3600000 + 1000);
    assert.equal((await (await sf("movie/tt841", "cle-relais", e)).json()).vf, true, "redemandé après 3 h");
    vf = false;
    horloge.mock.mockImplementation(() => debut + 13 * 3600000);
    assert.equal((await (await sf("movie/tt841", "cle-relais", e)).json()).vf, true, "une VF trouvée reste dans la journée");
    assert.equal(appels.length, 2);
  } finally { horloge.mock.restore(); }
});

// La mémoire commune (D1) : un titre demandé dans un centre de données Cloudflare ne l'est plus dans un autre (chacun
// a sa propre Cache API). Le 27 octobre, le même titre partait chez Lumio depuis Paris, Francfort, Londres…
test("avis_gardes_pour_tous_les_centres_de_donnees", async () => {
  assert.equal((await (await sf("movie/tt851")).json()).vf, true);
  assert.equal(appels.length, 1);
  assert.ok(env.LIENS.avis.has("movie/tt851"), "écrit dans la mémoire commune");
  store.clear(); // un autre centre de données : sa Cache API est vide
  assert.equal((await (await sf("movie/tt851")).json()).vf, true);
  assert.equal(appels.length, 1, "lu dans la mémoire commune, pas redemandé");
});

// Une VF trouvée ne disparaît pas : gardée 7 jours. « Pas de VF » : 3 heures pendant les 7 premiers jours où le titre est
// vu sans VF (elle arrive souvent le jour de la sortie numérique), puis un jour (sorti depuis longtemps sans VF).
test("vf_gardee_sept_jours_pas_de_vf_trois_heures_puis_un_jour", async () => {
  let vf = false;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (!u.startsWith("https://sf.test/c/stream/")) return new Response("{}");
    appels.push(u);
    return Response.json({ streams: vf ? [{ name: "instant / AllDebrid / (1080p)", title: "Film.2026.MULTi.VFF.1080p.WEB" }]
      : [{ name: "Stream-Fusion", title: "Aucun résultat trouvé, 3 exclus" }] });
  };
  const e = { ...env, SF_PLAFOND: "100" };
  const h = 3600000, debut = Date.parse("2026-10-20T10:00:00Z");
  const horloge = mock.method(Date, "now", () => debut);
  const lire = async (decalage) => { horloge.mock.mockImplementation(() => debut + decalage); return (await (await sf("movie/tt861", "cle-relais", e)).json()).vf; };
  try {
    assert.equal(await lire(0), false);
    assert.equal(await lire(2 * h), false);
    assert.equal(appels.length, 1, "gardé moins de 3 h");
    assert.equal(await lire(3 * h + 1000), false);
    assert.equal(appels.length, 2, "redemandé après 3 h");
    // Sept jours sans VF : plus qu'une fois par jour.
    assert.equal(await lire(7 * 24 * h + 1000), false);
    assert.equal(appels.length, 3);
    assert.equal(await lire(7 * 24 * h + 5 * h), false);
    assert.equal(appels.length, 3, "vu sans VF depuis 7 jours : gardé un jour");
    vf = true;
    assert.equal(await lire(8 * 24 * h + 2000), true);
    assert.equal(appels.length, 4, "redemandé le lendemain : la VF est là");
    vf = false;
    assert.equal(await lire(14 * 24 * h), true, "une VF trouvée reste 7 jours");
    assert.equal(appels.length, 4);
    assert.equal(await lire(15 * 24 * h + 3000), false);
    assert.equal(appels.length, 5, "redemandée après 7 jours");
  } finally { horloge.mock.restore(); }
});

// Une VF (VFF prouvée ou non) ne disparaît pas parce qu'on ne peut pas la relire : passé ses 7 jours, plafond atteint
// ou débrideur muet, l'ancien avis reste un an (I Want Your Sex, le 27 novembre 2026 : VFF vue par Lumio, avis périmé,
// plafond pris à minuit, la fiche retombait sur Torrentio, « Dispo vers le 29 nov. », et l'Agenda d'AppTV la rangeait
// au 29). Un avis qu'on relit pour de bon suit la nouvelle réponse (vf_gardee_sept_jours…).
test("vf_gardee_quand_on_ne_peut_pas_la_relire", async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (!u.startsWith("https://sf.test/c/stream/")) return new Response("{}");
    appels.push(u);
    return Response.json({ streams: [{ name: "instant / AllDebrid / (1080p)", title: "Film.2026.MULTi.VFF.1080p.WEB" }] });
  };
  const e = { ...env, SF_PLAFOND: "100" }, muet = { ...e, STREAMFUSION_URL: "" };
  const j = 86400000, debut = Date.parse("2026-11-10T10:00:00Z");
  const horloge = mock.method(Date, "now", () => debut);
  const lire = async (jours, x = e, video = "movie/tt881") => {
    horloge.mock.mockImplementation(() => debut + jours * j);
    return (await sf(video, "cle-relais", x)).json();
  };
  try {
    assert.equal((await lire(0)).vff, true);
    store.clear(); // le cache du centre de données a expiré : seule la mémoire commune reste
    const plusTard = await lire(17, muet);
    assert.equal(plusTard.vf, true, "VFF prouvée gardée sans relecture possible");
    assert.equal(plusTard.vff, true);
    // Une VF sans preuve de VFF (tt882 : FRENCH, sans TRUEFRENCH ni VFF) : gardée aussi, sans VFF.
    globalThis.fetch = async () => Response.json({ streams: [{ name: "instant / AllDebrid / (1080p)", title: "Film.2026.FRENCH.1080p.WEB" }] });
    assert.equal((await lire(0, e, "movie/tt882")).vf, true);
    store.clear();
    const vf = await lire(17, muet, "movie/tt882");
    assert.equal(vf.vf, true, "VF sans preuve gardée");
    assert.equal(vf.vff, undefined);
    // Un an plus tard : plus rien.
    store.clear();
    assert.deepEqual(await lire(366, muet), { plafond: true });
    // Un avis d'un ancien format (lu avec des règles plus lâches) : 7 jours seulement.
    e.LIENS.avis.set("movie/tt883", { cle: "movie/tt883", avis: JSON.stringify({ vf: true, sources: 3, l: 3 }), t: debut, depuis: null });
    assert.deepEqual(await lire(8, muet, "movie/tt883"), { plafond: true }, "ancien format : périmé");
  } finally { horloge.mock.restore(); }
});

// Lumio a son plafond (LUMIO_PLAFOND, 50 par défaut) : au-delà, StreamFusion, dans le sien. Un plafond atteint est
// retenu : plus de demande ni d'écriture en base pour rien.
test("lumio_plafonne_et_plafond_retenu", async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith("https://lumio.test/p/stream/")) {
      appels.push(u);
      return Response.json({ streams: [{ name: "[AD⚡️] Lumio", description: "1080p • WEB-DL | 🇫🇷 ✓", url: "https://lumio.test/play/x" }] });
    }
    if (u.startsWith("https://sf.test/c/stream/")) {
      appels.push(u);
      return Response.json({ streams: [{ name: "instant / AllDebrid / (1080p)", title: "Film.2026.MULTi.VFF.1080p.WEB" }] });
    }
    return new Response("{}");
  };
  // 5 au total : 3 réservés à la photo, 2 pour les affiches.
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json", LUMIO_PLAFOND: "5", SF_PLAFOND: "1" };
  await aHeure(LA_NUIT, async () => {
    for (const id of ["tt871", "tt872", "tt873"]) assert.equal((await (await sf(`movie/${id}`, "cle-relais", e)).json()).vf, true);
    assert.equal(appels.filter((u) => u.startsWith("https://lumio.test")).length, 2, "Lumio : 2 au plus");
    assert.ok(appels.includes("https://sf.test/c/stream/movie/tt873.json"), "le troisième chez StreamFusion");
    assert.deepEqual(await (await sf("movie/tt874", "cle-relais", e)).json(), { plafond: true });
    const ecrites = e.LIENS.ecritures.length;
    assert.deepEqual(await (await sf("movie/tt875", "cle-relais", e)).json(), { plafond: true });
    assert.deepEqual(await (await sf("movie/tt876", "cle-relais", e)).json(), { plafond: true });
    assert.equal(e.LIENS.ecritures.length, ecrites, "plafonds atteints : plus rien d'écrit");
    assert.equal(appels.length, 3);
    const jour = [...e.LIENS.budget.keys()].find((k) => /^\d{4}-\d{2}-\d{2}$/.test(k));
    assert.equal(e.LIENS.budget.get(`lumio:${jour}`), 2);
    assert.equal(e.LIENS.budget.get(jour), 1);
    // Plusieurs titres d'un coup, plafond presque atteint : ce qui reste, pas rien.
    oublierAvis();
    const f = { ...e, LUMIO_PLAFOND: "6", SF_PLAFOND: "1" };
    appels.length = 0;
    assert.equal((await (await sf("movie/tt877", "cle-relais", f)).json()).vf, true);
    assert.equal(f.LIENS.budget.get(`lumio:${jour}`), 3);
  });
});

// Torrentio sûr (un fichier TRUEFRENCH, VFF… : vff) : ni Lumio ni StreamFusion pour ce titre, sa qualité VF suffit.
test("torrentio_sur_pas_de_demande_au_debrideur", async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/vf.json")) return Response.json({
      "movie/tt881": { vf: true, sources: 3, langue: "multi", vff: true, vfq: { u: 1, x: "DV", p: 0, f: 1, a: 1 } },
      "movie/tt882": { vf: true, sources: 2, langue: "vf" },
      "movie/tt883": { vf: false, sources: 4, langue: "vo" } });
    if (u.startsWith("https://lumio.test/p/stream/")) {
      appels.push(u);
      return Response.json({ streams: [{ name: "⚙️ Lumio", description: "9 sources, mais aucune ne passe vos filtres" }] });
    }
    return new Response("{}");
  };
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json", AFFICHES_URL: "https://affiches.test" };
  const lus = await lireVfPhoto(e, ["movie/tt881", "movie/tt882", "movie/tt883"]);
  assert.deepEqual(appels.sort(), ["https://lumio.test/p/stream/movie/tt882.json", "https://lumio.test/p/stream/movie/tt883.json"]);
  assert.equal(lus.get("movie/tt881").vf, true);
  assert.deepEqual(lus.get("movie/tt881").qualite, { u: 1, x: "DV", p: 0, f: 1, a: 1 });
  assert.equal(lus.get("movie/tt882").vf, false, "FRENCH seul : Lumio a lu la piste (VFQ)");
  // Les rangées et les fiches : pareil.
  appels.length = 0;
  const rangee = new Map([["tt881", { vf: true, sources: 3, vff: true }], ["tt884", { vf: true, sources: 1 }]]);
  await avecAvisDuJour(e, rangee, [["tt881", "movie/tt881"], ["tt884", "movie/tt884"]]);
  assert.deepEqual(appels, ["https://lumio.test/p/stream/movie/tt884.json"]);
  assert.equal(rangee.get("tt881").vf, true);
  assert.equal(rangee.get("tt884").vf, false);
});

// Une part de chaque plafond réservée à la photo des tendances (60 % de Lumio) : le 28 octobre, les rangées de minuit
// avaient pris les 50 demandes Lumio et les 100 StreamFusion avant la photo de 4 h UTC, jugée par Torrentio seul.
test("part_du_plafond_reservee_a_la_photo", async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/vf.json")) return Response.json({});
    if (u.startsWith("https://lumio.test/p/stream/")) {
      appels.push(u);
      return Response.json({ streams: [{ name: "[AD⚡️] Lumio", description: "1080p • WEB-DL | 🇫🇷 ✓", url: "https://lumio.test/play/x" }] });
    }
    return new Response("{}");
  };
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json", LUMIO_PLAFOND: "5", STREAMFUSION_URL: "", AFFICHES_URL: "https://affiches.test" };
  await aHeure(LA_NUIT, async () => {
    for (const id of ["tt891", "tt892", "tt893"]) await sf(`movie/${id}`, "cle-relais", e);
    assert.equal(appels.length, 2, "les affiches : 2 sur 5");
    const lus = await lireVfPhoto(e, ["movie/tt894", "movie/tt895", "movie/tt896", "movie/tt897"]);
    assert.equal(appels.length, 5, "la photo : les 3 réservés");
    assert.equal([...lus.values()].filter((x) => x.vf).length, 3);
    const jour = [...e.LIENS.budget.keys()].find((k) => /^lumio:\d{4}-\d{2}-\d{2}$/.test(k));
    assert.equal(e.LIENS.budget.get(jour), 5);
    assert.equal(e.LIENS.budget.get(`${jour}:photo`), 3);
  });
});

// La photo passée, ce qu'elle n'a pas pris sert aux rangées et aux affiches : le 29 octobre, 17 demandes Lumio et 40
// StreamFusion réservées sont restées sans emploi, et les affiches n'ont eu aucun avis de la journée.
test("reserve_de_la_photo_liberee_le_matin", async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (!u.startsWith("https://lumio.test/p/stream/")) return new Response("{}");
    appels.push(u);
    return Response.json({ streams: [{ name: "[AD⚡️] Lumio", description: "1080p • WEB-DL | 🇫🇷 ✓", url: "https://lumio.test/play/x" }] });
  };
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json", LUMIO_PLAFOND: "5", STREAMFUSION_URL: "" };
  const demander = (id) => sf(`movie/${id}`, "cle-relais", e).then((r) => r.json());
  await aHeure(LA_NUIT, async () => {
    assert.equal((await demander("tt901")).vf, true);
    assert.equal((await demander("tt902")).vf, true);
    assert.deepEqual(await demander("tt903"), { plafond: true }, "la nuit : 2 sur 5");
  });
  // 6 h 30 à Paris (5 h 30 UTC) : la photo n'est peut-être pas finie, la réserve tient.
  await aHeure("2026-11-01T05:30:00Z", async () => assert.deepEqual(await demander("tt904"), { plafond: true }));
  // 7 h à Paris : le reste est libre, sauf la part gardée aux films déjà vus sans VF (1 sur 5, jusqu'à 20 h).
  await aHeure("2026-11-01T06:00:00Z", async () => {
    for (const id of ["tt905", "tt906"]) assert.equal((await demander(id)).vf, true);
    assert.deepEqual(await demander("tt907"), { plafond: true }, "la part des relectures");
  });
  // 20 h à Paris : jusqu'au plafond total.
  await aHeure("2026-11-01T19:00:00Z", async () => {
    assert.equal((await demander("tt907")).vf, true);
    assert.deepEqual(await demander("tt908"), { plafond: true }, "jamais plus que le total");
  });
  assert.equal(appels.length, 5);
});

// De la VFQ seulement chez Torrentio (quebec) : Lumio est demandé, mais il prend la VFQ pour de la VF (Hope, N°5 des
// Tendances le 28 octobre 2026) : seule une VFF prouvée par ses noms (TRUEFRENCH, VFF, VF2) change l'avis (Resident
// Evil, le 11 novembre 2026 : « MULTi.VFQ » chez Torrentio, TRUEFRENCH chez Lumio).
test("vfq_seulement_seule_la_vff_prouvee_la_change", async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/vf.json")) return Response.json({ "movie/tt891": { vf: false, sources: 9, langue: "vo", quebec: true },
      "movie/tt892": { vf: true, sources: 9, langue: "multi", quebec: true, vfqPossible: true, vffLe: "2027-01-16", vffVers: true } });
    if (u.startsWith("https://lumio.test/p/stream/")) {
      appels.push(u);
      const nom = u.includes("tt892") ? "Film.2026.MULTi.TRUEFRENCH.2160p.WEB-DL.mkv" : "Film.2026.MULTi.1080p.WEB.mkv";
      return Response.json({ streams: [{ name: "[AD⚡️] Lumio", description: `1080p • WEB-DL | 🇫🇷 ✓ | 🔎 C411 | 🗂️ ${nom}`, url: "https://lumio.test/play/x" }] });
    }
    return new Response("{}");
  };
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json", AFFICHES_URL: "https://affiches.test", LIENS: fakeD1() };
  const lus = await lireVfPhoto(e, ["movie/tt891", "movie/tt892"]);
  assert.equal(lus.get("movie/tt891").vf, false, "VF sans preuve : la VFQ de Torrentio reste");
  assert.equal(lus.get("movie/tt891").quebec, true);
  assert.equal(lus.get("movie/tt892").vff, true, "TRUEFRENCH chez Lumio : la VFF");
  assert.equal(lus.get("movie/tt892").vfqPossible, undefined);
  const rangee = new Map([["tt891", { vf: false, sources: 9, quebec: true }], ["tt892", { vf: true, sources: 9, quebec: true, vfqPossible: true, vffLe: "2027-01-16" }]]);
  await avecAvisDuJour(e, rangee, [["tt891", "movie/tt891"], ["tt892", "movie/tt892"]]);
  assert.deepEqual(rangee.get("tt891"), { vf: false, sources: 9, quebec: true });
  const jour = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  assert.deepEqual(rangee.get("tt892"), { vf: true, vff: true, sources: 1, vffVu: jour });
});

// Le doute dans l'addon : Lumio est encore demandé pour vffImpossible (« non » : pas de VF ; « oui » : le doute).
test("doute_vfq_lumio_decide", async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/vf.json")) return Response.json({
      "movie/tt911": { vf: true, sources: 8, vffImpossible: true, vfqPossible: true, vffLe: "2026-11-17" },
      "movie/tt912": { vf: true, sources: 8, vffImpossible: true, vfqPossible: true },
      "movie/tt914": { vf: false, sources: 4, vffImpossible: true } });
    if (u.startsWith("https://lumio.test/p/stream/")) {
      appels.push(u);
      return Response.json({ streams: u.includes("tt912") ? [{ name: "⚙️ Lumio", description: "9 sources, mais aucune ne passe vos filtres" }]
        : [{ name: "[AD⚡️] Lumio", description: "1080p • WEB-DL | 🇫🇷 ✓", url: "https://lumio.test/play/x" }] });
    }
    return new Response("{}");
  };
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json", STREAMFUSION_URL: "" };
  const lus = await lireVfPhoto(e, ["movie/tt911", "movie/tt912", "movie/tt914"]);
  assert.equal(appels.length, 3);
  assert.deepEqual([lus.get("movie/tt911").vf, lus.get("movie/tt911").vfqPossible, lus.get("movie/tt911").vffLe], [true, true, "2026-11-17"]);
  assert.deepEqual([lus.get("movie/tt912").vf, lus.get("movie/tt912").vfqPossible], [false, undefined]);
  assert.deepEqual([lus.get("movie/tt914").vf, lus.get("movie/tt914").vfqPossible], [true, true], "rien chez Torrentio, Lumio dit VF : le doute");
});

// La tournée de nuit des films « VFQ possible » de « Bientôt dispo » : Lumio relu même avec un avis « VF » gardé (sans
// VFF prouvée), dans son plafond à part (VFQ_PLAFOND) ; seuls ceux-là. Resident Evil, le 11 novembre 2026.
test("tournee_vfq_relit_lumio_pour_trouver_la_vff", async () => {
  let vff = false;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith("https://lumio.test/p/stream/")) {
      appels.push(u);
      const nom = vff ? "Film.2026.MULTi.TRUEFRENCH.2160p.WEB-DL.mkv" : "Film.2026.MULTi.2160p.WEB.mkv";
      return Response.json({ streams: [{ name: "[AD⚡️] Lumio", description: `4K • WEB-DL | 🇫🇷 🇨🇦 ✓ | 🔎 C411 | 🗂️ ${nom}`, url: "https://lumio.test/play/x" }] });
    }
    return new Response("{}");
  };
  const rangee = { metas: [
    { id: "tt951", description: "📅 VFQ possible · VFF vers le 16 janv.\nRésumé" },
    { id: "tt952", description: "📅 Dispo le 20 nov.\nRésumé" },
    { id: "tmdb:9", description: "📅 VFQ possible\nRésumé" } ] };
  const lus = [];
  const lire = async (p) => { lus.push(p); return rangee; };
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json", VFQ_PLAFOND: "50" };
  const premier = await tourneeVfq(e, lire);
  assert.deepEqual({ vus: premier.vus, relus: premier.relus, vff: premier.vff }, { vus: 1, relus: 1, vff: [] });
  assert.deepEqual(lus, ["/catalog/movie/accueil-vod-bientot.json"], "moins de 20 : une page");
  // Le lendemain, la VFF est sortie : l'avis « VF » gardé 7 jours est relu quand même.
  vff = true;
  const deuxieme = await plusTard(3, () => tourneeVfq(e, lire));
  assert.deepEqual({ vus: deuxieme.vus, relus: deuxieme.relus, vff: deuxieme.vff }, { vus: 1, relus: 1, vff: ["movie/tt951"] });
  assert.equal(appels.length, 2);
  // Noté pour le serveur des affiches, qui redessine tout de suite ses affiches (/vff/nouvelles.json, avec la clé).
  const nouvelles = async (cle) => worker.fetch(new Request("https://x/vff/nouvelles.json", { headers: cle ? { "X-Relais-Cle": cle } : {} }), e, ctx).then((r) => r.json());
  assert.deepEqual((await nouvelles("cle-relais")).nouvelles.map((n) => n.cle), ["movie/tt951"]);
  assert.equal((await nouvelles(null)).nouvelles, undefined, "sans la clé : refusé");
  assert.ok(!appels.some((u) => u.startsWith("https://sf.test")), "pas StreamFusion");
  // Une VFF prouvée gardée : pas relue.
  await tourneeVfq(e, lire);
  assert.equal(appels.length, 2);
});

// Une VFF trouvée par la tournée dans un centre de données : un autre, qui garde encore l'avis « VF sans preuve de VFF »
// (7 jours), relit la mémoire commune au lieu de s'y fier. L'Odyssée, le 14 novembre 2026 : VFF en base depuis 19 h,
// fiche encore « VFQ possible » le lendemain, l'avis gardé près d'Oracle.
test("vf_sans_vff_gardee_ailleurs_relue_dans_la_memoire_commune", async () => {
  let vff = false;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith("https://lumio.test/p/stream/")) {
      appels.push(u);
      const nom = vff ? "Film.2026.MULTi.TRUEFRENCH.2160p.WEB-DL.mkv" : "Film.2026.MULTi.2160p.WEB.mkv";
      return Response.json({ streams: [{ name: "[AD⚡️] Lumio", description: `4K • WEB-DL | 🇫🇷 🇨🇦 ✓ | 🔎 C411 | 🗂️ ${nom}`, url: "https://lumio.test/play/x" }] });
    }
    return new Response("{}");
  };
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json", VFQ_PLAFOND: "5" };
  assert.equal((await (await sf("movie/tt971", "cle-relais", e)).json()).vff, undefined);
  const ailleurs = new Map(store);
  vff = true;
  const rangee = { metas: [{ id: "tt971", description: "📅 VFQ possible\nRésumé" }] };
  assert.deepEqual((await plusTard(3, () => tourneeVfq(e, async () => rangee))).vff, ["movie/tt971"]);
  store = ailleurs;
  const n = appels.length;
  assert.equal((await (await sf("movie/tt971", "cle-relais", e)).json()).vff, true);
  assert.equal(appels.length, n, "lu dans la mémoire commune, Lumio pas redemandé");
  assert.equal(JSON.parse(store.get("https://avis.cache/5/movie/tt971")).avis.vff, true, "copie d'ici remise à jour");
});

// Les adresses de la tournée et des nouvelles VFF ne sont pas prises pour un lien de configuration : « vfq » l'était,
// et la tournée répondait « Configuration illisible » sans jamais tourner (vu le 13 novembre 2026).
test("adresses_vfq_et_vff_pas_une_configuration", async () => {
  const r = await worker.fetch(new Request("https://x/vfq/tournee", { method: "POST", headers: { "x-tri": "faux" } }), env, ctx);
  assert.deepEqual(await r.json(), { error: "interdit" });
  const n = await worker.fetch(new Request("https://x/vff/nouvelles.json", { headers: { "X-Relais-Cle": "faux" } }), env, ctx);
  assert.deepEqual(await n.json(), { error: "refusé" });
});

// Le jour où la VFF prouvée arrive (vffDepuis) : vu seulement après un avis qui disait autre chose ; un premier avis
// déjà en VFF ne sait pas depuis quand.
test("vff_depuis_vue_seulement_au_changement", async () => {
  let nom = "Film.2026.MULTi.1080p.WEB.mkv";
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/vf.json")) return Response.json({});
    if (u.startsWith("https://lumio.test/p/stream/")) {
      appels.push(u);
      return Response.json({ streams: [{ name: "[AD⚡️] Lumio", description: `1080p • WEB-DL | 🇫🇷 ✓ | 🔎 C411 | 🗂️ ${nom}`, url: "https://lumio.test/play/x" }] });
    }
    return new Response("{}");
  };
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json", AFFICHES_URL: "https://affiches.test", VFQ_PLAFOND: "9" };
  const jour = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  const rangee = { metas: [{ id: "tt961", description: "📅 VFQ possible\nRésumé" }, { id: "tt962", description: "📅 VFQ possible\nRésumé" }] };
  // tt962 : déjà en VFF au premier avis.
  const premier = await aHeure(new Date(Date.now() - 86400000).toISOString(), () => tourneeVfq(e, async () => ({ metas: [rangee.metas[0]] })));
  assert.deepEqual(premier.vff, []);
  nom = "Film.2026.MULTi.TRUEFRENCH.1080p.WEB.mkv";
  await tourneeVfq(e, async () => rangee);
  const lus = await lireVfPhoto(e, ["movie/tt961", "movie/tt962"]);
  assert.equal(lus.get("movie/tt961").vff, true);
  assert.equal(lus.get("movie/tt961").vffDepuis, jour, "VF sans preuve, puis TRUEFRENCH : arrivée vue aujourd'hui");
  assert.equal(lus.get("movie/tt962").vff, true);
  assert.equal(lus.get("movie/tt962").vffDepuis, undefined, "premier avis : on ne sait pas depuis quand");
  // Le premier jour vu (vffVu), lui, est toujours là : la date d'une VFF en avance dans l'Agenda d'AppTV.
  assert.equal(lus.get("movie/tt962").vffVu, jour);
  assert.equal(lus.get("movie/tt961").vffVu, jour);
});

// La VFF prouvée par les noms : deux équipes, ou une seule trouvée sur un tracker torrent. L'Odyssée, le 11 novembre
// 2026 : un seul fichier « MULTI.VF2 » de CZHD, sur des sites de téléchargement direct seulement : pas une preuve.
test("vff_prouvee_par_deux_equipes_ou_un_tracker", async () => {
  const f = (desc) => ({ name: "[AD⚡️] Lumio", description: desc, url: "https://lumio.test/play/x" });
  const odyssee = [
    f("1080p • WEB-DL • 📶 2,9 Mb/s\n🇫🇷 🇨🇦 🇬🇧 ✓ • 💾 3,8 Go • 🔎 GenerationFree\n🎧 H264 • AAC 5.1 • CZHD\n🗂️ The.Odyssey.2026.WEB.1080p.MULTI.VF2.H264-CZHD.mkv"),
    f("1080p • WEB-DL • 📶 2,9 Mb/s\n🌍 🇫🇷 🇨🇦 • 💾 3,8 Go • 🔎 Free-Telecharger • 🔗 turbobit · 1fichier\n🎧 H264 • CZHD\n🗂️ The.Odyssey.2026.WEB.1080p.MULTI.VF2.H264-CZHD.mkv"),
    f("1080p • WEB-DL\n🇫🇷 🇨🇦 🇬🇧 ✓ • 🔎 V3X\n🗂️ The.Odyssey.2026.MULTi.1080p.WEB.H265-SUPERFLU.mkv"),
  ];
  const tableau = {
    tt971: odyssee,
    // la même équipe sur un tracker torrent : prouvée
    tt972: [f("4K • WEB-DL\n🌍 🇫🇷 🇬🇧 • 💾 17,6 Go • 🔎 C411\n🎧 HEVC • AC3 5.1 • Slay3R\n🗂️ Resident.Evil.2026.MULTi.TRUEFRENCH.2160p.HDR.DV.WEB-DL.H265-Slay3R.mkv")],
    // deux équipes, en téléchargement direct seulement : prouvée
    tt973: [f("🇫🇷 ✓ • 🔎 Wawacity • 🔗 rapidgator\n🗂️ Film.2026.MULTi.VFF.1080p.WEB-AAA.mkv"), f("🇫🇷 ✓ • 🔎 Tirexo • 🔗 1fichier\n🗂️ Film.2026.MULTi.VF2.1080p.WEB-BBB.mkv")],
    // L'Odyssée, le 12 novembre 2026 : un WEBRip d'une autre équipe sur C411, avec le VF2 de CZHD : une copie refaite,
    // pas une preuve
    tt974: [...odyssee, f("1080p • WEBRip\n🇫🇷 🇬🇧 ✓ • 💾 3 Go • 🔎 C411\n🎧 AAC 2.0 • FS\n🗂️ The.Odyssey.2026.MULTI.VFF.1080p.WEBRIP.AAC.2.0.x264-FS.mkv")],
  };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/vf.json")) return Response.json({});
    const m = /lumio\.test\/p\/stream\/movie\/(tt\d+)\.json/.exec(u);
    if (m) return Response.json({ streams: tableau[m[1]] || [] });
    return new Response("{}");
  };
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json", AFFICHES_URL: "https://affiches.test" };
  const lus = await lireVfPhoto(e, ["movie/tt971", "movie/tt972", "movie/tt973", "movie/tt974"]);
  assert.equal(lus.get("movie/tt971").vf, true);
  assert.equal(lus.get("movie/tt971").vff, undefined, "L'Odyssée : un seul fichier CZHD, hors tracker");
  assert.equal(lus.get("movie/tt972").vff, true, "Slay3R sur C411");
  assert.equal(lus.get("movie/tt973").vff, true, "deux équipes");
  assert.equal(lus.get("movie/tt974").vf, true);
  assert.equal(lus.get("movie/tt974").vff, undefined, "un WEBRip ne prouve pas la VFF");
});

// Un film déjà vu sans VF est relu même quand les rangées ont pris le plafond du jour : une part lui est gardée (The
// Social Reckoning, le 24 novembre 2026 : sorti en VF avant sa date, avis « non » du 20 jamais relu, les rangées
// prenaient tout chaque jour). Le soir, la part gardée est rendue aux autres.
test("relecture_des_films_vus_sans_vf_gardee", async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (!u.startsWith("https://lumio.test/p/stream/")) return new Response("{}");
    appels.push(u);
    return Response.json({ streams: [{ name: "[AD⚡️] Lumio", description: "1080p • WEB-DL | 🇫🇷 ✓", url: "https://lumio.test/play/x" }] });
  };
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json", LUMIO_PLAFOND: "8", STREAMFUSION_URL: "" };
  const midi = Date.parse("2026-11-24T11:00:00Z");
  // L'avis « non » d'il y a quatre jours, périmé.
  store.set("https://avis.cache/5/movie/tt950", JSON.stringify({ avis: { vf: false, sources: 1, l: 4 }, t: midi - 4 * 86400000, depuis: midi - 20 * 86400000 }));
  const rangee = (ids) => { const m = new Map(ids.map((i) => [i, { vf: false, sources: 1 }])); return avecAvisDuJour(e, m, ids.map((i) => [i, `movie/${i}`])); };
  await aHeure("2026-11-24T11:00:00Z", async () => {
    // Des titres jamais lus : 6 sur 8 (2 gardés).
    await rangee(["tt941", "tt942", "tt943", "tt944", "tt945", "tt946", "tt947", "tt948"]);
    assert.equal(appels.length, 6, "les titres jamais lus : 6 sur 8");
    // Le film vu sans VF, demandé ensuite (seul, puis avec d'autres jamais lus) : relu, et passe devant.
    appels.length = 0;
    const lus = await rangee(["tt949", "tt950"]);
    assert.deepEqual(appels, ["https://lumio.test/p/stream/movie/tt950.json"]);
    assert.equal(lus.get("tt950").vf, true);
  });
  // 20 h à Paris : la part gardée qui reste est rendue.
  await aHeure("2026-11-24T19:00:00Z", async () => {
    appels.length = 0;
    await rangee(["tt951", "tt952"]);
    assert.deepEqual(appels, ["https://lumio.test/p/stream/movie/tt951.json"], "le dernier du jour, pas plus que le total");
  });
});

// Street Fighter, le 29 novembre 2026 : VFF vue le 28 par un centre de données, le 29 par un autre ; l'Agenda d'AppTV la
// mettait au 28 sur le PC et au 29 sur l'iPad. Le plus ancien jour, gardé en commun, l'emporte partout.
test("jour_d_arrivee_de_la_vff_commun_a_tous_les_centres", async () => {
  const env = { LIENS: fakeD1() };
  const ici = { vf: true, vff: true, vffVu: "2026-11-28" };
  assert.deepEqual([...(await joursVffCommuns(env, [["movie/tt1", ici]]))], []);
  assert.deepEqual(env.LIENS.jours.get("movie/tt1"), { cle: "movie/tt1", vu: "2026-11-28", depuis: null });
  // l'autre centre l'a vue un jour plus tard : il prend le 28
  const ailleurs = { vf: true, vff: true, vffVu: "2026-11-29", vffDepuis: "2026-11-29" };
  assert.deepEqual([...(await joursVffCommuns(env, [["movie/tt1", ailleurs]]))], ["movie/tt1"]);
  assert.equal(ailleurs.vffVu, "2026-11-28");
  // son « depuis » (VF d'avant sans VFF) reste : la base n'en avait pas, elle le prend
  assert.equal(ailleurs.vffDepuis, "2026-11-29");
  assert.deepEqual(env.LIENS.jours.get("movie/tt1"), { cle: "movie/tt1", vu: "2026-11-28", depuis: "2026-11-29" });
  // déjà d'accord : rien à écrire
  const n = env.LIENS.ecritures.length;
  await joursVffCommuns(env, [["movie/tt1", { vf: true, vff: true, vffVu: "2026-11-28", vffDepuis: "2026-11-29" }]]);
  assert.equal(env.LIENS.ecritures.length, n);
});

// L'arrivée n'est datée que si l'on a vu le film sans VFF avant : le premier regard n'est pas une arrivée (1 151 films
// dits « depuis le 2 déc. »). Vaut aussi pour une VFF que Torrentio prouve lui-même (Englouti).
test("vff_datee_seulement_si_le_film_a_ete_vu_sans_vff", async () => {
  const env = { LIENS: fakeD1() };
  const jour = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  // tt1 et tt3 relus la veille, tt4 il y a 18 jours, tt5 jamais par les addons
  const regard = (cle, jours) => env.LIENS.prepare("INSERT INTO avis_vf").bind(cle, JSON.stringify({ vf: false, sources: 3 }), Date.now() - jours * 86400000, null).run();
  await regard("movie/tt1", 1); await regard("movie/tt3", 1); await regard("movie/tt4", 18);
  const lire = async (entrees) => { const lus = new Map(entrees); await arriveesVff(env, lus); return lus; };
  await lire([["tt1", { vf: false, sources: 3 }], ["tt3", { vf: true, sources: 3, vfqPossible: true }]]);
  const lus = await lire([["tt1", { vf: true, vff: true, sources: 4 }], ["tt2", { vf: true, vff: true, sources: 9 }], ["tt3", { vf: true, vff: true, sources: 4 }]]);
  assert.equal(lus.get("tt1").vffDepuis, jour, "sans VF, puis VFF : arrivée vue");
  assert.equal(lus.get("tt2").vffDepuis, undefined, "déjà en VFF au premier regard : aucune date");
  assert.equal(lus.get("tt3").vffDepuis, jour, "VFQ possible, puis VFF : arrivée vue");
  // pas regardé depuis 18 jours : la VFF était peut-être là bien avant, aucun jour ; pareil si on ne sait pas
  await lire([["tt4", { vf: false, sources: 3 }], ["tt5", { vf: false, sources: 3 }]]);
  const vieux = await lire([["tt4", { vf: true, vff: true, sources: 4 }], ["tt5", { vf: true, vff: true, sources: 4 }]]);
  assert.equal(vieux.get("tt4").vffDepuis, undefined);
  assert.equal(vieux.get("tt5").vffDepuis, undefined);
  // relu plus tard : le même jour, sans rien récrire
  assert.equal((await lire([["tt1", { vf: true, vff: true, sources: 4 }]])).get("tt1").vffDepuis, jour);
  assert.deepEqual(env.LIENS.jours.get("movie/tt1"), { cle: "movie/tt1", vu: jour, depuis: jour });
  assert.equal(env.LIENS.jours.has("movie/tt2"), false);
});

// Le premier avis d'un autre centre de données (vffVu sans vffDepuis) n'efface pas le « vu sans VFF ».
test("premier_avis_vff_apres_un_film_vu_sans_vf", async () => {
  const env = { LIENS: fakeD1() };
  const jour = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  await env.LIENS.prepare("INSERT INTO avis_vf").bind("movie/tt1", JSON.stringify({ vf: false, sources: 3 }), Date.now() - 86400000, null).run();
  await arriveesVff(env, new Map([["tt1", { vf: false, sources: 3 }]]));
  const avis = { vf: true, vff: true, vffVu: jour };
  await joursVffCommuns(env, [["movie/tt1", avis]]);
  assert.equal(avis.vffDepuis, jour);
});

// Le jour même de sa sortie, un film vu « sans VF » dans la nuit dit « Aucune date » : la tournée de la veille le relit
// aussi. L'Homme à la Hotte, le 2 décembre 2026 : avis « non » de 5 h, plafonds pris à midi, jamais relu.
test("tournee_veille_relit_le_film_sorti_du_jour_sans_vf", async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith("https://lumio.test/p/stream/")) {
      appels.push(u);
      return Response.json({ streams: [{ name: "[AD⚡️] Lumio", description: "4K • WEB-DL | 🇫🇷 ✓ | 🔎 C411 | 🗂️ Film.2026.MULTi.TRUEFRENCH.2160p.WEB.mkv", url: "https://lumio.test/play/x" }] });
    }
    return new Response("{}");
  };
  const paris = (n) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date(Date.now() - n * 86400000));
  const film = (id, n) => ({ id, released: `${paris(n)}T00:00:00.000Z`, description: "📅 Aucune date.\nRésumé" });
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json" };
  const r = await tourneeVeille(e, async () => ({ metas: [film("tt981", 0), film("tt982", 1), film("tt983", 30)] }));
  assert.deepEqual(r.vff, ["movie/tt981", "movie/tt982"], "sortis aujourd'hui ou hier ; pas un ancien « Aucune date »");
});

// Le jour même, « Dispo le 15 déc. · VF pas encore confirmée » : la tournée de la veille relit aussi ces films. The Last
// Pickpocket in New York, le 15 décembre 2026 : VFF chez Lumio, StreamFusion et View, fiche restée sans VF faute de relecture.
test("tournee_veille_relit_le_film_du_jour_vf_pas_encore_confirmee", async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith("https://lumio.test/p/stream/")) {
      appels.push(u);
      return Response.json({ streams: [{ name: "[AD⚡️] Lumio", description: "4K • WEB-DL | 🇫🇷 ✓ | 🔎 C411 | 🗂️ Film.2026.MULTi.TRUEFRENCH.2160p.WEB.mkv", url: "https://lumio.test/play/x" }] });
    }
    return new Response("{}");
  };
  const jour = new Date();
  const paris = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(jour);
  const court = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "short" }).format(jour);
  const film = (id, texte) => ({ id, released: `${paris}T00:00:00.000Z`, description: `📅 ${texte}\nRésumé` });
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json" };
  const r = await tourneeVeille(e, async () => ({ metas: [film("tt991", `Dispo le ${court} · VF pas encore confirmée.`), film("tt992", "VFQ possible"), film("tt993", `Dispo le ${court}`)] }));
  assert.ok(r.vff.includes("movie/tt991"), "le film du jour sans VF confirmée est relu : " + JSON.stringify(r));
  assert.ok(!r.vff.includes("movie/tt992") && !r.vff.includes("movie/tt993"), "pas les autres");
});

// Un Blu-ray d'un film encore au cinéma, jamais sorti en numérique ni en disque : c'est un autre film, renommé (Les
// Misérables, salle le 14 octobre 2026 : « Les Miserables (2026) - [Bluray-1080p] » chez Lumio le 6 décembre).
test("blu_ray_avant_toute_sortie_chez_soi_ecarte", async () => {
  const jour = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const dates = (...r) => ({ results: [{ iso_3166_1: "FR", release_dates: r.map(([type, n]) => ({ type, release_date: jour(n) + "T00:00:00.000Z" })) }] });
  const films = { 841: dates([1, -200], [3, -50]), 842: dates([3, -50], [4, -2]), 843: dates([3, -200]), 844: dates([3, -50]) };
  globalThis.fetch = async (url) => {
    const u = String(url);
    const lu = /^https:\/\/lumio\.test\/p\/stream\/movie\/tt(\d+)/.exec(u);
    if (lu) return Response.json({ streams: [{ name: "[AD⚡️] Lumio", url: "https://lumio.test/play/x",
      description: `1080p • HDTV\n🇫🇷 • 💾 9,1 Go • 🔎 Draupnirr\n🗂️ Film (${new Date().getFullYear()}) - ${lu[1] === "844" ? "[WEBDL-1080p]" : "[Bluray-1080p]"}[x265]-NYX.mkv` }] });
    const trouve = /themoviedb\.org\/3\/find\/tt(\d+)/.exec(u);
    if (trouve) return Response.json({ movie_results: [{ id: Number(trouve[1]), release_date: jour(-50) }] });
    const sorties = /themoviedb\.org\/3\/movie\/(\d+)\/release_dates/.exec(u);
    if (sorties) return Response.json(films[sorties[1]]);
    return new Response("{}");
  };
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json", STREAMFUSION_URL: "" };
  const vf = async (id) => (await (await sf(`movie/tt${id}`, "cle-relais", e)).json()).vf;
  assert.equal(await vf(841), false, "au cinéma depuis 50 jours, rien chez soi : faux");
  assert.equal(await vf(842), true, "sorti en numérique : possible");
  assert.equal(await vf(843), true, "en salle il y a longtemps : possible");
  assert.equal(await vf(844), true, "pas un disque : gardé");
});

// La tournée « VFQ possible » étale ses 40 lectures sur la journée et fait tourner tous les films. Clayface, le 5 décembre
// 2026 : les mêmes 18 premiers films relus à 6, 9 et 12 h UTC, plafond vidé avant 11 h, VFF de l'après-midi vue la nuit suivante.
test("tournee_vfq_etale_le_plafond_et_fait_tourner_les_films", async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith("https://lumio.test/p/stream/")) {
      appels.push(u);
      return Response.json({ streams: [{ name: "[AD⚡️] Lumio", description: "4K • WEB-DL | 🇫🇷 🇨🇦 ✓ | 🔎 C411 | 🗂️ Film.2026.MULTi.2160p.WEB.mkv", url: "https://lumio.test/play/x" }] });
    }
    return new Response("{}");
  };
  const e = { ...env, LUMIO_URL: "https://lumio.test/p/manifest.json", VFQ_PLAFOND: "40" };
  const films = Array.from({ length: 30 }, (_, i) => ({ id: `tt${3000 + i}`, description: "📅 VFQ possible\nRésumé" }));
  const lire = async (p) => ({ metas: p.includes("skip=20") ? films.slice(20) : p.includes("skip=40") ? [] : films.slice(0, 20) });
  const lus = new Set();
  const passage = async (heureUtc) => {
    const avant = appels.length;
    const r = await aHeure(`2026-12-05T${heureUtc}:00:00Z`, () => tourneeVfq(e, lire));
    appels.slice(avant).forEach((u) => lus.add(/tt\d+/.exec(u)[0]));
    return appels.length - avant;
  };
  // Les tournées de 4, 6, 9, 12, 15, 18 et 21 h UTC : à Paris 5, 7, 10, 13, 16, 19 et 22 h (de 4 à 8, 14, 20, 26, 32, 38 permises au total).
  const n = [];
  for (const h of ["04", "06", "09", "12", "15", "18", "21"]) n.push(await passage(h));
  assert.deepEqual(n.map((x, i) => n.slice(0, i + 1).reduce((a, b) => a + b, 0)), [4, 8, 14, 20, 26, 32, 38], "la part du jour, pas tout le matin");
  assert.ok(n[5] > 0 && n[6] > 0, "il reste des lectures pour le soir (19 h et 22 h)");
  assert.equal(lus.size, 30, "tous les films lus à tour de rôle, pas seulement les 18 premiers");
});

// Un film lu depuis moins de 2 h n'est pas relu, et celui dont la date approche (7 jours) passe avant les autres de même âge.
test("tournee_vfq_choix_ancien_et_date_proche", async () => {
  const { choixTournee } = await import("../worker/index.js");
  const maintenant = Date.parse("2026-12-05T12:00:00Z");
  const h = (n) => maintenant - n * 3600000;
  const lus = new Map([["movie/a", { t: h(10) }], ["movie/b", { t: h(5) }], ["movie/c", { t: h(1) }], ["movie/d", { t: h(4) }]]);
  const films = [{ cle: "movie/a", jour: "2026-12-30" }, { cle: "movie/b", jour: "2026-12-08" }, { cle: "movie/c", jour: "2026-12-06" },
    { cle: "movie/d", jour: "2026-12-30" }, { cle: "movie/e", jour: "" }];
  assert.deepEqual(choixTournee(films, lus, 10, maintenant), ["movie/e", "movie/b", "movie/a", "movie/d"],
    "jamais lu d'abord ; b (5 h × 3 = 15) avant a (10 h) ; c lu il y a 1 h : écarté");
  assert.deepEqual(choixTournee(films, lus, 2, maintenant), ["movie/e", "movie/b"]);
});

// Scrooge, le 27 décembre 2026 : en VFF chez Lumio, « Dispo le 29 déc. » ; la tournée ne relisait que la veille.
test("tournee_veille_relit_les_films_des_trois_prochains_jours", async () => {
  globalThis.fetch = async (url) => (String(url).startsWith("https://lumio.test/p/stream/")
    ? Response.json({ streams: [{ name: "[AD⚡️] Lumio", description: "4K • WEB-DL | 🇫🇷 ✓ | 🔎 C411 | 🗂️ Film.2026.MULTi.VFF.2160p.WEB.mkv", url: "https://lumio.test/play/x" }] })
    : new Response("{}"));
  const dans = (n) => new Date(Date.now() + n * 86400000);
  const iso = (n) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(dans(n));
  const film = (id, n) => ({ id, released: `${iso(n)}T00:00:00.000Z`, description: `📅 Dispo le ${shortDate(iso(n))}.\nRésumé` });
  const e = { ...env, VEILLE_PLAFOND: "800", LUMIO_URL: "https://lumio.test/p/manifest.json" };
  const r = await tourneeVeille(e, async () => ({ metas: [film("tt971", 1), film("tt972", 2), film("tt973", 3), film("tt974", 4)] }));
  assert.deepEqual([...r.vff].sort(), ["movie/tt971", "movie/tt972", "movie/tt973"]);
});
