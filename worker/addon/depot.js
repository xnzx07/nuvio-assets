/** Lire un fichier de données du dépôt, gardé en mémoire. */
import { ASSETS } from "./constantes.js";
import { VOD_MS, VOD_ECHEC_MS, VOD_DELAI_MS } from "./vod.js";


/**
 * Un fichier de données du dépôt (data/…, refait la nuit par GitHub), rangé par identifiant TMDB : champ(fichier) ou
 * null tant qu'il n'est pas lu. Une seule lecture à la fois, gardée une heure (VOD_MS) ; échec : l'ancienne table sert,
 * nouvel essai dans 5 minutes. lire() rend la table ; oublier() l'efface (tests).
 */
export function donneesDuDepot(chemin, champ) {
  let etat = null;   // { table, until, promesse }
  const lire = () => {
    const now = Date.now();
    if (!etat || (!etat.promesse && now >= etat.until)) {
      const e = { table: etat ? etat.table : null, until: Infinity, promesse: null };
      e.promesse = fetch(`${ASSETS}/${chemin}`, { signal: AbortSignal.timeout(VOD_DELAI_MS), cf: { cacheTtl: 3600, cacheEverything: true } })
        .then((r) => (r.ok ? r.json() : null)).catch(() => null)
        .then((d) => {
          const t = d && d[champ] && typeof d[champ] === "object" ? d[champ] : null;
          if (t) e.table = t;
          e.until = Date.now() + (t ? VOD_MS : VOD_ECHEC_MS);
          e.promesse = null;
          return e.table;
        });
      etat = e;
    }
    return etat.promesse || Promise.resolve(etat.table);
  };
  return { lire, oublier: () => { etat = null; } };
}
