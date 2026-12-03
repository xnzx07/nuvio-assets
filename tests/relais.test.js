import { test } from "node:test";
import assert from "node:assert/strict";
import { fichiers } from "../relais/construire.mjs";

test("relais : catalogues et fiches renvoyés sans lancer le relais, rien pendant une panne", () => {
  const f = fichiers({ actif: true });
  assert.match(f._redirects, /^\/:cfg\/catalog\/\* https:\/\/\S+\/:cfg\/catalog\/:splat 307$/m);
  assert.deepEqual(JSON.parse(f["_routes.json"]).exclude, ["/catalog/*", "/*/catalog/*", "/meta/*", "/*/meta/*"]);
  assert.deepEqual(fichiers({ actif: true, coupe: true }), {});
});
