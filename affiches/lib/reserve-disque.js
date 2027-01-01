/**
 * Les affiches dessinées, gardées sur le disque du serveur. Les fichiers en ligne sont limités à 19 000
 * (lib/statiques.js, FICHIERS_MAX) : le 21 décembre 2026, ils étaient remplacés en moins de 2 heures, et 120 000 dessins
 * avaient servi à 55 000 affiches. Relire prend quelques millisecondes, dessiner 0,7 à 2 s.
 * Un dossier par titre (<empreinte du code>/<type>/<id>/) : un titre qui change (VF arrivée, N° de tendances) s'oublie
 * d'un coup, tous styles compris. Un autre code de dessin : une autre empreinte, l'ancien dossier est supprimé.
 * Chaque fichier : deux dates (fraîche jusqu'à, montrable jusqu'à), puis le JPEG.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile, rename, rm, readdir, stat, utimes } from "node:fs/promises";
import { join } from "node:path";
import { cheminValable } from "./statiques.js";

const JOUR_MS = 86400000, TETE = 16, JOURS_MAX_MS = 3 * JOUR_MS, STABLE_S = 6 * 86400, TROP_COURT_S = 600, REVOIR_MS = 2 * 3600000;
const CODE = ["./dessin.js", "./habillage.js", "./polices.js", "./contenu.js", "./styles.js", "./lien-affiches.js", "./statut.js", "./fanart.js", "./texte.js", "../package.json"];
export const EMPREINTE_CODE = (() => {
  const h = createHash("sha1");
  for (const f of CODE) h.update(readFileSync(new URL(f, import.meta.url), "utf8").replace(/\r\n/g, "\n"));
  return h.digest("hex").slice(0, 16);
})();

/**
 * Un nouveau code qui dessine pareil presque toutes les affiches garde le dossier de l'ancien, au lieu de tout redessiner ;
 * les quelques affiches qui changent se refont la nuit, ou en fond après 3 jours. { nouvelle empreinte : ancienne }.
 * 1er janvier 2027 : les vraies affiches, pour les seuls titres sans affiche sans texte.
 */
export const MEMES_DESSINS = { "3280fbe74e36f8bb": "70a340ea01767591" };
export const DOSSIER_CODE = MEMES_DESSINS[EMPREINTE_CODE] || EMPREINTE_CODE;

/** Un dessin sans rien qui suive le jour : ni date, ni statut, ni N° de tendances, ni VF attendue (une semaine de garde). */
export const estCalme = ({ jpg, retard, revoir, duree }) => !!jpg && !retard && !revoir && duree >= STABLE_S;

/** dossier null : pas de réserve, tout se dessine comme avant. Aucune de ces fonctions ne rejette. */
export function creerReserveDisque({ dossier, horloge = Date.now, octetsMax = 20e9, longs = ["/signature/"] }) {
  const racine = dossier && join(dossier, DOSSIER_CODE);
  const duTitre = (type, id) => join(racine, type, id.replace(":", "_"));
  const fichier = (chemin) => {
    const a = cheminValable(chemin);
    return a && { dir: duTitre(a.type, a.id), nom: createHash("sha1").update(chemin).digest("hex") + ".jpg" };
  };
  let n = 0;
  return {
    actif: !!racine,
    /** { jpg, fraiche, calme (rien dessus ne suit le jour : voir estCalme) } ou null. */
    async lire(chemin) {
      const f = racine && fichier(chemin);
      if (!f) return null;
      try {
        const b = await readFile(join(f.dir, f.nom)), now = horloge();
        if (b.length <= TETE || b.readDoubleLE(8) <= now) return null;
        // Un dessin calme se montre bien plus longtemps qu'il n'est frais (voir garder) ; les autres, 3 jours de plus au mieux.
        return { jpg: b.subarray(TETE), fraiche: b.readDoubleLE(0) > now, calme: b.readDoubleLE(8) - b.readDoubleLE(0) > 3.5 * JOUR_MS };
      } catch { return null; }
    },
    /**
     * Range un dessin (r : dessinerStatique). duree : sa garde en secondes. « revoir » (récent, sans VF pour l'instant) :
     * montrable jusqu'à `bascule` secondes (la photo des tendances), mais redessiné en fond après 2 heures. Un dessin
     * sans rien qui suive le jour (une semaine de garde) : redessiné en fond après 3 jours, montré tel quel entre-temps
     * jusqu'à 30 jours aux styles préparés d'avance (longs), 7 pour les autres.
     */
    async garder(chemin, { jpg, retard, revoir, duree }, bascule = 0) {
      const f = racine && fichier(chemin);
      if (!f || !jpg) return;
      const cible = join(f.dir, f.nom), now = horloge();
      try {
        if (retard || !(duree >= TROP_COURT_S)) { await rm(cible, { force: true }); return; }
        const stable = estCalme({ jpg, retard, revoir, duree });
        const max = now + (revoir ? Math.max(duree, bascule) * 1000 : stable ? (longs.some((d) => chemin.startsWith(d)) ? 30 : 7) * JOUR_MS : duree * 1000);
        const tete = Buffer.alloc(TETE);
        tete.writeDoubleLE(Math.min(max, now + (revoir ? REVOIR_MS : JOURS_MAX_MS)), 0);
        tete.writeDoubleLE(max, 8);
        const tmp = `${cible}.${++n}.tmp`;
        await mkdir(f.dir, { recursive: true });
        await writeFile(tmp, Buffer.concat([tete, jpg]));
        await utimes(tmp, new Date(max), new Date(max));   // lu par nettoyer, sans ouvrir le fichier
        await rename(tmp, cible);
      } catch (e) { console.warn(`réserve sur le disque : ${e.message}`); }
    },
    /** Oublie toutes les affiches d'un titre. */
    async oublier(type, id) {
      if (racine) await rm(duTitre(type, id), { recursive: true, force: true }).catch(() => {});
    },
    /** Supprime les affiches périmées, les anciens codes, et ce qui dépasse octetsMax (les plus près de leur fin). */
    async nettoyer() {
      if (!racine) return null;
      const vivants = [];
      let total = 0;
      try {
        for (const d of await readdir(dossier).catch(() => [])) if (d !== DOSSIER_CODE) await rm(join(dossier, d), { recursive: true, force: true });
        for (const type of await readdir(racine).catch(() => [])) {
          for (const id of await readdir(join(racine, type))) {
            const dir = join(racine, type, id);
            for (const nom of await readdir(dir).catch(() => [])) {
              const p = join(dir, nom), s = await stat(p).catch(() => null);
              if (!s) continue;
              if (s.mtimeMs <= horloge()) { await rm(p, { force: true }); continue; }
              vivants.push([s.mtimeMs, s.size, p]);
              total += s.size;
            }
          }
        }
        vivants.sort((a, b) => a[0] - b[0]);
        let i = 0;
        for (; i < vivants.length && total > octetsMax; i++) { await rm(vivants[i][2], { force: true }); total -= vivants[i][1]; }
        return { affiches: vivants.length - i, mo: Math.round(total / 1e6) };
      } catch (e) { console.warn(`réserve sur le disque : ${e.message}`); return null; }
    },
  };
}
