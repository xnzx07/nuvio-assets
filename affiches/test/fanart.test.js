import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { affichesFanart, resetFanart } from "../lib/fanart.js";
import { makeHandler } from "../api/affiche.js";

const env = { FANART_API_KEY: "f", TMDB_API_KEY: "x" };
const A = (n) => `https://assets.fanart.tv/fanart/movies/1/movieposter/${n}.jpg`;

test("fanart_sans_texte_seulement_les_plus_aimees_d_abord", async () => {
  resetFanart();
  let appels = 0;
  const f = async () => { appels++; return Response.json({ movieposter: [{ lang: "en", url: A("en"), likes: "9" }, { lang: "00", url: A("b"), likes: "1" }, { lang: "00", url: A("a"), likes: "4" }, { lang: "00", url: "https://ailleurs.test/x.jpg", likes: "8" }] }); };
  assert.deepEqual(await affichesFanart(env, { type: "movie", tmdbId: 1 }, f), [A("a"), A("b")]);
  await affichesFanart(env, { type: "movie", tmdbId: 1 }, f);
  assert.equal(appels, 1);
  assert.deepEqual(await affichesFanart({}, { type: "movie", tmdbId: 2 }, f), [], "sans clé");
  assert.deepEqual(await affichesFanart(env, { type: "series", tmdbId: 2, tvdbId: null }, f), [], "série sans TheTVDB");
  assert.equal(appels, 1);
  assert.deepEqual(await affichesFanart(env, { type: "movie", tmdbId: 3 }, async () => { throw new Error("panne"); }), []);
});

test("affiche_portrait_de_fanart_avant_le_fond_recadre", async () => {
  resetFanart();
  const image = await sharp({ create: { width: 1000, height: 1426, channels: 3, background: "#456" } }).jpeg().toBuffer();
  const lus = [];
  const fetchImpl = async (u) => {
    const s = String(u); lus.push(s);
    if (/image\.tmdb\.org|assets\.fanart\.tv/.test(s)) return new Response(image, { headers: { "Content-Type": "image/jpeg" } });
    if (s.includes("webservice.fanart.tv")) return Response.json({ movieposter: [{ lang: "00", url: A("a"), likes: "1" }] });
    if (/themoviedb\.org\/3\/movie\/991\?/.test(s)) return Response.json({ id: 991, title: "Essai", original_language: "fr", release_date: "1998-01-01", poster_path: "/titre.jpg", backdrop_path: "/fond.jpg", genres: [], external_ids: {}, images: { posters: [], backdrops: [{ file_path: "/fond.jpg", iso_639_1: null }], logos: [] } });
    return new Response("{}", { status: 404 });
  };
  const r = await makeHandler({ env, fetchImpl })(new Request("http://x/api/affiche?type=movie&shape=poster&id=tmdb:991"));
  assert.equal(r.status, 200);
  assert.equal(lus.filter((u) => u === A("a")).length, 2, "une fois pour vérifier, une pour dessiner");
  assert.ok(!lus.some((u) => u.includes("fond.jpg")), "pas le fond en paysage");
});
