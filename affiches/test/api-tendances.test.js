import { test, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { makeTendances } from "../api/tendances.js";
import { resetMemo, secondesAvantBascule } from "../lib/tendances.js";

beforeEach(() => resetMemo());
const req = (q) => new Request(`https://affiches.test/api/tendances?${q}`);
const ADDON = "https://addon.test";
const env = { TMDB_API_KEY: "k", ADDON_URL: ADDON };
// L'addon publie la photo qu'il a prise (addon : null = injoignable) ; TMDB, le classement du moment.
const sources = (calls = [], addon = { movie: [3, 1, 2], series: [9] }) => async (u) => {
  calls.push(String(u));
  const m = /^https:\/\/addon\.test\/tendances\/(movie|series)\.json$/.exec(String(u));
  if (m) return addon ? new Response(JSON.stringify({ ids: addon[m[1]] })) : new Response("", { status: 503 });
  const p = Number(new URL(String(u)).searchParams.get("page"));
  return new Response(JSON.stringify({ results: [{ id: p * 10 }, { id: p * 10 + 1 }] }));
};
const age = (res, h) => Number(/max-age=(\d+)/.exec(res.headers.get(h))[1]);

// La photo du jour est celle de l'addon, la même pour toutes les instances : gardée au CDN jusqu'au changement.
test("photo_du_jour", async () => {
  const calls = [];
  const res = await makeTendances({ fetchImpl: sources(calls), env })(req("type=movie"));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ids: [3, 1, 2] });
  // Gardée une heure au plus : l'addon corrige la photo chaque heure (corrigerTendances).
  const s = Math.min(3600, secondesAvantBascule());
  assert.ok(Math.abs(age(res, "Cache-Control") - s) <= 2, res.headers.get("Cache-Control"));
  assert.ok(Math.abs(age(res, "Vercel-CDN-Cache-Control") - s) <= 2);
  assert.deepEqual(calls, [`${ADDON}/tendances/movie.json`]);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
});

test("series_et_demandes_invalides", async () => {
  const calls = [];
  const res = await makeTendances({ fetchImpl: sources(calls), env })(req("type=series"));
  assert.deepEqual(await res.json(), { ids: [9] });
  assert.deepEqual(calls, [`${ADDON}/tendances/series.json`]);
  assert.equal((await makeTendances({ fetchImpl: sources(), env })(req("type=anime"))).status, 404);
});

// Addon injoignable : le classement du moment chez TMDB, gardé 5 minutes seulement (on redemande ensuite à l'addon).
test("addon_injoignable_tmdb_en_secours", async () => {
  const calls = [];
  const res = await makeTendances({ fetchImpl: sources(calls, null), env })(req("type=movie"));
  // Signalé comme secours : les affiches ne s'en servent pas pour leurs N° (lib/tendances.js, lireRang).
  assert.deepEqual(await res.json(), { ids: [10, 11, 20, 21, 30, 31], secours: true });
  assert.ok(age(res, "Cache-Control") <= 300 && age(res, "Vercel-CDN-Cache-Control") <= 300, res.headers.get("Cache-Control"));
  assert.ok(calls.some((u) => u.includes("/trending/movie/day")));
  // Le secours n'est pas gardé jusqu'au changement : l'addon revenu, sa photo est servie.
  const t = Date.now();
  mock.timers.enable({ apis: ["Date"], now: t + 301 * 1000 });
  try {
    const apres = await makeTendances({ fetchImpl: sources(), env })(req("type=movie"));
    assert.deepEqual(await apres.json(), { ids: [3, 1, 2] });
  } finally { mock.timers.reset(); }
});

test("addon_et_tmdb_en_panne", async () => {
  const res = await makeTendances({ fetchImpl: async () => new Response("", { status: 500 }), env })(req("type=movie"));
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
});

// Relecture horaire en panne le même jour : on garde la photo valide déjà lue (pas de secours, pas d'affiches sans N°),
// et on réessaie 5 minutes plus tard.
test("panne_horaire_garde_la_photo_du_jour", async () => {
  const base = Date.UTC(2026, 11, 17, 10, 0, 0);
  mock.timers.enable({ apis: ["Date"], now: base });
  try {
    const ok = await makeTendances({ fetchImpl: sources([], { movie: [3, 1, 2], series: [9] }), env })(req("type=movie"));
    assert.deepEqual(await ok.json(), { ids: [3, 1, 2] });
    // 1 h + 1 s plus tard, l'addon échoue : la photo valide du jour reste servie (sans secours)
    mock.timers.tick(3601 * 1000);
    const panne = await makeTendances({ fetchImpl: sources([], null), env })(req("type=movie"));
    assert.deepEqual(await panne.json(), { ids: [3, 1, 2] });
    // 5 min + 1 s plus tard, l'addon répond avec la photo corrigée : elle est reprise
    mock.timers.tick(301 * 1000);
    const reprise = await makeTendances({ fetchImpl: sources([], { movie: [3, 2, 1], series: [9] }), env })(req("type=movie"));
    assert.deepEqual(await reprise.json(), { ids: [3, 2, 1] });
  } finally { mock.timers.reset(); }
});
