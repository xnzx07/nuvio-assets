import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { regles } from "../relais-affiches/construire.mjs";
import { STYLES } from "../affiches/lib/styles.js";
import { SERVEUR_ADDON } from "../worker/construire/redirections.mjs";

const lire = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SECOURS = "/* https://affiches.xnzxflix.workers.dev/:splat 302";

// affichesfr envoie chaque style droit au serveur (un renvoi de moins que par le Worker) ; le reste au Worker.
test("affichesfr_va_droit_au_serveur", () => {
  const l = regles().trim().split("\n");
  for (const s of [...Object.keys(STYLES), "perso"]) assert.ok(l.includes(`/${s}/* ${SERVEUR_ADDON}/${s}/:splat 302`), s);
  assert.equal(l.at(-1), SECOURS);   // la première règle qui convient gagne : le secours en dernier
});

test("affichesfr_serveur_en_panne_tout_au_worker", () => {
  assert.equal(regles({ coupe: true }).trim(), SECOURS);
  assert.equal(regles({ actif: false }).trim(), SECOURS);
});

// Le fichier publié à la main ou par la surveillance : à refaire (node relais-affiches/construire.mjs) si un style change.
test("affichesfr_le_fichier_du_depot_est_a_jour", () => {
  assert.equal(lire("relais-affiches/public/_redirects"), regles());
});

// Panne du serveur : la surveillance doit aussi retourner affichesfr, sinon plus aucune affiche.
test("affichesfr_suit_la_surveillance", () => {
  const w = lire(".github/workflows/surveillance.yml");
  assert.match(w, /sparse-checkout: \|\n(\s+\w[\w-]*\n)*?\s+relais-affiches\n/);
  const etape = (nom) => w.split("      - name: ").find((e) => e.startsWith(nom)) || "";
  const coupe = etape("Couper (affichesfr)"), retour = etape("Rétablir (affichesfr)");
  assert.match(coupe, /always\(\) && steps\.decision\.outputs\.action == 'couper'/);
  assert.match(coupe, /node construire\.mjs coupe[\s\S]*pages deploy --branch main/);
  assert.match(retour, /action == 'retablir'/);
  assert.match(retour, /node construire\.mjs\n[\s\S]*pages deploy --branch main/);
});

// Un secours qui rate doit se voir : « continue-on-error » a caché des semaines que les sites Pages ne se publiaient
// plus (clé sans le droit). Et un échec n'empêche pas les étapes suivantes.
test("surveillance_un_secours_rate_se_voit", () => {
  const w = lire(".github/workflows/surveillance.yml");
  assert.doesNotMatch(w, /continue-on-error/);
  const etapes = w.split("      - name: ").filter((e) => /action == '(couper|retablir)'/.test(e));
  assert.ok(etapes.length >= 8, String(etapes.length));
  for (const e of etapes) assert.match(e, /if: .*(always\(\)|!cancelled\(\)) && steps\.decision/, e.split("\n")[0]);
});
