import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { videosPreferees, noteImage, fondVideo, resetFondVideo } from "../lib/fondVideo.js";

beforeEach(() => resetFondVideo());

const uni = (w, h, v) => sharp({ create: { width: w, height: h, channels: 3, background: { r: v, g: v, b: v } } }).jpeg().toBuffer();
// une « scène » : de grandes taches claires et sombres, sans rien qui ressemble à des lettres
const scene = (w = 1280, h = 720) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#556"/><circle cx="${w * 0.3}" cy="${h * 0.45}" r="${h * 0.3}" fill="#dcb"/><rect x="${w * 0.6}" y="${h * 0.1}" width="${w * 0.3}" height="${h * 0.8}" fill="#123"/></svg>`)).jpeg().toBuffer();
const texte = () => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#556"/><circle cx="400" cy="300" r="200" fill="#dcb"/><text x="80" y="640" font-family="Arial" font-size="56" fill="#fff">IN THEATERS OCTOBER THIRTY ONE</text></svg>`)).jpeg().toBuffer();

test("bandes-annonces YouTube d'abord, officielles d'abord, jamais un making-of", () => {
  const r = videosPreferees([
    { site: "YouTube", key: "teaser00001", type: "Teaser", official: true },
    { site: "Vimeo", key: "vimeo000001", type: "Trailer", official: true },
    { site: "YouTube", key: "making00001", type: "Behind the Scenes", official: true },
    { site: "YouTube", key: "fanmade0001", type: "Trailer", official: false },
    { site: "YouTube", key: "officiel001", type: "Trailer", official: true },
  ]);
  assert.deepEqual(r, ["officiel001", "fanmade0001"]);
  assert.deepEqual(videosPreferees(undefined), []);
});

test("note d'une image : trop petite, trop sombre, unie ou avec du texte = écartée", async () => {
  assert.equal(await noteImage(await scene(480, 360)), null);
  assert.equal(await noteImage(await uni(1280, 720, 10)), null);
  assert.equal(await noteImage(await uni(1280, 720, 128)), null);
  assert.equal(await noteImage(await texte()), null);
  assert.ok((await noteImage(await scene())) > 0);
});

/** Faux fetch : TMDB rend les vidéos données ; YouTube, les images données par adresse (le reste : 404). */
function faux(videos, imgs, vues = []) {
  return async (url) => {
    const u = String(url); vues.push(u);
    if (u.startsWith("https://api.themoviedb.org/")) return Response.json({ results: videos });
    const corps = imgs[u];
    if (corps === "panne") return new Response("", { status: 503 });
    return corps ? new Response(await corps(), { headers: { "Content-Type": "image/jpeg" } }) : new Response("", { status: 404 });
  };
}
const env = { TMDB_API_KEY: "k" };
const yt = (cle, n) => `https://i.ytimg.com/vi/${cle}/maxres${n}.jpg`;
const BA = [{ site: "YouTube", key: "officiel001", type: "Trailer", official: true }, { site: "YouTube", key: "teaser00001", type: "Teaser", official: true }];

test("la meilleure des trois images de la bande-annonce", async () => {
  const r = await fondVideo(env, "movie", 1, faux(BA, { [yt("officiel001", 1)]: () => uni(1280, 720, 10), [yt("officiel001", 2)]: () => scene(), [yt("officiel001", 3)]: texte }));
  assert.deepEqual(r, { url: yt("officiel001", 2), incertain: false });
});

test("aucune image valable dans la première : la vidéo suivante ; aucune nulle part : null", async () => {
  const r = await fondVideo(env, "movie", 2, faux(BA, { [yt("teaser00001", 3)]: () => scene() }));
  assert.deepEqual(r, { url: yt("teaser00001", 3), incertain: false });
  assert.deepEqual(await fondVideo(env, "movie", 3, faux(BA, {})), { url: null, incertain: false });
  assert.deepEqual(await fondVideo(env, "movie", 4, faux([], {})), { url: null, incertain: false });
});

test("YouTube en panne : incertain (cache court) ; le résultat est gardé par titre", async () => {
  const vues = [];
  const f = faux(BA, { [yt("officiel001", 1)]: "panne", [yt("officiel001", 2)]: () => scene() }, vues);
  assert.deepEqual(await fondVideo(env, "series", 5, f), { url: yt("officiel001", 2), incertain: true });
  const avant = vues.length;
  await fondVideo(env, "series", 5, f);
  assert.equal(vues.length, avant);
  assert.ok(vues[0].includes("/tv/5/videos"));
});
