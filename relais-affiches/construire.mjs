/**
 * Les règles d'« affichesfr » (public/_redirects) : chaque style va droit au serveur Oracle, sans passer par le Worker
 * « affiches » (un aller-retour de moins par affiche) ; le reste va au Worker. Serveur en panne (« coupe », voir
 * surveillance.yml) : tout au Worker, qui sert alors les affiches lui-même.
 *   node relais-affiches/construire.mjs [coupe]
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { reglesRedirection } from "../affiches/lib/statiques.js";
import { ACTIF, SERVEUR_ADDON } from "../worker/construire/redirections.mjs";

const SECOURS = "/* https://affiches.xnzxflix.workers.dev/:splat 302\n";
export const regles = ({ coupe = false, actif = ACTIF } = {}) => (actif && !coupe ? reglesRedirection(SERVEUR_ADDON) : "") + SECOURS;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const coupe = process.argv[2] === "coupe";
  await writeFile(new URL("public/_redirects", import.meta.url), regles({ coupe }));
  console.log(coupe ? "affichesfr : tout passe par le Worker" : "affichesfr : les affiches au serveur Oracle");
}
