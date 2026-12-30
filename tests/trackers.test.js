// La date d'arrivée de la VFF lue sur les trackers (worker/trackers.js, tourneeTrackers) : Toi, Moi et la Toscane, en
// VFF depuis le 17 août 2026, était affiché « depuis le 4 déc. » (le jour où on l'avait vue).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { premiereVff, vffFranche, vfDesTrackers } from "../worker/trackers.js";
import worker, { tourneeTrackers, oublierAvis, demanderTrackers, demanderSansVf } from "../worker/index.js";
import { fakeD1 } from "./support/d1.mjs";

const H = 3600000;
const jour = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const midi = (n) => Date.parse(`${jour(n)}T11:00:00Z`);
const fichier = (title, n, tmdbId = "900") => ({ title, publishedAt: midi(n), tmdbId });
const VFF = [fichier("Film.2026.MULTi.TRUEFRENCH.1080p.WEB.H264-A", -2), fichier("Film.2026.MULTi.VF2.2160p.WEB.H265-B", -1)];

test("premiereVff : le jour du plus ancien fichier VFF", () => {
  assert.equal(premiereVff(VFF, 900), jour(-2));
});
test("premiereVff : un fichier seul ne suffit pas (L'Invitation, un seul « VFF » : en fait une VFQ)", () => {
  assert.equal(premiereVff([VFF[0]], 900), null);
});
test("premiereVff : ni WEBRip, ni VFQ, ni MULTi seul, ni un autre film", () => {
  assert.equal(premiereVff([
    fichier("Film.2026.MULTi.VFF.2160p.WEBRIP.x265-HBO", -9), fichier("Film.2026.MULTi.VFF.1080p.HDTS-X", -9),
    fichier("Film.2026.MULTi.VFQ.1080p.WEB-Q", -9), fichier("Film.2026.MULTi.1080p.WEB-M", -9),
    fichier("Autre.2026.MULTi.VFF.1080p.WEB-A", -9, "1"), fichier("Autre.2026.MULTi.VFF.2160p.WEB-B", -9, "1"),
  ], 900), null);
});

const equipes = (langue, ...noms) => noms.map((e) => fichier(`Film.2026.MULTi.${langue}.1080p.WEB.H264-${e}`, -2));
const FRANCHE = equipes("VFF", "SUPPLY", "PiCKLES", "dAv");

test("vffFranche : trois équipes en VFF, plus nombreuses que la VFQ (Klara, 8 décembre 2026)", () => {
  assert.equal(vffFranche(FRANCHE, 900), true);
  assert.equal(vffFranche([...FRANCHE, ...equipes("VFQ", "Q1", "Q2")], 900), true);
});
test("vffFranche : deux équipes mais trois fichiers VFF et aucune VFQ en face (The Last Pickpocket, 15 décembre 2026)", () => {
  const f = [...equipes("VFF", "SUPPLY", "PiCKLES"), fichier("Film.2026.MULTi.VFF.2160p.WEB.H265-SUPPLY", -2)];
  assert.equal(vffFranche(f, 900), true);
  assert.equal(vffFranche([...f, ...equipes("VFQ", "Q1")], 900), false);
});
test("vffFranche : moins de trois équipes, ou la VFQ aussi nombreuse (Mutiny, L'Invitation) : non", () => {
  assert.equal(vffFranche(VFF, 900), false);
  assert.equal(vffFranche(equipes("VFF", "A", "A", "A"), 900), false);
  assert.equal(vffFranche([...FRANCHE, ...equipes("VFQ", "Q1", "Q2", "Q3")], 900), false);
  assert.equal(vffFranche([...FRANCHE.slice(0, 2), fichier("Film.2026.MULTi.VFF.1080p.WEBRip.x265-C", -2)], 900), false);
  assert.equal(vffFranche(FRANCHE, 1), false);
});

let env, appels, fichiers, rangees, trackersOk;
beforeEach(() => {
  oublierAvis();
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  appels = []; fichiers = VFF; trackersOk = true;
  rangees = { bientot: [{ id: "tt900", released: `${jour(1)}T00:00:00.000Z` }], semaine: [] };
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes("/find/tt")) {
      const id = Number(/tt(\d+)/.exec(u)[1]);
      return Response.json({ movie_results: [{ id, title: "Film", original_title: "Film", release_date: "2026-05-01" }] });
    }
    appels.push(u);
    if (u === "https://t.test/api/auth/login") return new Response("{}", { headers: { "set-cookie": "s=1; Path=/; HttpOnly" } });
    if (u.startsWith("https://t.test/api/streams/movie?")) {
      assert.equal(opts.headers.Cookie, "s=1");
      return Response.json({ trackers: [{ tracker: "A", ok: trackersOk, results: trackersOk ? fichiers : [] }] });
    }
    throw new Error("appel inattendu : " + u);
  };
  env = { TMDB_API_KEY: "tmdb", LIENS: fakeD1(), TRACKERS_URL: "https://t.test/", TRACKERS_PSEUDO: "p", TRACKERS_MDP: "m" };
});
const lire = async (p) => ({ metas: p.includes("skip") ? [] : p.includes("bientot") ? rangees.bientot : rangees.semaine });
const tournee = (t = Date.now()) => tourneeTrackers(env, lire, { now: t, pause: 0 });
const recherches = () => appels.filter((u) => u.includes("/api/streams/")).length;
const avis = (cle = "movie/tt900") => env.LIENS.avis.has(cle) ? JSON.parse(env.LIENS.avis.get(cle).avis) : null;

test("VFF trouvée : avis VFF daté du fichier, jour commun, affiche à redessiner", async () => {
  const r = await tournee();
  assert.deepEqual(r.vff, ["movie/tt900"]);
  assert.equal(avis().vff, true);
  assert.equal(avis().vffDepuis, jour(-2));
  assert.equal(env.LIENS.jours.get("movie/tt900").depuis, jour(-2));
  assert.ok(env.LIENS.nouvelles.has("movie/tt900"));
});

test("une date trop tardive déjà gardée est corrigée, sans redessiner une vieille VFF", async () => {
  fichiers = [fichier("F.MULTi.VFF.1080p.WEB-A", -100), fichier("F.MULTi.VF2.2160p.WEB-B", -97)];
  env.LIENS.jours.set("movie/tt900", { cle: "movie/tt900", vu: jour(-1), depuis: jour(-1) });
  env.LIENS.avis.set("movie/tt900", { cle: "movie/tt900", avis: JSON.stringify({ vf: true, vff: true, sources: 3, l: 4, vffDepuis: jour(-1) }), t: Date.now(), depuis: null });
  await tournee();
  assert.equal(avis().vffDepuis, jour(-100));
  assert.equal(env.LIENS.jours.get("movie/tt900").depuis, jour(-100));
  assert.equal(env.LIENS.nouvelles.size, 0);
});

test("VFF franche : notée dans l'avis, et le film n'est plus redemandé", async () => {
  fichiers = FRANCHE;
  await tournee();
  assert.equal(avis().franche, true);
  await tournee(Date.now() + 48 * H);
  assert.equal(recherches(), 1);
});

test("VFF trouvée mais pas encore franche : relue, jusqu'à l'être", async () => {
  const t = Date.now();
  await tournee(t);
  assert.equal(avis().franche, undefined);
  fichiers = FRANCHE;
  await tournee(t + 3 * H);
  assert.equal(recherches(), 2);
  assert.equal(avis().franche, true);
  assert.equal(avis().vffDepuis, jour(-2));
});

test("trouvée et franche : remise si un autre avis l'a effacée", async () => {
  fichiers = FRANCHE;
  await tournee();
  env.LIENS.avis.set("movie/tt900", { cle: "movie/tt900", avis: JSON.stringify({ vf: false, sources: 1, l: 4 }), t: Date.now(), depuis: null });
  env.LIENS.jours.delete("movie/tt900");
  await tournee(Date.now() + 48 * H);
  assert.equal(recherches(), 2);
  assert.equal(avis().vffDepuis, jour(-2));
  assert.equal(avis().franche, true);
});

test("sans VFF : un film attendu est relu après 2 h, un autre après un jour", async () => {
  fichiers = [];
  rangees.semaine = [{ id: "tt901", released: `${jour(-30)}T00:00:00.000Z` }];
  const t = Date.now();
  await tournee(t);
  assert.equal(recherches(), 2);
  await tournee(t + H);
  assert.equal(recherches(), 2);
  await tournee(t + 2 * H);
  assert.equal(recherches(), 3);
  await tournee(t + 24 * H);
  assert.equal(recherches(), 5);
  assert.equal(avis(), null);
});

test("10 films au plus par passage, les attendus d'abord", async () => {
  fichiers = [];
  rangees.semaine = Array.from({ length: 19 }, (_, i) => ({ id: `tt${100 + i}`, released: `${jour(-30)}T00:00:00.000Z` }));
  await tournee();
  assert.equal(recherches(), 10);
  assert.ok(appels.find((u) => u.includes("/api/streams/")).includes("tmdbId=900"));
});

test("aucun tracker n'a répondu : pas noté, relu au passage suivant", async () => {
  trackersOk = false;
  await tournee();
  await tournee();
  assert.equal(recherches(), 2);
});

test("réveil toutes les 5 minutes, seulement avec les secrets", async () => {
  const reveil = async (minute, e) => {
    const demandes = [], attentes = [];
    await worker.scheduled({ cron: "*/5 * * * *", scheduledTime: Date.UTC(2026, 11, 8, 10, minute) },
      { ...e, SELF: { fetch: async (r) => { demandes.push(new URL(r.url).search); return Response.json({}); } } },
      { waitUntil: (p) => attentes.push(p) });
    await Promise.all(attentes);
    return demandes;
  };
  assert.deepEqual(await reveil(15, env), ["?trackers=1"]);
  assert.deepEqual(await reveil(20, env), ["?trackers=1"]);
  assert.deepEqual(await reveil(15, { TMDB_API_KEY: "tmdb" }), []);
});

test("sans les secrets : rien du tout", async () => {
  delete env.TRACKERS_URL;
  assert.deepEqual(await tournee(), { vus: 0, relus: 0, vff: [] });
  assert.equal(appels.length, 0);
});

test("connexion refusée : une erreur dite, rien d'écrit", async () => {
  globalThis.fetch = async () => new Response("{}", { status: 401 });
  assert.equal((await tournee()).erreur, "connexion 401");
  assert.equal(env.LIENS.ecritures.length, 0);
});

test("film demandé par sa fiche, hors des rangées (La Nirvana, sans VF chez Torrentio, quota de Lumio dépensé) : relu sur les trackers", async () => {
  rangees = { bientot: [], semaine: [] };
  await demanderTrackers(env, [["tt900", jour(-120)]]);
  await demanderTrackers(env, [["tt900", ""], ["pas-un-id", ""]]);
  assert.equal(env.LIENS.demandes.size, 1);
  assert.equal(env.LIENS.demandes.get("movie/tt900").jour, jour(-120));
  const r = await tournee();
  assert.deepEqual(r.vff, ["movie/tt900"]);
  assert.equal(avis().vf, true);
  // une demande de plus de 60 jours : plus relue
  env.LIENS.demandes.get("movie/tt900").t = Date.now() - 61 * 86400000;
  assert.equal((await tournee(Date.now() + 48 * H)).vus, 0);
});

// « SANS VF » d'après les trackers français : tous en marche, et rien qui dise une VF.
test("vfDesTrackers : vf, non, ou doute", async () => {
  const avis = (...trackers) => {
    globalThis.fetch = async () => Response.json({ trackers });
    return vfDesTrackers({ TRACKERS_URL: "https://trackers.test" }, "s=1", { id: 900, title: "Film", release_date: "2024-01-01" });
  };
  const t = (...noms) => ({ ok: true, results: noms.map((n) => fichier(n, -9)) }), panne = { ok: false, results: [] };
  assert.equal(await avis(t(), t()), "non");                                        // Take My Hand
  assert.equal(await avis(t("Film.2017.1080p.VOSTFR.AAC"), t()), "non");            // Bad Genius
  assert.equal(await avis(t("Film.2004.VOSTFR.1080p"), t("Film.2004.MULTI.VFF.576p")), "vf");   // Locataires
  assert.equal(await avis(t("Film.2004.FRENCH.DVDRip"), panne), "vf");
  assert.equal(await avis(t("Film.2004.MULTi.1080p"), t()), "doute");
  assert.equal(await avis(t("Film.2004.VOSTFR.1080p"), panne), null);
  assert.equal(await avis(t("Film.2004.VOSTFR.1080p"), t(), panne), "non");
  assert.equal(await avis(t()), null);
  assert.equal(await avis(), null);
  // le fichier d'un autre film ne dit rien
  assert.equal(await avis({ ok: true, results: [fichier("Autre.2004.FRENCH.1080p", -9, "1")] }, t()), "non");
});

test("demanderSansVf : une ligne par film, une écriture par semaine", async () => {
  oublierAvis();
  const env = { LIENS: fakeD1() }, now = Date.now();
  await demanderSansVf(env, "tt1", 11, now);
  await demanderSansVf(env, "tt1", 11, now + H);
  await demanderSansVf(env, "pas-un-id", 12, now);
  await demanderSansVf(env, "tt2", undefined, now);
  assert.deepEqual([...env.LIENS.sansvf.values()], [{ imdb: "tt1", tmdb: 11, t: now }]);
  await demanderSansVf(env, "tt1", 11, now + 8 * 24 * H);
  assert.equal(env.LIENS.sansvf.get("tt1").t, now + 8 * 24 * H);
});

// Depuis le 20 décembre 2026, 2 438 films demandés : la requête dépassait les 100 paramètres de D1, et plus aucun film
// n'était lu. Scrooge, en VFF sur les trackers, restait « Dispo le 29 déc. ».
test("des milliers de films demandés : la tournée marche encore, les films des rangées d'abord", async () => {
  await demanderTrackers(env, Array.from({ length: 2500 }, (_, i) => [`tt${10000 + i}`, ""]));
  rangees.semaine = [{ id: "tt901", released: `${jour(-30)}T00:00:00.000Z` }];
  const r = await tournee();
  assert.equal(r.relus, 10);
  assert.equal(avis().vff, true);
  const lus = appels.filter((u) => u.includes("/api/streams/")).map((u) => new URL(u).searchParams.get("tmdbId"));
  assert.deepEqual(lus.slice(0, 2), ["900", "901"]);
  // au passage suivant, d'autres films
  await tournee(Date.now() + 5 * 60000);
  assert.equal(new Set(appels.filter((u) => u.includes("/api/streams/"))).size, 20);
});
test("la liste des films demandés illisible : ceux des rangées sont lus quand même", async () => {
  const prepare = env.LIENS.prepare;
  env.LIENS.prepare = (sql) => { if (sql.includes("FROM vff_demandes d")) throw new Error("D1_ERROR"); return prepare(sql); };
  assert.deepEqual((await tournee()).vff, ["movie/tt900"]);
});
