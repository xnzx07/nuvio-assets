import { test } from "node:test";
import assert from "node:assert/strict";
import { fichiers } from "../relais/construire.mjs";

test("relais : catalogues et fiches renvoyés sans lancer le relais, images seules pendant une panne", () => {
  const f = fichiers({ actif: true });
  assert.match(f._redirects, /^\/:cfg\/catalog\/\* https:\/\/\S+\/:cfg\/catalog\/:splat 307$/m);
  assert.deepEqual(JSON.parse(f["_routes.json"]).exclude, ["/img/*", "/catalog/*", "/*/catalog/*", "/meta/*", "/*/meta/*"]);
  const coupe = fichiers({ actif: true, coupe: true });
  assert.doesNotMatch(coupe._redirects, / 307/);
  assert.match(coupe._redirects, /^\/img\/main\/\* /);
});

test("relais : les GIF des tuiles au serveur, avant la règle des autres images ; droit à GitHub pendant une panne", () => {
  const lignes = fichiers({ actif: true })._redirects.split("\n");
  for (const b of ["main", "tuiles-vivantes", "tuiles-optionnelles"]) {
    const gif = lignes.findIndex((l) => l.startsWith(`/img/${b}/*.gif https://`) && l.endsWith(`/img/${b}/:splat.gif 302`));
    assert.ok(gif >= 0 && gif < lignes.findIndex((l) => l.startsWith(`/img/${b}/* `)), b);
  }
  assert.doesNotMatch(fichiers({ actif: true, coupe: true })._redirects, /\.gif/);
});

test("images : toutes réécrites sur l'adresse courte, seulement les GIF des tuiles sur l'ancienne (iPhone)", async () => {
  const { images } = await import("../worker/hote.js");
  const data = [{ a: "https://raw.githubusercontent.com/xnzx07/nuvio-assets/tuiles-vivantes/x.gif" }];
  assert.equal(images(data, new URL("https://cataloguefr.pages.dev/collections.json"))[0].a, "https://cataloguefr.pages.dev/img/tuiles-vivantes/x.gif");
  const gh = "https://raw.githubusercontent.com/xnzx07/nuvio-assets/", img = "https://cataloguefr.pages.dev/img/";
  const tuile = (gif) => [{ focusGifUrl: gif, coverImageUrl: `${gh}main/b.jpg`, heroVideoUrl: `${gh}tuiles-vivantes/x.mp4`, titleLogoUrl: `${gh}main/l.png` }];
  const ancienne = new URL("https://nuvio-assets.xnzxflix.workers.dev/collections.json");
  for (const g of ["tuiles-vivantes/x.gif", "main/collections/genres/y.gif?v=1", "tuiles-optionnelles/z.gif"]) assert.deepEqual(images(tuile(gh + g), ancienne), tuile(img + g));
  // Une copie auto-hébergée ne dépend pas de notre adresse.
  assert.deepEqual(images(tuile(`${gh}main/y.gif`), new URL("https://copie.example/collections.json")), tuile(`${gh}main/y.gif`));
});

test("adresse courte : aucune page ni collection ne montre le compte des images", async () => {
  const { imagesTexte } = await import("../worker/hote.js");
  const url = new URL("https://cataloguefr.pages.dev/configure");
  const base = "https://raw.githubusercontent.com/xnzx07/nuvio-assets/";
  for (const b of ["main", "tuiles-vivantes", "tuiles-optionnelles"]) {
    assert.equal(imagesTexte(`"${base}${b}/a.png" "${base}${b}"`, url), `"${url.origin}/img/${b}/a.png" "${url.origin}/img/${b}"`);
    assert.ok(fichiers({ actif: true })._redirects.includes(`/img/${b}/* ${base}${b}/:splat 302`));
  }
});
