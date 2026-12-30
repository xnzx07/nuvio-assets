import { test } from "node:test";
import assert from "node:assert/strict";
import { creerTuiles, estIphone, TUILE } from "../lib/tuiles-iphone.js";
import { creerServeur } from "../serveur.js";

const IPHONE = { "user-agent": "ktor-client", "accept-language": "fr-FR,fr;q=0.9", "accept-encoding": "gzip, deflate, br" };
const TELE = { "user-agent": "okhttp/5.3.2", "accept-encoding": "gzip" };
const ANDROID = { "user-agent": "ktor-client", "accept-encoding": "gzip", "accept-charset": "UTF-8", accept: "*/*" };
const DEPOT = "https://raw.githubusercontent.com/xnzx07/nuvio-assets/";
const ACTION = "tuiles-vivantes/genres/genre-action.gif";
const liste = () => Response.json({ tuiles: { [ACTION]: "1-abc" } });
const vers = async (t, chemin, h, q = "") => (await t.repondre(chemin, q, h)).headers.get("Location");

test("reconnaît l'iPhone, pas la télé, Android ni un navigateur", () => {
  assert.equal(estIphone(IPHONE), true);
  assert.equal(estIphone({ "user-agent": "ktor-client" }), true, "dans le doute, le léger");
  assert.equal(estIphone({ "user-agent": "Nuvio/145 CFNetwork/3860 Darwin/25.6" }), true);
  assert.equal(estIphone(TELE), false);
  assert.equal(estIphone(ANDROID), false);
  assert.equal(estIphone({ "user-agent": "Mozilla/5.0 (Windows NT 10.0)", "accept-language": "fr" }), false);
  assert.equal(estIphone({}), false);
});

test("iPhone : la légère si elle existe ; les autres : le GIF d'avant, au même endroit", async () => {
  const t = creerTuiles({ fetch: async () => liste() });
  assert.equal(await vers(t, ACTION, IPHONE), `${DEPOT}tuiles-iphone/${ACTION}`);
  assert.equal(await vers(t, ACTION, TELE), DEPOT + ACTION);
  assert.equal(await vers(t, "main/studios/studio-1.gif", IPHONE, "?v=1"), `${DEPOT}main/studios/studio-1.gif?v=1`);
  assert.deepEqual(t.compte, { legeres: 1, entieres: 1, sansLegere: 1 });
});

test("la télé n'attend jamais la liste ; l'iPhone la lit une fois, et la garde pendant une panne de GitHub", async () => {
  let lectures = 0, panne = false, maintenant = 1;
  const t = creerTuiles({ fetch: async () => { lectures++; if (panne) throw new Error("panne"); return liste(); }, horloge: () => maintenant });
  await vers(t, ACTION, TELE);
  assert.equal(lectures, 0);
  await Promise.all([1, 2, 3].map(() => vers(t, ACTION, IPHONE)));
  assert.equal(lectures, 1);
  panne = true; maintenant += 3600000;
  assert.equal(await vers(t, ACTION, IPHONE), `${DEPOT}tuiles-iphone/${ACTION}`);
  assert.equal(await vers(t, ACTION, IPHONE), `${DEPOT}tuiles-iphone/${ACTION}`);
  assert.equal(lectures, 2);
});

test("seulement les GIF de nos trois branches", () => {
  assert.ok(TUILE.test(`/img/${ACTION}`));
  for (const p of ["/img/autre/a.gif", "/img/main/../secret.gif", "/img/main/a.jpg", "/img/main//x.gif", "/img/main/http://x.gif"]) assert.ok(!TUILE.test(p), p);
});

test("la route du serveur", async () => {
  const s = creerServeur({ env: {}, fetchImpl: async () => liste() });
  const r = await s.route({ url: "/img/main/studios/studio-1.gif?v=1", headers: TELE });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("Location"), `${DEPOT}main/studios/studio-1.gif?v=1`);
  assert.equal((await s.route({ url: "/img/main/data/x.json", headers: TELE })).status, 404);
});
