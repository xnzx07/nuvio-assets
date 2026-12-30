/**
 * Catalogues et fiches : renvoyés au serveur Oracle sans lancer le relais, donc hors des 100 000 requêtes par jour
 * (comme sur l'ancienne adresse, worker/construire/redirections.mjs). À lancer avant « wrangler pages deploy ».
 * Serveur en panne (ADDON_ORACLE=coupe, voir surveillance.yml) : seules les images restent redirigées.
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { ACTIF, SERVEUR_ADDON, regles, ENTETES_REDIRECTIONS } from "../worker/construire/redirections.mjs";

// Les images du dépôt (worker/hote.js, images) : toujours redirigées. Compte GitHub changé : seules ces lignes changent.
const BRANCHES = ["main", "tuiles-vivantes", "tuiles-optionnelles"];
const IMAGES = BRANCHES.map((b) => `/img/${b}/* https://raw.githubusercontent.com/xnzx07/nuvio-assets/${b}/:splat 302
`).join("");
// Les GIF des tuiles passent par le serveur, qui envoie à l'iPhone une version légère (affiches/lib/tuiles-iphone.js) :
// avant les règles d'au-dessus, la première qui convient gagne. Serveur en panne : le GIF de la télé pour tous.
const GIFS = BRANCHES.map((b) => `/img/${b}/*.gif ${SERVEUR_ADDON}/img/${b}/:splat.gif 302\n`).join("");

export function fichiers({ coupe = false, actif = ACTIF } = {}) {
  const oracle = actif && !coupe;
  const exclude = ["/img/*", ...(oracle ? ["catalog", "meta"].flatMap((q) => [`/${q}/*`, `/*/${q}/*`]) : [])];
  return {
    "_redirects": (oracle ? GIFS : "") + IMAGES + (oracle ? regles() : ""),
    "_headers": ENTETES_REDIRECTIONS,
    "_routes.json": JSON.stringify({ version: 1, include: ["/*"], exclude }),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const sortie = new URL("public/", import.meta.url);
  await mkdir(sortie, { recursive: true });
  const f = fichiers({ coupe: process.env.ADDON_ORACLE === "coupe" });
  for (const nom of ["_redirects", "_headers", "_routes.json"]) {
    if (f[nom]) await writeFile(new URL(nom, sortie), f[nom]);
    else await rm(new URL(nom, sortie), { force: true });
  }
  console.log(f._redirects.includes(" 307") ? "relais : catalogues et fiches au serveur Oracle" : "relais : tout passe par le Worker");
}
