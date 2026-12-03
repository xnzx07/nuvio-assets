/**
 * Catalogues et fiches : renvoyés au serveur Oracle sans lancer le relais, donc hors des 100 000 requêtes par jour
 * (comme sur l'ancienne adresse, worker/construire/redirections.mjs). À lancer avant « wrangler pages deploy ».
 * Serveur en panne (ADDON_ORACLE=coupe, voir surveillance.yml) : rien d'écrit, tout repasse par le relais.
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { ACTIF, regles, ENTETES_REDIRECTIONS } from "../worker/construire/redirections.mjs";

export function fichiers({ coupe = false, actif = ACTIF } = {}) {
  if (!actif || coupe) return {};
  const exclude = ["catalog", "meta"].flatMap((q) => [`/${q}/*`, `/*/${q}/*`]);
  return {
    "_redirects": regles(),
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
  console.log(f._redirects ? "relais : catalogues et fiches au serveur Oracle" : "relais : tout passe par le Worker");
}
