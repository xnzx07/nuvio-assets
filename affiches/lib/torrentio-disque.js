/**
 * Les lectures de Torrentio du serveur des affiches, gardées sur son disque. À chaque redémarrage il oubliait tout et relisait
 * ~370 titres en 90 secondes : Torrentio le refusait (429, le 27 décembre 2026, dès qu'il a cessé de passer par Vercel).
 * 12 heures ; 3 pour un titre sans VFF sûre, qui peut l'avoir bientôt. Au plus 40 000 titres, les plus anciens partent.
 * Passé ce délai, une lecture reste 60 jours en secours (ancienne) : quand Torrentio refuse, elle vaut mieux que rien (I Play
 * Rocky, le 28 décembre 2026 : sa VFQ, vue depuis le 15, disparaissait à chaque refus).
 */
import { readFileSync, writeFileSync, renameSync } from "node:fs";

const HEURE = 3600 * 1000, GARDE = 12 * HEURE, GARDE_SANS_VFF = 3 * HEURE, GARDE_SECOURS = 60 * 24 * HEURE, MAX = 40000;
const encoreBonne = (e, t) => !!e && t - e.lu < (e.q && e.q.vff ? GARDE : GARDE_SANS_VFF);

export function creerTorrentioDisque({ chemin, horloge = Date.now }) {
  let entrees = new Map(), change = false;
  try { entrees = new Map(Object.entries(JSON.parse(readFileSync(chemin, "utf8")))); } catch { /* pas encore là, ou abîmé : on repart de zéro */ }
  return {
    lire(video) { const e = entrees.get(video); return encoreBonne(e, horloge()) ? e.q : null; },
    /** La dernière lecture, même périmée : seulement quand Torrentio ne répond pas. */
    ancienne(video) { const e = entrees.get(video); return e && horloge() - e.lu < GARDE_SECOURS ? e.q : null; },
    ecrire(video, q) {
      entrees.delete(video);
      entrees.set(video, { q, lu: horloge() });
      while (entrees.size > MAX) entrees.delete(entrees.keys().next().value);
      change = true;
    },
    /** Écrit le fichier si quelque chose a changé ; un échec n'arrête rien (les lectures restent en mémoire). */
    sauver() {
      if (!change) return;
      try {
        const t = horloge();
        for (const [k, e] of entrees) if (!(t - e.lu < GARDE_SECOURS)) entrees.delete(k);
        writeFileSync(chemin + ".tmp", JSON.stringify(Object.fromEntries(entrees)));
        renameSync(chemin + ".tmp", chemin);
        change = false;
      } catch (e) { console.warn(`Torrentio sur le disque : ${e.message}`); }
    },
  };
}
