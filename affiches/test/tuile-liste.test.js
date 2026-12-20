import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { dessinerTuileListe, lignesDuTitre, makeTuileListe } from "../lib/tuile-liste.js";

// Images TMDB factices : un fond gris, des affiches de couleur, comptées.
function faux() {
  const vus = [];
  const fetchImpl = async (url) => {
    vus.push(String(url));
    if (String(url).includes("/casse.jpg")) return new Response(null, { status: 404 });
    const fond = String(url).includes("/w1280/");
    const img = await sharp({ create: { width: fond ? 1280 : 500, height: fond ? 720 : 750, channels: 3, background: fond ? "#556677" : "#cc3322" } }).jpeg().toBuffer();
    return new Response(img);
  };
  return { vus, fetchImpl };
}
const url = (q) => new URL(`http://x/tuile-liste.jpg?${new URLSearchParams(q)}`);
const AFF = ["/aaaaa.jpg", "/bbbbb.jpg", "/ccccc.jpg", "/ddddd.jpg", "/eeeee.jpg"];

test("titre_court_une_ligne_titre_long_coupe_et_reduit", () => {
  assert.deepEqual(lignesDuTitre("Psycho"), { lignes: ["PSYCHO"], px: 116 });
  const long = lignesDuTitre("Thrillers psychologiques à voir absolument");
  assert.ok(long.lignes.length >= 2 && long.lignes.length <= 3);
  assert.ok(long.px < 116);
});

test("tuile_en_1280x720_fond_a_gauche_affiches_a_droite", async () => {
  const { fetchImpl } = faux();
  const jpg = await dessinerTuileListe({ titre: "Psycho", fond: "/fond1.jpg", affiches: AFF }, fetchImpl);
  const { data, info } = await sharp(jpg).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 1280); assert.equal(info.height, 720);
  const px = (x, y) => [...data.subarray((y * 1280 + x) * 3, (y * 1280 + x) * 3 + 3)];
  // Au milieu de l'éventail : une affiche (rouge) ; tout à gauche, en bas : le fond très assombri.
  const [r, g] = px(Math.round(0.722 * 1280), 360);
  assert.ok(r > 150 && g < 90, `affiche attendue, vu ${r},${g}`);
  assert.ok(px(10, 700).every((v) => v < 40));
});

test("affiche_illisible_sautee", async () => {
  const { fetchImpl } = faux();
  const jpg = await dessinerTuileListe({ titre: "Psycho", fond: "/fond1.jpg", affiches: ["/casse.jpg", ...AFF.slice(0, 2)] }, fetchImpl);
  assert.equal((await sharp(jpg).metadata()).width, 1280);
});

test("route_refuse_ce_qui_n_est_pas_un_chemin_tmdb", async () => {
  const { fetchImpl, vus } = faux();
  const route = makeTuileListe({ fetchImpl });
  for (const q of [{ t: "", f: "/fond1.jpg", p: AFF[0] }, { t: "A", f: "https://x/y.jpg", p: AFF[0] }, { t: "A", f: "/fond1.jpg", p: "../x.jpg" },
    { t: "A", f: "/fond1.jpg", p: "" }, { t: "A", f: "/fond1.jpg", p: [...AFF, "/fffff.jpg"].join(",") }]) {
    assert.equal((await route(url(q))).status, 404, JSON.stringify(q));
  }
  assert.equal(vus.length, 0);
});

test("route_dessine_une_fois_puis_garde_un_jour", async () => {
  const { fetchImpl, vus } = faux();
  let maintenant = 0;
  const route = makeTuileListe({ fetchImpl, horloge: () => maintenant });
  const q = { t: "Psycho", f: "/fond1.jpg", p: AFF.join(",") };
  const r = await route(url(q));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Content-Type"), "image/jpeg");
  const n = vus.length;
  await route(url(q));
  assert.equal(vus.length, n);
  maintenant = 25 * 3600 * 1000;
  await route(url(q));
  assert.equal(vus.length, 2 * n);
});

test("fond_illisible_502_pas_garde", async () => {
  const { fetchImpl } = faux();
  const route = makeTuileListe({ fetchImpl });
  assert.equal((await route(url({ t: "A", f: "/casse.jpg", p: AFF[0] }))).status, 502);
});
