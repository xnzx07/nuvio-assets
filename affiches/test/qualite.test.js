import { MAX_MEMO } from "../lib/qualite.js";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { parseQuality, qualityOf, resetMemo, tailleMemo, avecStreamFusion, vffPossible, avecDatesVff } from "../lib/qualite.js";

beforeEach(() => resetMemo());

test("4K DV : DV passe avant HDR", () => {
  assert.deepEqual(parseQuality([{ name: "Torrentio\n4k DV | HDR" }, { name: "Torrentio\n1080p" }]), { uhd: true, extra: "DV", fhd: true, hdr10p: false, atmos: false, vf: false, sources: 2, langue: "vo" });
});

test("4K HDR", () => {
  assert.deepEqual(parseQuality([{ name: "Torrentio\n4k HDR10+" }]), { uhd: true, extra: "HDR", fhd: false, hdr10p: true, atmos: false, vf: false, sources: 1, langue: "vo" });
});

test("4K seul", () => {
  assert.deepEqual(parseQuality([{ title: "Film.2024.2160p.WEB-DL.mkv" }]), { uhd: true, extra: null, fhd: false, hdr10p: false, atmos: false, vf: false, sources: 1, langue: "vo" });
});

test("HDR hors 4K ignoré", () => {
  assert.deepEqual(parseQuality([{ name: "Torrentio\n1080p HDR" }]), { uhd: false, extra: null, fhd: true, hdr10p: false, atmos: false, vf: false, sources: 1, langue: "vo" });
  assert.deepEqual(parseQuality([]), { uhd: false, extra: null, fhd: false, hdr10p: false, atmos: false, vf: false, sources: 0, langue: null });
});

// Filmé en salle (CAM, TS, TC) : pas une sortie. Tombé du ciel, au cinéma : ses quatre flux « FRENCH CAM » ne font ni
// VF ni sources (la fiche disait « Déjà dispo »). Le film « Cam » (2018) en sortie WEB reste un vrai flux.
test("flux filmés en salle ignorés", () => {
  const vide = { uhd: false, extra: null, fhd: false, hdr10p: false, atmos: false, vf: false, sources: 0, langue: null };
  assert.deepEqual(parseQuality([
    { name: "Torrentio\nCAM", title: "Tombe Du Ciel 2026.1080p FRENCH CAM x264-FS mkv\n👤 6 💾 2.88 GB ⚙️ TorrentGalaxy\n🇫🇷" },
    { name: "Torrentio\nCAM", title: "Tombe du Ciel 2026 FRENCH HDCAM x264-FS mkv" },
    { name: "Torrentio\nTeleSync", title: "Film 2026 FRENCH 720p" },
    { name: "Torrentio\n1080p", title: "Film.2026.FRENCH.HDTS.x264" },
    { name: "Torrentio\n720p", title: "Film.2026.TRUEFRENCH.TC.XviD" },
  ]), vide);
  assert.equal(parseQuality([{ name: "Torrentio\n1080p", title: "Cam.2018.MULTi.VFF.1080p.WEB.x264" }]).vf, true);
  const q = parseQuality([{ name: "Torrentio\nCAM", title: "Film 2026 FRENCH CAM" }, { name: "Torrentio\n1080p", title: "Film.2026.VOSTFR.1080p.WEB" }]);
  assert.deepEqual([q.vf, q.sources, q.langue], [false, 1, "vostfr"]);
});

const reponse = (streams) => async () => new Response(JSON.stringify({ streams }));

test("URL film", async () => {
  const calls = [];
  const f = async (u) => { calls.push(String(u)); return reponse([{ name: "4k" }])(); };
  assert.deepEqual(await qualityOf("movie", "tt1", null, f), { uhd: true, extra: null, fhd: false, hdr10p: false, atmos: false, vf: false, sources: 1, langue: "vo" });
  assert.equal(calls[0], "https://torrentio.strem.fun/language=french/stream/movie/tt1.json");
});

test("URL série : premier épisode de la dernière saison", async () => {
  const calls = [];
  const f = async (u) => { calls.push(String(u)); return reponse([])(); };
  await qualityOf("series", "tt2", 3, f);
  await qualityOf("series", "tt3", null, f);
  assert.equal(calls[0], "https://torrentio.strem.fun/language=french/stream/series/tt2:3:1.json");
  assert.equal(calls[1], "https://torrentio.strem.fun/language=french/stream/series/tt3:1:1.json");
});

test("sans IMDb : null sans appel", async () => {
  let n = 0;
  assert.equal(await qualityOf("movie", null, null, async () => { n++; }), null);
  assert.equal(n, 0);
});

test("délai : null en 2,5 s au plus", async () => {
  const f = (u, opts) => new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject(opts.signal.reason)));
  // Le minuteur d'AbortSignal.timeout ne garde pas Node en vie (une vraie connexion, si) : sans celui-ci,
  // Node 22 croit le test fini et annule toute la suite.
  const garde = setTimeout(() => {}, 5000);
  const t0 = Date.now();
  try {
    assert.equal(await qualityOf("movie", "tt9", null, f), null);
  } finally { clearTimeout(garde); }
  assert.ok(Date.now() - t0 <= 3000, `trop long : ${Date.now() - t0} ms`);
});

test("erreur HTTP : null", async () => {
  assert.equal(await qualityOf("movie", "tt8", null, async () => new Response("non", { status: 403 })), null);
});

// Avec un relais (le service lui-même, derrière le cache de Vercel), la qualité lue par une instance
// resservira à toutes les autres : on la demande au relais, pas à Torrentio.
test("relais : qualité lue via le cache partagé", async () => {
  const calls = [];
  const f = async (u) => { calls.push(String(u)); return new Response(JSON.stringify({ uhd: true, extra: "HDR" })); };
  assert.deepEqual(await qualityOf("series", "tt2", 3, f, "https://affiches.test"), { uhd: true, extra: "HDR", fhd: false, hdr10p: false, atmos: false, vf: null, sources: null, langue: null });
  assert.deepEqual(calls, ["https://affiches.test/qualite/series/tt2:3:1.json?v=3"]);
});

// Qualité v2 : 1080p (quand il n'y a pas de 4K), HDR10+ (en 4K) et Dolby Atmos (toute résolution).
test("qualite_v2", async () => {
  assert.deepEqual(parseQuality([{ name: "Torrentio\n4k", title: "Film 2160p HDR10+ DDP5.1 Atmos" }, { name: "Torrentio\n1080p" }]), { uhd: true, extra: "HDR", fhd: true, hdr10p: true, atmos: true, vf: false, sources: 2, langue: "vo" });
  assert.deepEqual(parseQuality([{ name: "Torrentio\n1080p", title: "Film.1080p.TrueHD.Atmos" }]), { uhd: false, extra: null, fhd: true, hdr10p: false, atmos: true, vf: false, sources: 1, langue: "vo" });
  // HDR10+ hors 4K ne compte pas.
  assert.equal(parseQuality([{ name: "1080p HDR10+" }]).hdr10p, false);
  // Relais au nouveau format : les champs suivent ; ancien format (gardé au CDN) : false.
  const neuf = async () => new Response(JSON.stringify({ uhd: false, extra: null, fhd: true, hdr10p: false, atmos: true }));
  assert.deepEqual(await qualityOf("movie", "tt8", null, neuf, "https://affiches.test"), { uhd: false, extra: null, fhd: true, hdr10p: false, atmos: true, vf: null, sources: null, langue: null });
});

test("relais en panne : null", async () => {
  assert.equal(await qualityOf("movie", "tt7", null, async () => new Response("", { status: 503 }), "https://affiches.test"), null);
});

test("mémoire plafonnée : les plus anciennes sortent", async () => {
  const f = async () => reponse([])();
  for (let i = 0; i < MAX_MEMO + 5; i++) await qualityOf("movie", "tt" + (100000 + i), null, f);
  assert.ok(tailleMemo() <= MAX_MEMO, `taille ${tailleMemo()}`);
});

test("mémoire : un seul appel par titre", async () => {
  let n = 0;
  const f = async () => { n++; return reponse([{ name: "4k DV" }])(); };
  await qualityOf("movie", "tt5", null, f);
  assert.deepEqual(await qualityOf("movie", "tt5", null, f), { uhd: true, extra: "DV", fhd: false, hdr10p: false, atmos: false, vf: false, sources: 1, langue: "vo" });
  assert.equal(n, 1);
});

// VF dans le nom d'un flux (TRUEFRENCH, FRENCH, VFF…, pas la VFQ seule, ou « Multi Audio » avec le drapeau français) ; les
// drapeaux seuls ne comptent pas (une sortie WEB-DL en affiche quinze, surtout pour ses sous-titres).
test("vf_dans_les_sources", () => {
  const vf = (...titres) => parseQuality(titres.map((title) => ({ name: "Torrentio\n1080p", title }))).vf;
  assert.equal(vf("Bad Apples MULTI TRUEFRENCH ULTRA HD 4K x265 2026"), true);
  assert.equal(vf("Bad.Apples.2025.MULTi.VFF.2160p.WEB.H265.mkv"), true);
  assert.equal(vf("Film.2026.FRENCH.1080p.WEB.x264"), true);
  assert.equal(vf("Film.2026.VFQ.1080p.WEB"), false);   // québécoise : pas la VF de France
  assert.equal(vf("Film 2026 1080p WEBRip\n👤 5 ⚙️ EXT\nMulti Audio / 🇬🇧 / 🇫🇷"), true);
  assert.equal(vf("Film 2026 1080p AMZN WEB-DL DDP5 1 H 264\n🇬🇧 / 🇯🇵 / 🇫🇷 / 🇩🇪"), false);
  assert.equal(vf("Film.2026.1080p.WEBRip\nMulti Audio / 🇬🇧 / 🇪🇸"), false);
  assert.equal(vf("Frenchie.2026.1080p"), false);
  assert.equal(parseQuality([]).sources, 0);
  assert.equal(parseQuality([{ name: "a" }, { name: "b" }]).sources, 2);
});

// Langue des sources (badge « Langue ») : MULTI avec la VF, VF seule, VOSTFR, sinon VO ; toujours d'accord avec vf.
test("langue_des_sources", () => {
  const langue = (...titres) => parseQuality(titres.map((title) => ({ name: "Torrentio\n1080p", title }))).langue;
  assert.equal(langue("Bad.Apples.2025.MULTi.VFF.2160p.WEB.H265.mkv", "Film.2025.FRENCH.1080p"), "multi");
  assert.equal(langue("Film 2026 1080p WEBRip\nMulti Audio / 🇬🇧 / 🇫🇷"), "multi");
  assert.equal(langue("Film.2026.TRUEFRENCH.1080p.WEB", "Film.2026.1080p.VOSTFR"), "vf");
  for (const t of ["FRENCH", "VFF", "VFI", "VF2", "TRUEFRENCH"]) assert.equal(langue(`Film.2026.${t}.1080p`), "vf", t);
  assert.equal(langue("Film.2026.1080p.VOSTFR.WEB", "Film.2026.1080p.WEB"), "vostfr");
  assert.equal(langue("Film.2026.SUBFRENCH.1080p"), "vostfr");
  // MULTI sans la VF (« Multi Audio » espagnol), drapeaux seuls : de la VO.
  assert.equal(langue("Film.2026.1080p.WEBRip\nMulti Audio / 🇬🇧 / 🇪🇸", "Film.2026.MULTI.1080p"), "vo");
  assert.equal(langue("Film 2026 1080p AMZN WEB-DL\n🇬🇧 / 🇯🇵 / 🇫🇷"), "vo");
  assert.equal(parseQuality([]).langue, null);
  for (const t of ["Film.MULTi.VFF.1080p", "Film.FRENCH.1080p", "Film.VOSTFR.1080p", "Film.1080p"]) {
    const q = parseQuality([{ title: t }]);
    assert.equal(q.vf, ["multi", "vf"].includes(q.langue), t);
  }
});

test("relais_avec_la_langue", async () => {
  const f = async () => new Response(JSON.stringify({ uhd: false, extra: null, fhd: true, hdr10p: false, atmos: false, vf: true, sources: 3, langue: "multi" }));
  assert.equal((await qualityOf("movie", "tt11", null, f, "https://affiches.test")).langue, "multi");
  // Valeur inconnue : pas de langue.
  const g = async () => new Response(JSON.stringify({ uhd: false, extra: null, vf: false, sources: 3, langue: "klingon" }));
  assert.equal((await qualityOf("movie", "tt12", null, g, "https://affiches.test")).langue, null);
});

test("relais_v3_avec_la_vf", async () => {
  const calls = [];
  const f = async (u) => { calls.push(String(u)); return new Response(JSON.stringify({ uhd: false, extra: null, fhd: true, hdr10p: false, atmos: false, vf: true, sources: 12 })); };
  const q = await qualityOf("movie", "tt9", null, f, "https://affiches.test");
  assert.deepEqual([q.vf, q.sources], [true, 12]);
  assert.deepEqual(calls, ["https://affiches.test/qualite/movie/tt9.json?v=3"]);
  // Réponse d'avant (sans vf) : inconnue, pas « sans VF ».
  const ancien = async () => new Response(JSON.stringify({ uhd: true, extra: "HDR" }));
  const a = await qualityOf("movie", "tt10", null, ancien, "https://affiches.test");
  assert.deepEqual([a.vf, a.sources], [null, null]);
});

// Seule la VF de France compte : un flux québécois seul (VFQ, QUÉBEC, FRENCH.VFQ) n'est pas de la VF ; avec une VF de
// France à côté (MULTi.VFF.VFQ, TRUEFRENCH), si.
test("vfq_seule_pas_de_vf", () => {
  const de = (...noms) => parseQuality(noms.map((title) => ({ name: "Torrentio 1080p", title })));
  assert.deepEqual([de("By.Any.Means.2026.MULTi.VFQ.2160p.WEB").vf, de("By.Any.Means.2026.MULTi.VFQ.2160p.WEB").langue], [false, "vo"]);
  assert.equal(de("Film.2026.FRENCH.VFQ.1080p").vf, false);
  assert.equal(de("Film 2026 QUEBEC 1080p WEB").vf, false);
  assert.deepEqual([de("Film.2026.MULTi.VFF.VFQ.1080p").vf, de("Film.2026.MULTi.VFF.VFQ.1080p").langue], [true, "multi"]);
  assert.equal(de("Film.2026.TRUEFRENCH.1080p").vf, true);
  assert.equal(de("Film.2026.MULTi.VFQ.2160p", "Film.2026.FRENCH.720p.WEBRIP").vf, true);
  assert.equal(de("Film.2026.VOSTFR.1080p").langue, "vostfr");
});

// L'avis de StreamFusion corrige Torrentio : la VF et la langue le suivent (VFQ écartée, sites français lus) ; la 4K,
// le DV… ceux de ses sources VF s'il en a, sinon Torrentio ; sans avis, Torrentio tel quel.
test("avec_streamfusion", () => {
  const t = { uhd: true, extra: "HDR", fhd: true, hdr10p: false, atmos: false, vf: true, sources: 30, langue: "multi" };
  assert.equal(avecStreamFusion(t, null), t);
  assert.deepEqual(avecStreamFusion(t, { vf: false, sources: 11 }), { ...t, vf: false, sources: 30, langue: "vo" });
  assert.deepEqual(avecStreamFusion({ ...t, vf: false, langue: "vostfr" }, { vf: true, sources: 4, qualite: { u: 1, x: "DV", p: 1, f: 1, a: 1 } }),
    { ...t, uhd: true, extra: "DV", hdr10p: true, fhd: true, atmos: true, vf: true, sources: 30, langue: "vf" });
  assert.deepEqual(avecStreamFusion(null, { vf: true, sources: 2 }), { uhd: false, extra: null, fhd: false, hdr10p: false, atmos: false, vf: true, sources: 2, langue: "vf" });
});

// Le relais ne répond pas (Vercel en pause) : la qualité de la nuit, lue par la machine GitHub (secours du serveur des
// affiches) ; le relais répond : il passe devant ; sans secours posé : null, comme avant.
test("qualite_secours_quand_le_relais_ne_repond_pas", async () => {
  const { qualityOf, definirSecours, resetMemo } = await import("../lib/qualite.js");
  const nuit = { uhd: true, extra: "DV", fhd: false, hdr10p: false, atmos: false, vf: true, sources: 12, langue: "multi" };
  try {
    resetMemo();
    definirSecours(async (video) => (video === "movie/tt8888888" ? nuit : null));
    assert.deepEqual(await qualityOf("movie", "tt8888888", null, async () => new Response("", { status: 500 }), "https://relais.test", "k"), nuit);
    resetMemo();
    const direct = { uhd: false, extra: null, fhd: true, hdr10p: false, atmos: false, vf: false, sources: 4, langue: "vo" };
    assert.equal((await qualityOf("movie", "tt8888888", null, async () => Response.json(direct), "https://relais.test", "k")).vf, false);
    resetMemo();
    definirSecours(null);
    assert.equal(await qualityOf("movie", "tt8888888", null, async () => new Response("", { status: 500 }), "https://relais.test", "k"), null);
  } finally {
    definirSecours(null);
    resetMemo();
  }
});

// VF sûre (vff) : un fichier TRUEFRENCH, VFF, VFI ou VF2 ; avec la qualité de ses seules sources VF (vfq, comme l'avis de
// l'addon). L'addon ne demande alors rien à Lumio ni à StreamFusion (le compte AllDebrid de la personne). FRENCH seul
// n'est pas sûr : By Any Means, en VFQ seulement, était nommé « FRENCH ».
test("VF sûre : vff et la qualité des sources VF", () => {
  const q = parseQuality([
    { name: "Torrentio\n4k DV", title: "Film.2026.2160p.WEB.DV.mkv" },
    { name: "Torrentio\n1080p", title: "Film.2026.MULTi.VFF.1080p.WEB.Atmos.mkv" },
  ]);
  assert.equal(q.vff, true);
  assert.deepEqual(q.vfq, { u: 0, x: null, p: 0, f: 1, a: 1 });
  assert.equal(q.uhd, true, "la qualité de toutes les sources ne change pas");
  const douteux = parseQuality([{ name: "Torrentio\n1080p", title: "Film.2026.FRENCH.1080p.WEB.mkv" }]);
  assert.equal(douteux.vf, true);
  assert.equal(douteux.vff, undefined);
  assert.equal(douteux.vfq, undefined);
});

// « FRENCH.CA », « MULTi.CA » : la version du Canada, une VFQ ; un doublage IA (« MULTi.AI ») : jamais une VF.
test("canada_et_ia_pas_de_vf", () => {
  const de = (...noms) => parseQuality(noms.map((title) => ({ name: "Torrentio 1080p", title: `${title}\n⚙️ Torrent9\nMulti Audio / 🇫🇷` })));
  assert.deepEqual([de("Onslaught.2026.MULTi.CA.1080p.WEB.H264-SUPPLY").vf, de("Onslaught.2026.MULTi.CA.1080p.WEB.H264-SUPPLY").vfqDoute], [false, true]);
  assert.equal(de("Coyote.vs.Acme.2026.FRENCH.CA.1080p.WEB.H264-SUPPLY").vf, false);
  assert.equal(de("Hope.2026.MULTi.AI.1080p.AMZN.WEB-DL-MAXX").vf, false);
  // Une VFQ en vue, sans rien de sûr à côté : le doute (les dates trancheront), même avec un FRENCH.
  const hope = de("Hope.2026.MULTi.VFQ.1080p.WEBRip-GL0P", "Hope FRENCH WEBRIP 720p 2026");
  assert.deepEqual([hope.vf, hope.vfqDoute], [true, true]);
  assert.equal(de("Film.2026.MULTi.VFQ.1080p", "Film.2026.TRUEFRENCH.1080p").vfqDoute, undefined, "TRUEFRENCH : sûr");
  assert.equal(de("Film FRENCH WEBRIP 720p 2026").vfqDoute, undefined, "sans VFQ en vue : pas de doute");
});

// Les dates de TMDB le 29 octobre 2026 : la VFF est dans le fichier américain si le film est sorti en France avant.
const sortie = (pays, ...dates) => ({ iso_3166_1: pays, release_dates: dates.map(([release_date, type]) => ({ release_date, type })) });
const AU_29_OCT = {
  verity: [sortie("FR", ["2026-09-21", 1], ["2026-09-30", 3]), sortie("US", ["2026-10-02", 3], ["2026-10-27", 4])],
  dogStars: [sortie("FR", ["2026-08-26", 3]), sortie("US", ["2026-10-27", 4])],
  hope: [sortie("FR", ["2026-05-17", 1], ["2026-10-28", 3]), sortie("US", ["2026-10-13", 4])],
  byAnyMeans: [sortie("US", ["2026-10-20", 4])],
  coyote: [sortie("FR", ["2026-09-25", 1], ["2026-10-22", 4]), sortie("US", ["2026-09-29", 4])],
};
test("vff_possible_d_apres_les_dates", () => {
  const jour = "2026-10-29";
  // En France avant le fichier américain : plus suffisant (Your Mother Your Mother Your Mother, Primetime : VFQ seulement).
  // Verity et The Dog Stars restent en VF par leurs noms (TRUEFRENCH, VFF : vff), pas par leurs dates.
  assert.equal(vffPossible(AU_29_OCT.verity, "en", jour), false, "en France avant le fichier américain : doute");
  assert.equal(vffPossible(AU_29_OCT.dogStars, "en", jour), false);
  assert.equal(vffPossible([sortie("FR", ["2026-09-01", 3])], "en", jour), true, "pas de fichier américain");
  assert.equal(vffPossible(AU_29_OCT.hope, "ko", jour), false, "en France après le fichier américain : VFQ");
  assert.equal(vffPossible(AU_29_OCT.byAnyMeans, "en", jour), false, "jamais en France");
  assert.equal(vffPossible(AU_29_OCT.coyote, "en", jour), true, "sortie numérique en France");
  assert.equal(vffPossible(AU_29_OCT.coyote, "en", "2026-10-21"), false, "pas encore");
  assert.equal(vffPossible([], "fr", jour), true, "film français");
  assert.equal(vffPossible([sortie("US", ["2026-10-13", 4]), sortie("FR", ["2026-10-17", 5])], "en", jour), false, "DVD en France : pas une VFF (Runner)");
});

// Une VFQ en vue sans VFF sûre : l'affiche coupée en deux (vfqPossible), sans avis de Lumio (quebec), que les dates
// disent oui ou non (choix de la personne le 2026-11-04 : Hope, L'île des souvenirs). TMDB pas lu ou une série : le
// doute s'efface, la qualité reste celle de Torrentio.
test("avec_dates_vff", async () => {
  const q = { uhd: false, extra: null, fhd: true, hdr10p: false, atmos: false, vf: true, sources: 9, langue: "multi", vfqDoute: true };
  const tmdb = (releases) => async (u) => (String(u).includes("/movie/tt1?")
    ? Response.json({ original_language: "en", release_dates: { results: releases } }) : new Response("", { status: 500 }));
  const env = { TMDB_API_KEY: "k" };
  assert.deepEqual(await avecDatesVff(env, "tt1", q, tmdb(AU_29_OCT.byAnyMeans), "2026-10-29"),
    { uhd: false, extra: null, fhd: true, hdr10p: false, atmos: false, vf: true, sources: 9, langue: "multi", quebec: true, vfqPossible: true });
  const { vfqDoute, ...sansDoute } = q;
  assert.deepEqual(await avecDatesVff(env, "tt1", q, tmdb(AU_29_OCT.dogStars), "2026-10-29"), { ...sansDoute, quebec: true, vfqPossible: true, vffLe: "2026-12-26", vffVers: true },
    "une VFQ en vue, les dates disent oui : moitié aussi, VFF vers la salle en France + 4 mois");
  assert.deepEqual(await avecDatesVff(env, "tt1", { ...q, vf: false, langue: "vo" }, tmdb(AU_29_OCT.byAnyMeans), "2026-10-29"),
    { ...sansDoute, quebec: true, vfqPossible: true, langue: "vf" }, "de la VFQ seulement : visible en VFQ, moitié");
  assert.deepEqual(await avecDatesVff(env, "tt2", q, tmdb([]), "2026-10-29"), sansDoute, "TMDB en panne");
  assert.deepEqual(await avecDatesVff(env, null, q, tmdb([]), "2026-10-29"), sansDoute, "série");
  const sur = { ...sansDoute, vff: true };
  assert.equal(await avecDatesVff(env, "tt1", sur, tmdb([])), sur, "pas de doute : rien n'est lu");
});

// L'avis de StreamFusion ne contredit pas Torrentio quand il ne voit que de la VFQ (quebec).
test("vfq_seulement_streamfusion_ne_la_change_pas", () => {
  const t = { uhd: false, extra: null, fhd: true, hdr10p: false, atmos: false, vf: true, sources: 5, langue: "multi", quebec: true, vfqPossible: true };
  assert.equal(avecStreamFusion(t, { vf: false, sources: 2 }), t);
  assert.equal(avecStreamFusion(t, { vf: true, sources: 2 }), t, "VF sans preuve : la VFQ reste");
  // La VFF prouvée par les noms chez Lumio (Resident Evil, le 11 novembre 2026 : TRUEFRENCH) : plus de doute.
  const vff = avecStreamFusion({ ...t, vffLe: "2027-01-16", vffVers: true }, { vf: true, vff: true, sources: 8, qualite: { u: 1, x: "DV", p: 1, f: 1, a: 0 } });
  assert.deepEqual(vff, { uhd: true, extra: "DV", fhd: true, hdr10p: true, atmos: false, vf: true, sources: 8, langue: "multi", vff: true });
});

// Le doute VFF ou VFQ d'un film récent : les noms et les dates ne le tranchent pas (2026-11-01).
test("vfq_possible_d_apres_les_dates", async () => {
  const env = { TMDB_API_KEY: "k" }, jour = "2026-11-01";
  const sorties = (...l) => l.map(([pays, type, date]) => ({ iso_3166_1: pays, release_dates: [{ type, release_date: date + "T00:00:00.000Z" }] }));
  const lire = (q, results, plus = {}) => avecDatesVff(env, "tt1", q, async () => Response.json({ original_language: "en", release_dates: { results }, ...plus }), jour);
  const french = { vf: true, sources: 9, langue: "vf" }, rien = { vf: false, sources: 4, langue: "vo" };
  const usSeul = sorties(["US", 4, "2026-10-13"]);
  // Seulement « FRENCH », les dates disent non : le doute, et l'avis de Lumio reste utile.
  assert.deepEqual(await lire(french, usSeul), { ...french, vffImpossible: true, vfqPossible: true });
  // Jamais la vieille copie du CDN de TMDB (voir lib/tmdb.js).
  let lue = "";
  await avecDatesVff(env, "tt1", french, async (u) => { lue = String(u); return Response.json({ original_language: "en", release_dates: { results: usSeul } }); }, jour);
  assert.match(lue, /[?&]frais=\d{4}-\d{2}-\d{2}T\d{2}/);
  // Rien en français chez Torrentio : pas de doute tant que personne ne dit VF.
  assert.deepEqual(await lire(rien, usSeul), { ...rien, vffImpossible: true });
  // Une VFQ en vue, les dates disent oui : moitié quand même (Evil Dead Burn, L'île des souvenirs ; choix du 2026-11-04).
  assert.deepEqual(await lire({ ...french, vfqDoute: true }, sorties(["FR", 3, "2026-07-08"], ["US", 4, "2026-08-04"])), { ...french, quebec: true, vfqPossible: true, vffLe: "2026-11-08", vffVers: true });
  // Primetime : en salle en France le 23 septembre, avant le numérique américain, une VFQ en vue : VFF vers le 23 janvier.
  assert.deepEqual(await lire({ ...french, vfqDoute: true }, sorties(["FR", 3, "2026-09-23"], ["US", 4, "2026-11-03"])), { ...french, quebec: true, vfqPossible: true, vffLe: "2027-01-23", vffVers: true });
  // Estimation passée : pas de date.
  assert.deepEqual(await lire({ ...french, vfqDoute: true }, sorties(["FR", 3, "2026-05-01"], ["US", 4, "2026-10-20"])), { ...french, quebec: true, vfqPossible: true });
  // Les dates disent non : moitié, avec la date de la VFF annoncée (Hope : en France après le fichier américain).
  assert.deepEqual(await lire({ ...french, vfqDoute: true }, sorties(["US", 4, "2026-10-13"], ["FR", 4, "2026-12-02"])), { ...french, quebec: true, vfqPossible: true, vffLe: "2026-12-02" });
  // La date française annoncée.
  assert.deepEqual(await lire(french, sorties(["US", 4, "2026-10-13"], ["FR", 4, "2026-11-17"])), { ...french, vffImpossible: true, vfqPossible: true, vffLe: "2026-11-17" });
  // Rien ne change : plateforme en France qui double, sortie mondiale, film français, film ancien, aucune date.
  const netflix = { "watch/providers": { results: { FR: { flatrate: [{ provider_id: 8 }] } } } };
  assert.deepEqual(await lire(french, usSeul, netflix), french, "Netflix en France");
  const pays = ["US", "GB", "DE", "ES", "IT", "BR", "MX", "JP"].map((p) => [p, 4, "2026-10-30"]);
  assert.deepEqual(await lire(french, sorties(...pays)), french, "sortie mondiale");
  assert.deepEqual(await lire(french, usSeul, { original_language: "fr" }), french, "film français");
  assert.deepEqual(await lire(french, sorties(["US", 4, "2024-03-01"])), french, "film ancien");
  assert.deepEqual(await lire(french, []), french, "aucune date");
});

// L'avis appliqué, sans VFF possible : « oui » reste le doute, « non » le lève.
test("avis_sur_un_film_en_doute", () => {
  const q = { uhd: false, extra: null, fhd: true, hdr10p: false, atmos: false, vf: true, sources: 9, langue: "vf", vffImpossible: true, vfqPossible: true };
  assert.equal(avecStreamFusion(q, { vf: true, sources: 2 }).vfqPossible, true);
  const non = avecStreamFusion(q, { vf: false, sources: 3 });
  assert.equal(non.vf, false);
  assert.equal(non.vfqPossible, undefined);
  assert.equal(avecStreamFusion({ ...q, vfqPossible: undefined, vf: false, langue: "vo" }, { vf: true, sources: 1 }).vfqPossible, true);
});

// « FRENCH » seul n'est jamais une preuve de VFF, même du groupe SUPPLY : son « MULTi.FRENCH » de Leviticus portait
// une piste fr-CA (7 novembre 2026). Seuls TRUEFRENCH, VFF, VFI, VF2 prouvent la VF de France.
test("french_seul_n_est_pas_une_vff", () => {
  const vff = (titres) => !!parseQuality(titres.map((title) => ({ name: "Torrentio\n1080p", title }))).vff;
  assert.equal(vff(["Leviticus.2026.MULTi.FRENCH.HDR.2160p.WEB.H265-SUPPLY.mkv"]), false, "Leviticus : VFQ");
  assert.equal(vff(["Beware Boiuna 2026 FRENCH 1080p WEB H264-SUPPLY"]), false);
  assert.equal(vff(["Evil.Dead.Burn.2026.FRENCH.CA.HDR.2160p.WEB.H265-SUPPLY"]), false, "FRENCH.CA : VFQ");
  assert.equal(vff(["Pressure.2026.MULTi.FRENCH.2160p.HDR.DV.WEB-DL.H265-Slay3R.mkv"]), false);
  assert.equal(vff(["Mutiny.2026.MULTi.VFF.2160p.WEB-DL.DDP5.1.HDR.AV1-WHY7726.mkv"]), true);
  assert.equal(vff(["Heart of the Beast MULTI TRUEFRENCH WEBRIP 1080p 2026"]), true);
});

// Sous-titres incrustés (« HC », « HARDSUB ») : les sources en français (drapeau ou VF dans le nom ; sinon toutes) les ont
// toutes ; une seule propre suffit à ne rien dire. Les sources russes de La Gradiva ne comptent pas.
test("sous_titres_incrustes", async () => {
  const { parseQuality, vfDuFrancais } = await import("../lib/qualite.js");
  const flux = (...t) => t.map((title) => ({ name: "Torrentio\n1080p", title }));
  const gradiva = flux("La Gradiva 2026 1080p HC WEB-DL AAC2 0 H 264-SPWEB\n🇫🇷", "La.Gradiva.2026.P.WEB-DL.1080p",
    "La Gradiva 2026 1080p HC WEB-DL AAC2 0 H 264-SPWEB\n🇬🇧 / 🇫🇷", "Градива / La Gradiva [2026 WEB-DLRip-AVC] MVO + Original Fra\n🇬🇧 / 🇷🇺");
  assert.equal(parseQuality(gradiva).incruste, true);
  assert.equal(parseQuality(flux("Film.2026.FRENCH.1080p.WEB", "Film.2026.HC.1080p\n🇫🇷")).incruste, undefined);
  assert.equal(parseQuality(flux("Film.2026.HARDSUB.720p")).incruste, true);
  assert.equal(parseQuality(flux("Schindler.HCJ.1080p")).incruste, undefined);
  // un film en français : ses sources le rendent regardable, la mention reste
  const fr = vfDuFrancais(parseQuality(gradiva));
  assert.deepEqual([fr.vf, fr.langue, fr.incruste], [true, "vf", true]);
  assert.equal(vfDuFrancais({ vf: false, sources: 0 }).vf, false);
});

// Les Misérables (film français), au cinéma : chez Torrentio, des copies filmées en salle et deux fichiers doublés en
// russe. Le russe n'est pas la VO : ça ne rend pas le film regardable (la fiche disait « Déjà dispo », le 6 décembre 2026).
test("film_francais_double_dans_une_autre_langue_pas_dispo", async () => {
  const { parseQuality, vfDuFrancais } = await import("../lib/qualite.js");
  const flux = (...t) => t.map((title) => ({ name: "Torrentio\n1080p", title }));
  const miserables = parseQuality([...flux("Дочь / Отверженные (2026) WEB-DL 1080p от ExKinoRay\n👤 14 ⚙️ Rutor / 🇷🇺",
    "Дочь / Отверженные (2026) WEB-DLRip-AVC\n👤 132 ⚙️ Rutor / 🇷🇺"),
    { name: "Torrentio\nCAM", title: "Les.miserables.2026.1080p.CAMRip.LAT.DUB.mp4\n🇲🇽" }]);
  assert.deepEqual([miserables.sources, miserables.etranger], [2, true]);
  assert.equal(vfDuFrancais(miserables).vf, false);
  // une seule source qui peut porter la VO (sans drapeau, avec 🇫🇷, ou « Original Fra ») : regardable
  for (const autre of ["Coward.2026.1080p.WEB-DL.CINEPHILIA", "Film 2026 WEB-DL\n🇬🇧 / 🇫🇷", "Градива [2026 WEB-DLRip] MVO + Original Fra\n🇬🇧 / 🇷🇺"]) {
    const q = parseQuality(flux("Дочь (2026) WEB-DL\n🇷🇺", autre));
    assert.equal(q.etranger, undefined, autre);
    assert.equal(vfDuFrancais(q).vf, true, autre);
  }
});

// La même règle que l'addon : film en français encore au cinéma, sans sortie chez soi.
test("film_francais_seulement_au_cinema", async () => {
  const { seulementAuCinema } = await import("../lib/statut.js");
  const film = (dates, x = {}) => ({ type: "movie", originalLanguage: "fr", releases: [{ iso_3166_1: "FR", release_dates: dates.map(([type, d]) => ({ type, release_date: d })) }], ...x });
  const oui = (f) => seulementAuCinema(f, "2026-12-06");
  assert.equal(oui(film([[3, "2026-11-18"]])), true, "au cinéma");
  assert.equal(oui(film([[3, "2026-12-20"]])), true, "pas encore sorti");
  assert.equal(oui(film([[3, "2026-07-01"]])), false, "plus de 4 mois");
  assert.equal(oui(film([[3, "2026-11-18"], [4, "2026-12-01"]])), false, "sortie numérique passée");
  assert.equal(oui(film([[3, "2026-11-18"]], { plateformeFrance: true })), false, "sur une plateforme");
  assert.equal(oui(film([[3, "2026-11-18"]], { originalLanguage: "en" })), false, "pas en français");
  assert.equal(oui(film([[4, "2026-11-18"]])), false, "jamais en salle");
});

// Film indépendant dont Torrentio finit par voir un fichier VFF alors que les trackers avaient déjà prouvé `franche` :
// `avisDuJour(..., true)` lit l'avis gardé en base (`?garde=1`, sans appel AllDebrid) et `oublierAvisDuJour` le vide aussi.
test("avis_du_jour_garde_recupere_franche_et_vffDepuis", async () => {
  const { avisDuJour, oublierAvisDuJour, resetMemo } = await import("../lib/qualite.js");
  resetMemo();
  const vus = [];
  const faux = async (url) => {
    vus.push(url);
    return new Response(JSON.stringify({ vf: true, vff: true, franche: true, vffDepuis: "2026-12-15" }), { status: 200 });
  };
  const a = await avisDuJour("https://addon.test", "movie/tt31495504", "cle", faux, true);
  assert.deepEqual(a, { vf: true, vff: true, franche: true, vffDepuis: "2026-12-15" });
  assert.deepEqual(vus, ["https://addon.test/sf/movie/tt31495504.json?garde=1"]);
  // En mémoire ensuite, puis vidé par oublierAvisDuJour
  await avisDuJour("https://addon.test", "movie/tt31495504", "cle", faux, true);
  assert.equal(vus.length, 1);
  oublierAvisDuJour("movie/tt31495504");
  await avisDuJour("https://addon.test", "movie/tt31495504", "cle", faux, true);
  assert.equal(vus.length, 2);
});

// Une vieille série est redemandée bien moins souvent à l'addon (quota Cloudflare du 23 décembre 2026) ; un titre récent
// garde ses durées : une VF qui arrive doit vite se voir sur son affiche.
test("avis_du_jour_garde_plus_longtemps_pour_une_vieille_serie", async (t) => {
  const { avisDuJour, resetMemo } = await import("../lib/qualite.js");
  resetMemo();
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 });
  const reponses = { "tt1:1:1": { vf: true }, "tt2:1:1": { vf: false }, "tt3:1:1": { erreur: true } };
  let vus = [];
  const faux = async (url) => { const id = /series\/(.+)\.json/.exec(url)[1]; vus.push(id); return new Response(JSON.stringify(reponses[id])); };
  const tous = async (vieux) => { vus = []; for (const id of Object.keys(reponses)) await avisDuJour("https://addon.test", `series/${id}`, "cle", faux, false, vieux); return vus; };
  const heures = (h) => t.mock.timers.tick(h * 3600000);
  assert.equal((await tous(true)).length, 3);
  heures(5); assert.deepEqual(await tous(true), []);
  heures(2); assert.deepEqual(await tous(true), ["tt3:1:1"]);          // 7 h : sans avis
  heures(5.5); assert.deepEqual(await tous(true), ["tt2:1:1"]);        // 12 h 30 : « pas de VF »
  heures(12); assert.ok((await tous(true)).includes("tt1:1:1"));       // 25 h : « VF »
  resetMemo();
  await tous(false);
  heures(0.6); assert.deepEqual(await tous(false), ["tt3:1:1"]);
  heures(0.45); assert.deepEqual(await tous(false), ["tt2:1:1"]);
});

// Primetime : en salle en France le 23 septembre, en numérique aux États-Unis le 3 novembre 2026.
test("doute_des_dates_sans_torrentio", async () => {
  const { douteDesDates } = await import("../lib/qualite.js");
  const r = (pays, type, d) => ({ iso_3166_1: pays, release_dates: [{ type, release_date: `${d}T00:00:00.000Z` }] });
  const primetime = { type: "movie", originalLanguage: "en", releases: [r("FR", 3, "2026-09-23"), r("US", 4, "2026-11-03")] };
  const q = { vf: true, uhd: true }, le = (f, x = q) => douteDesDates(x, f, "2026-12-27");
  assert.deepEqual(le(primetime), { ...q, vfqPossible: true, vffLe: "2027-01-23", vffVers: true });
  for (const x of [{ vf: false }, { ...q, vff: true }, null]) assert.equal(le(primetime, x), x);
  assert.equal(le({ ...primetime, originalLanguage: "fr" }), q);
  assert.equal(le({ ...primetime, abonnementVf: true }), q);
  assert.equal(le({ ...primetime, releases: [r("US", 4, "2026-11-03"), r("FR", 4, "2026-12-20")] }), q, "sortie en numérique en France : la VFF est là");
});
