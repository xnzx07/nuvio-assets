import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { creerConnus } from "../lib/connus.js";
import { creerServeur } from "../serveur.js";

const dossierEssai = (t) => {
  const d = mkdtempSync(join(tmpdir(), "connus-"));
  t.after(() => rmSync(d, { recursive: true, force: true, maxRetries: 5 }));
  return d;
};
const listes = [["movie", 2, {}], ["series", 1, {}], ["movie", 1, { with_original_language: "fr" }]];

function faux(appels) {
  return async (u) => {
    const url = new URL(String(u));
    appels.push(url.pathname);
    if (url.pathname.endsWith("/discover/movie")) {
      if (url.searchParams.get("with_original_language") === "fr") return Response.json({ results: [{ id: 1, vote_count: 900 }, { id: 3, vote_count: 50 }] });
      return Response.json({ results: url.searchParams.get("page") === "1" ? [{ id: 1, vote_count: 900 }] : [{ id: 2, vote_count: 100 }] });
    }
    if (url.pathname.endsWith("/discover/tv")) return Response.json({ results: [{ id: 1, vote_count: 500 }] });
    if (url.pathname === "/3/movie/1/external_ids") return Response.json({ imdb_id: "tt1" });
    if (url.pathname === "/3/movie/2/external_ids") return new Response("", { status: 500 });
    return Response.json({ imdb_id: null });
  };
}

test("connus_les_plus_votes_d_abord_sans_doublon_et_gardes_un_mois", async (t) => {
  const chemin = join(dossierEssai(t), "c.json"), h = { now: 1e12 }, appels = [];
  const creer = () => creerConnus({ env: {}, chemin, fetchImpl: faux(appels), horloge: () => h.now, listes, pause: 0 });
  const c = creer();
  assert.deepEqual(await c.liste(), ["movie:1", "series:1", "movie:2", "movie:3"]);
  assert.equal(await c.identifiant("movie:1"), "tt1");
  assert.equal(await c.identifiant("series:1"), "tmdb:1", "pas de numéro IMDb");
  assert.equal(await c.identifiant("movie:2"), null, "TMDB en panne : redemandé plus tard");
  c.sauver();
  // redémarrage : rien n'est redemandé
  appels.length = 0;
  const d = creer();
  assert.equal((await d.liste()).length, 4);
  assert.equal(await d.identifiant("movie:1"), "tt1");
  assert.equal(await d.identifiant("series:1"), "tmdb:1");
  assert.deepEqual(appels, []);
  h.now += 31 * 86400000;
  await d.liste();
  assert.ok(appels.length > 0, "relue après un mois");
});

test("connus_tmdb_en_panne_garde_la_liste_d_avant", async (t) => {
  const chemin = join(dossierEssai(t), "c.json"), h = { now: 1e12 };
  await creerConnus({ env: {}, chemin, fetchImpl: faux([]), horloge: () => h.now, listes, pause: 0 }).liste();
  h.now += 31 * 86400000;
  const c = creerConnus({ env: {}, chemin, fetchImpl: async () => new Response("", { status: 500 }), horloge: () => h.now, listes, pause: 0 });
  assert.equal((await c.liste()).length, 4);
});

test("serveur_prepare_les_titres_connus_une_seule_fois", async (t) => {
  const sharp = (await import("sharp")).default;
  const image = await sharp({ create: { width: 800, height: 1200, channels: 3, background: "#456" } }).jpeg().toBuffer();
  const d = dossierEssai(t);
  const fetchImpl = async (u) => {
    const s = String(u);
    if (s.includes("image.tmdb.org")) return new Response(image, { headers: { "Content-Type": "image/jpeg" } });
    if (s.includes("/discover/movie") && /page=1$/.test(s)) return Response.json({ results: [{ id: 77, vote_count: 9 }] });
    if (s.includes("/discover/")) return Response.json({ results: [] });
    if (s.includes("/external_ids")) return Response.json({ imdb_id: "tt77" });
    if (/themoviedb\.org\/3\/movie\/tt77\?/.test(s)) return Response.json({ id: 77, title: "Essai", original_language: "en", release_date: "1990-01-01", poster_path: "/p.jpg", backdrop_path: "/b.jpg", genres: [],
      external_ids: { imdb_id: "tt77" }, images: { posters: [{ file_path: "/p.jpg", iso_639_1: null, width: 800, height: 1200, vote_average: 5 }], backdrops: [{ file_path: "/b.jpg", iso_639_1: null, width: 1600, height: 900, vote_average: 5 }], logos: [] } });
    return new Response("{}", { status: 404 });
  };
  const s = creerServeur({ env: { TMDB_API_KEY: "x", PORT: "8795", DESSINS_DISQUE: join(d, "dessins"), CONNUS_DISQUE: join(d, "c.json"), NOTES_DISQUE: join(d, "n.json"), VUES_DISQUE: join(d, "v.json"), GUIDE_DISQUE: join(d, "g.json") }, fetchImpl });
  s.enLigne.connu = new Map();
  assert.equal(await s.preparerConnus({ pause: 0 }), 2, "paysage et portrait");
  // ici les tendances ne répondent pas : le dessin, « en retard », n'est pas gardé ; rangé à la main, il est laissé
  for (const f of ["landscape", "poster"]) await s.surDisque.garder(`/signature/movie/${f}/tt77.jpg`, { jpg: image, duree: 7 * 86400 });
  assert.equal(await s.preparerConnus({ pause: 0 }), 0, "déjà dans la réserve");
});
