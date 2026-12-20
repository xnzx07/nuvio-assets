/**
 * Les fiches ouvertes (films et séries par leur identifiant IMDb), avec le dernier jour de chacune, sur OUVERTES_JOURS
 * jours. Rien sur qui les ouvre. Lues la nuit par scripts/build_bandes_annonces.py (ADRESSE_OUVERTES) : un titre ouvert
 * qui n'est dans aucune rangée de l'addon a aussi sa bande-annonce VF cherchée. Gardées sur le disque du serveur : il
 * redémarre à chaque mise à jour.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export const OUVERTES_JOURS = 30;
export const ADRESSE_OUVERTES = "/meta/ouvertes.json";
const FICHE = /^\/(?:[^/]+\/)?meta\/(movie|series)\/(tt\d+)(?::[^/]*)?\.json$/;
const JOUR_MS = 24 * 3600 * 1000;

/** « movie:tt1 » pour l'adresse d'une fiche (épisode compris : sa série), null sinon. */
export function cleDeFiche(chemin) {
  const m = FICHE.exec(chemin);
  return m ? `${m[1]}:${m[2]}` : null;
}

export function creerOuvertes({ fichier, horloge = Date.now, jours = OUVERTES_JOURS, delai = 60 * 1000 }) {
  let titres = {};
  let minuteur = null;
  const jour = (ms = horloge()) => new Date(ms).toISOString().slice(0, 10);
  const oublier = () => {
    const limite = jour(horloge() - jours * JOUR_MS);
    for (const [k, d] of Object.entries(titres)) if (d < limite) delete titres[k];
  };
  const o = {
    async charger() {
      try { titres = JSON.parse(await readFile(fichier, "utf8")).titres || {}; } catch { titres = {}; }
      oublier();
    },
    /** Au plus une écriture par `delai` : la liste est perdue d'autant au pire. */
    noter(cle) {
      if (!cle || titres[cle] === jour()) return;
      titres[cle] = jour();
      if (minuteur) return;
      minuteur = setTimeout(() => {
        minuteur = null;
        o.sauver().catch((e) => console.warn(`fiches ouvertes : ${e.message}`));
      }, delai);
      if (minuteur.unref) minuteur.unref();
    },
    async sauver() {
      oublier();
      await mkdir(dirname(fichier), { recursive: true });
      const tmp = `${fichier}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify({ titres }));
      await rename(tmp, fichier);
    },
    /** Les plus récentes d'abord. */
    liste() {
      oublier();
      const tri = Object.entries(titres).sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0));
      return { maj: jour(), jours, titres: Object.fromEntries(tri) };
    },
  };
  return o;
}
