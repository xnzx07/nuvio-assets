import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { aiEnv, aiProfile, aiProfiles, aiTitles, aiMiss, aiRenewal } from "../worker/ai.js";

// Cache Cloudflare simulé (clé = adresse) et fetch espion : chaque test choisit ce que répond Gemini.
let store, calls, answer;
beforeEach(() => {
  store = new Map();
  calls = [];
  answer = () => new Response("{}", { status: 500 });
  globalThis.caches = {
    default: {
      match: async (req) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
      put: async (req, res) => { store.set(req.url, await res.text()); },
    },
  };
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), key: (init.headers || {})["x-goog-api-key"], tools: init.body ? JSON.parse(init.body).tools : undefined });
    return answer(String(url), init);
  };
});
const geminiSays = (obj) => () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }));

test("aiEnv_cle_utilisateur", () => {
  const env = { GEMINI_API_KEY: "INST", X: 1 };
  const out = aiEnv(env, { k: "USER" });
  assert.equal(out.GEMINI_API_KEY, "USER");
  assert.equal(out.X, 1);
  assert.equal(env.GEMINI_API_KEY, "INST");
});

test("aiEnv_sans_cle_prive", () => {
  assert.equal(aiEnv({ GEMINI_API_KEY: "INST" }, { k: "" }).GEMINI_API_KEY, "");
});

test("aiEnv_sans_cle_public", () => {
  assert.equal(aiEnv({ GEMINI_API_KEY: "INST", GEMINI_PUBLIC: "on" }, { k: "" }).GEMINI_API_KEY, "INST");
});

test("lecture_seule_en_cache", async () => {
  store.set("https://cache.local/profile/v3/movie-1", JSON.stringify({ pourQui: "Pour toi", aSavoir: "" }));
  const r = await aiProfile({ GEMINI_API_KEY: "" }, null, "movie-1", "…");
  assert.equal(r.pourQui, "Pour toi");
  assert.equal(r.cached, true);
  assert.equal(calls.length, 0);
});

test("lecture_seule_absent", async () => {
  const r = await aiProfile({ GEMINI_API_KEY: "" }, null, "movie-5", "…");
  assert.equal(r.pourQui, "");
  assert.equal(r.error, undefined);
  assert.equal(calls.length, 0);
});

test("cle_refusee_au_repos", async () => {
  answer = () => new Response(JSON.stringify({ error: { message: "API key not valid" } }), { status: 403 });
  const r = await aiProfile({ GEMINI_API_KEY: "BAD-KEY-1" }, null, "movie-2", "…");
  assert.ok(r.error);
  const before = calls.length;
  assert.ok(before > 0);
  await aiProfile({ GEMINI_API_KEY: "BAD-KEY-1" }, null, "movie-3", "…");
  assert.equal(calls.length, before);
});

test("repos_par_cle", async () => {
  answer = () => new Response("{}", { status: 429 });
  await aiProfile({ GEMINI_API_KEY: "QUOTA-KEY-A" }, null, "movie-6", "…");
  answer = geminiSays({ pour_qui: "Pour B", a_savoir: "" });
  calls = [];
  const r = await aiProfile({ GEMINI_API_KEY: "OTHER-KEY-B" }, null, "movie-4", "…");
  assert.ok(calls.length > 0);
  assert.equal(calls[0].key, "OTHER-KEY-B");
  assert.equal(r.pourQui, "Pour B");
});

test("recherche_sans_cle_en_cache", async () => {
  store.set(`https://cache.local/ai/v5/${encodeURIComponent("film ou un mec revit la meme journee")}`, JSON.stringify([{ title: "Groundhog Day", year: 1993 }]));
  const r = await aiTitles({ GEMINI_API_KEY: "" }, null, "film où un mec revit la même journée");
  assert.deepEqual(r.titles, [{ title: "Groundhog Day", year: 1993 }]);
  assert.equal(aiMiss(r), null);
  assert.equal(calls.length, 0);
});

test("recherche_sans_cle_absente", async () => {
  const r = await aiTitles({ GEMINI_API_KEY: "" }, null, "une requete jamais posee");
  assert.equal(aiMiss(r), "absent");
  assert.equal(calls.length, 0);
});

test("recherche_attente_ou_erreur", () => {
  assert.equal(aiMiss(null), "attente");
  assert.equal(aiMiss({ titles: [], error: "429" }), "erreur");
});

test("limite_bonus_par_cle", async () => {
  answer = geminiSays({ pour_qui: "Pour toi", a_savoir: "" });
  for (let i = 0; i < 6; i++) await aiProfile({ GEMINI_API_KEY: "LIMIT-KEY-A" }, null, `limit-a-${i}`, "…");
  const refused = await aiProfile({ GEMINI_API_KEY: "LIMIT-KEY-A" }, null, "limit-a-7", "…");
  assert.equal(refused.error, "trop de demandes cette minute");
  const other = await aiProfile({ GEMINI_API_KEY: "LIMIT-KEY-B" }, null, "limit-b-1", "…");
  assert.equal(other.pourQui, "Pour toi");
});

const row = (n) => [{ key: `movie-${n}`, id: n, text: "Film : « Test »" }];

test("rangee_sans_cle", async () => {
  const r = await aiProfiles({ GEMINI_API_KEY: "" }, row(900));
  assert.equal(r.asked, 0);
  assert.equal(calls.length, 0);
});

test("rangee_repos_par_cle", async () => {
  answer = () => new Response("{}", { status: 429 });
  await aiProfiles({ GEMINI_API_KEY: "ROW-KEY-AAAAAAAA" }, row(901));
  calls = [];
  await aiProfiles({ GEMINI_API_KEY: "ROW-KEY-AAAAAAAA" }, row(903));
  assert.equal(calls.length, 0);
  answer = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ items: [{ id: 902, pour_qui: "Pour B", a_savoir: "" }] }) }] } }] }));
  calls = [];
  const r = await aiProfiles({ GEMINI_API_KEY: "ROW-KEY-BBBBBBBB" }, row(902));
  assert.equal(calls[0].key, "ROW-KEY-BBBBBBBB");
  assert.equal(r.saved, 1);
});

const refused = () => new Response(JSON.stringify({ error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } }), { status: 400 });

test("cle_refusee_recherche_un_seul_essai", async () => {
  answer = refused;
  const r = await aiTitles({ GEMINI_API_KEY: "SRCH-BAD-KEY-SRCHBAD1" }, null, "une premiere recherche");
  assert.ok(r.error);
  assert.equal(calls.length, 1);
  calls = [];
  await aiTitles({ GEMINI_API_KEY: "SRCH-BAD-KEY-SRCHBAD1" }, null, "une deuxieme recherche");
  assert.equal(calls.length, 0);
});

test("erreur_400_de_requete_sans_repos", async () => {
  answer = () => new Response(JSON.stringify({ error: { code: 400, message: "Invalid value at 'generation_config.thinking_config'" } }), { status: 400 });
  await aiProfile({ GEMINI_API_KEY: "REQ-400-KEY-REQ400K1" }, null, "movie-950", "…");
  answer = geminiSays({ pour_qui: "Pour toi", a_savoir: "" });
  calls = [];
  const r = await aiProfile({ GEMINI_API_KEY: "REQ-400-KEY-REQ400K1" }, null, "movie-951", "…");
  assert.ok(calls.length > 0);
  assert.equal(r.pourQui, "Pour toi");
});

test("demande_en_cours_par_cle", async () => {
  answer = (url, init) => (init.headers["x-goog-api-key"] === "PEND-KEY-AAAAAAAA" ? refused() : geminiSays({ pour_qui: "Pour B", a_savoir: "" })());
  const [a, b] = await Promise.all([
    aiProfile({ GEMINI_API_KEY: "PEND-KEY-AAAAAAAA" }, null, "movie-960", "…"),
    aiProfile({ GEMINI_API_KEY: "PEND-KEY-BBBBBBBB" }, null, "movie-960", "…"),
  ]);
  assert.ok(a.error);
  assert.equal(b.pourQui, "Pour B");
});

// Recherche Google refusée (offre gratuite) : 429 à la demande avec l'outil, réponse normale sans lui.
const sansRecherche = (url, init) => (JSON.parse(init.body).tools
  ? new Response("{}", { status: 429 })
  : geminiSays({ statut: "RENOUVELEE", precision: "prévue en 2027", date: "2027" })());
const recherches = () => calls.filter((c) => c.tools).length;

test("recherche_refusee_plus_retentee", async () => {
  const env = { GEMINI_API_KEY: "FREE-KEY-1" };
  answer = sansRecherche;
  const first = await aiRenewal(env, null, "tv-1-s2", "…", true);
  assert.equal(first.status, "RENOUVELEE");
  assert.equal(recherches(), 1);
  calls = [];
  const second = await aiRenewal(env, null, "tv-2-s2", "…", true);
  assert.equal(second.status, "RENOUVELEE");
  assert.equal(calls.length, 1);
  assert.equal(recherches(), 0);
});

test("recherche_refusee_ne_met_aucun_modele_au_repos", async () => {
  const env = { GEMINI_API_KEY: "FREE-KEY-2" };
  answer = sansRecherche;
  const r = await aiRenewal(env, null, "tv-3-s2", "…", false);
  assert.equal(r.status, "");
  assert.equal(r.error, undefined);
  assert.equal(calls.length, 1);
  // Rien de gardé, et plus rien demandé pour une série sans extraits tant que la recherche est en pause.
  assert.equal(store.size, 0);
  calls = [];
  await aiRenewal(env, null, "tv-6-s2", "…", false);
  assert.equal(calls.length, 0);
  calls = [];
  answer = geminiSays({ pour_qui: "Pour toi", a_savoir: "" });
  const p = await aiProfile(env, null, "movie-7", "…");
  assert.equal(p.pourQui, "Pour toi");
  assert.match(calls[0].url, /gemini-3\.5-flash-lite/);
});

test("recherche_refusee_par_cle", async () => {
  answer = sansRecherche;
  await aiRenewal({ GEMINI_API_KEY: "FREE-KEY-3" }, null, "tv-4-s2", "…", true);
  calls = [];
  answer = geminiSays({ statut: "RENOUVELEE", precision: "", date: "2027-03" });
  const r = await aiRenewal({ GEMINI_API_KEY: "PAID-KEY-4" }, null, "tv-5-s2", "…", true);
  assert.equal(r.date, "2027-03");
  assert.equal(recherches(), 1);
});
