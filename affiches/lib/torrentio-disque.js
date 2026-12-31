/**
 * Les lectures de Torrentio du serveur des affiches, gardées sur son disque. À chaque redémarrage il oubliait tout et relisait
 * ~370 titres en 90 secondes : Torrentio le refusait (429, le 27 décembre 2026, dès qu'il a cessé de passer par Vercel).
 * Un titre récent (noterRecent, dit par ses dates à chaque dessin, ou un numéro IMDb haut) : 12 heures ; 3 sans VFF sûre, qui
 * peut arriver bientôt. Un vieux titre ne change presque jamais : 14 jours avec une VFF sûre, 5 sinon, 40 heures pour un film
 * sans VF (la tournée « SANS VF » le confirme à 2 jours d'écart) ou sans aucune source. Le 31 décembre 2026, tous étaient relus
 * chaque nuit : 5 000 demandes entre 0 h et 5 h, dont 3 600 vieux titres, puis Torrentio refusait tout jusqu'au soir, et
 * aucune nouveauté n'était lue de la journée. Au plus 40 000 titres, les plus anciens partent.
 * Passé ce délai, une lecture reste 60 jours en secours (ancienne) : quand Torrentio refuse, elle vaut mieux que rien (I Play
 * Rocky, le 28 décembre 2026 : sa VFQ, vue depuis le 15, disparaissait à chaque refus).
 */
import { readFileSync, writeFileSync, renameSync } from "node:fs";

const HEURE = 3600 * 1000, GARDE = 12 * HEURE, GARDE_SANS_VFF = 3 * HEURE, GARDE_SECOURS = 60 * 24 * HEURE, MAX = 40000;
const GARDE_VIEUX = 5 * 24 * HEURE, GARDE_VIEUX_VFF = 14 * 24 * HEURE, GARDE_VIEUX_SANS = 40 * HEURE;
/** « Récent » se redit à chaque dessin : oublié après 45 jours, le titre a vieilli. Numéro IMDb haut : récent d'office. */
const RECENT_MS = 45 * 24 * HEURE, TT_RECENT = 30000000;

export function creerTorrentioDisque({ chemin, horloge = Date.now }) {
  let entrees = new Map(), change = false;
  const recents = new Map();   // video → dernière fois dite récente (« r » dans le fichier)
  try { entrees = new Map(Object.entries(JSON.parse(readFileSync(chemin, "utf8")))); } catch { /* pas encore là, ou abîmé : on repart de zéro */ }
  for (const [video, e] of entrees) if (e && e.r) recents.set(video, e.r);
  const estRecent = (video) => Number((/tt(\d+)/.exec(video) || [])[1]) >= TT_RECENT || horloge() - (recents.get(video) ?? -Infinity) < RECENT_MS;
  const garde = (video, q) => {
    if (estRecent(video)) return q && q.vff ? GARDE : GARDE_SANS_VFF;
    if (q && q.vff) return GARDE_VIEUX_VFF;
    return !q || !q.sources || (!q.vf && video.startsWith("movie/")) ? GARDE_VIEUX_SANS : GARDE_VIEUX;
  };
  const encoreBonne = (video, e) => !!e && horloge() - e.lu < garde(video, e.q);
  return {
    lire(video) { const e = entrees.get(video); return encoreBonne(video, e) ? e.q : null; },
    estRecent,
    /** Ses dates disent ce titre récent. Vrai si sa lecture gardée ne vaut plus rien pour autant (à relire). */
    noterRecent(video) {
      const e = entrees.get(video), bonne = encoreBonne(video, e), t = horloge();
      recents.set(video, t);
      if (e) { e.r = t; change = true; }
      return bonne && !encoreBonne(video, e);
    },
    /** La dernière lecture, même périmée : seulement quand Torrentio ne répond pas. */
    ancienne(video) { const e = entrees.get(video); return e && horloge() - e.lu < GARDE_SECOURS ? e.q : null; },
    ecrire(video, q) {
      entrees.delete(video);
      const r = recents.get(video);
      entrees.set(video, { q, lu: horloge(), ...(r ? { r } : {}) });
      while (entrees.size > MAX) { const v = entrees.keys().next().value; entrees.delete(v); recents.delete(v); }
      change = true;
    },
    /** Écrit le fichier si quelque chose a changé ; un échec n'arrête rien (les lectures restent en mémoire). */
    sauver() {
      if (!change) return;
      try {
        const t = horloge();
        for (const [k, e] of entrees) if (!(t - e.lu < GARDE_SECOURS)) { entrees.delete(k); recents.delete(k); }
        writeFileSync(chemin + ".tmp", JSON.stringify(Object.fromEntries(entrees)));
        renameSync(chemin + ".tmp", chemin);
        change = false;
      } catch (e) { console.warn(`Torrentio sur le disque : ${e.message}`); }
    },
  };
}
