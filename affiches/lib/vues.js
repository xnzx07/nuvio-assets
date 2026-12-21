/**
 * Quelles affiches sont demandées, et quel jour : de quoi savoir combien, parmi celles en ligne, sont regardées (la nuit
 * les redessine toutes). Un chemin et une date, rien sur qui demande. Seulement compté : aucun dessin n'en dépend.
 */
import { readFileSync, writeFileSync, renameSync } from "node:fs";

const JOUR = 86400 * 1000, GARDE_JOURS = 30, SEMAINE_JOURS = 7;

export function creerVues({ chemin, horloge = Date.now, max = 200000 }) {
  const jour = (il = 0) => new Date(horloge() - il * JOUR).toISOString().slice(0, 10);
  let depuis = jour(), vues = new Map(), change = false;
  try {
    const lu = JSON.parse(readFileSync(chemin, "utf8"));
    vues = new Map(Object.entries(lu.vues));
    depuis = lu.depuis;
  } catch { /* pas encore là, ou abîmé : on repart de zéro */ }
  return {
    // Le style de Kalyo, toujours noté, même compteur plein : la nuit prépare ces affiches-là (serveur.js).
    noter(c) {
      const j = jour();
      if (vues.get(c) === j || (!vues.has(c) && vues.size >= max && !c.startsWith("/signature/"))) return;
      vues.set(c, j);
      change = true;
    },
    /** Les chemins d'un début donné, demandés ces 30 derniers jours, les plus récents d'abord. */
    chemins(debut) {
      return [...vues].filter(([c]) => c.startsWith(debut)).sort((a, b) => (a[1] < b[1] ? 1 : -1)).map(([c]) => c);
    },
    /** enLigne : Map dont les clés sont les chemins en ligne. */
    bilan(enLigne) {
      const limite = jour(SEMAINE_JOURS - 1);
      let regardees7j = 0;
      for (const c of enLigne.keys()) if (vues.get(c) >= limite) regardees7j++;
      return { depuis, enLigne: enLigne.size, regardees7j };
    },
    sauver() {
      if (!change) return;
      const limite = jour(GARDE_JOURS);
      for (const [c, j] of vues) if (j < limite) vues.delete(c);
      try {
        writeFileSync(chemin + ".tmp", JSON.stringify({ depuis, vues: Object.fromEntries(vues) }));
        renameSync(chemin + ".tmp", chemin);
        change = false;
      } catch (e) { console.warn(`vues sur le disque : ${e.message}`); }
    },
  };
}
