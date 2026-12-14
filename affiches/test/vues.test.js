import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { creerVues } from "../lib/vues.js";
import { creerServeur } from "../serveur.js";

const JOUR = 86400 * 1000, DEBUT = Date.parse("2026-12-15T12:00:00Z");
const A = "/maison/movie/poster/tt1.jpg", B = "/maison/movie/poster/tt2.jpg", C = "/maison/movie/poster/tt3.jpg";

function dossier(t) {
  const d = mkdtempSync(join(tmpdir(), "vues-"));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return join(d, "vues.json");
}

test("vues_des_7_derniers_jours_parmi_les_affiches_en_ligne", (t) => {
  let maintenant = DEBUT;
  const v = creerVues({ chemin: dossier(t), horloge: () => maintenant });
  v.noter(A);
  maintenant += 7 * JOUR;
  v.noter(B);
  v.noter("/maison/movie/poster/tt99.jpg");   // demandée mais pas en ligne
  assert.deepEqual(v.bilan(new Map([[A, 1], [B, 1], [C, 1]])), { depuis: "2026-12-15", enLigne: 3, regardees7j: 1 });
});

test("vues_relues_apres_un_redemarrage_et_oubliees_apres_30_jours", (t) => {
  let maintenant = DEBUT;
  const chemin = dossier(t), horloge = () => maintenant;
  const v = creerVues({ chemin, horloge });
  v.noter(A);
  v.sauver();
  const w = creerVues({ chemin, horloge });
  assert.equal(w.bilan(new Map([[A, 1]])).regardees7j, 1);
  maintenant += 31 * JOUR;
  w.noter(B);
  w.sauver();
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(chemin, "utf8")).vues), [B]);
  assert.equal(w.bilan(new Map()).depuis, "2026-12-15");
});

test("vues_le_nombre_de_chemins_est_borne", (t) => {
  const v = creerVues({ chemin: dossier(t), max: 2 });
  for (const c of [A, B, C]) v.noter(c);
  assert.equal(v.bilan(new Map([[A, 1], [B, 1], [C, 1]])).regardees7j, 2);
});

// Le serveur note chaque affiche demandée à son adresse, et le dit dans /etat.
test("serveur_compte_les_affiches_demandees", async (t) => {
  const s = creerServeur({ env: { TMDB_API_KEY: "x", PORT: "8797", SERVEUR_URL: "https://srv.test", AFFICHES_PAR_SERVEUR: "on", AFFICHES_STATIQUES: "https://statiques.test", VUES_DISQUE: dossier(t) },
    fetchImpl: async () => new Response("{}", { status: 404 }) });
  s.enAttente.set(A, { jpg: Buffer.from("jpg"), hash: "h", retard: false });
  await s.route({ url: A, headers: {} });
  await s.route({ url: A, headers: {} });
  s.enLigne.connu = new Map([[A, { chemin: A }], [B, { chemin: B }]]);
  const etat = await (await s.route({ url: "/etat", headers: {} })).json();
  assert.equal(etat.vues.enLigne, 2);
  assert.equal(etat.vues.regardees7j, 1);
});
