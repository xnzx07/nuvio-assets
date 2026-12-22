import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { creerServeur } from "../serveur.js";

// Sans taille annoncée, une image coupée en route peut passer pour entière : une affiche à moitié, pour de bon (iPhone en 4G).
test("chaque_reponse_annonce_sa_taille", async () => {
  const s = creerServeur({ env: { TMDB_API_KEY: "x", PORT: "8797" }, fetchImpl: async () => new Response("{}", { status: 404 }) });
  s.serveur.listen(0, "127.0.0.1");
  await once(s.serveur, "listening");
  try {
    const r = await fetch(`http://127.0.0.1:${s.serveur.address().port}/etat`);
    const corps = Buffer.from(await r.arrayBuffer());
    assert.equal(Number(r.headers.get("content-length")), corps.length);
    assert.equal(r.headers.get("transfer-encoding"), null);
  } finally { s.serveur.closeAllConnections(); s.serveur.close(); }
});
