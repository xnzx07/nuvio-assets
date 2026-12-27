/**
 * Les titres les plus connus (TMDB, du plus au moins voté) : leurs affiches de Kalyo sont dessinées d'avance
 * (serveur.js, preparerConnus), pour que la recherche les montre tout de suite. Le 27 décembre 2026, 87 des 130
 * affiches de 16 recherches étaient dessinées à la demande (1 s chacune, 6 s en rafale) au lieu de 30 ms : personne
 * n'avait ouvert ces titres depuis longtemps. Cette liste couvre 65 % des premiers résultats, dont tous les célèbres.
 * Gardée sur le disque avec les numéros IMDb déjà trouvés : TMDB n'est relu qu'une fois par mois.
 */
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { tmdbGet } from "./tmdb.js";

const MOIS_MS = 30 * 86400000, PAGE_MS = 100;
// Pages de 20 titres (500 au plus chez TMDB) ; les français à part : peu votés dans le monde, souvent cherchés ici.
const LISTES = [["movie", 500, {}], ["series", 300, {}], ["movie", 75, { with_original_language: "fr" }], ["series", 20, { with_original_language: "fr" }]];

export function creerConnus({ env, chemin, fetchImpl = fetch, horloge = Date.now, listes = LISTES, pause = PAGE_MS }) {
  let garde = { lu: 0, titres: [], imdb: {} }, change = false;
  try {
    const x = JSON.parse(readFileSync(chemin, "utf8"));
    if (Array.isArray(x.titres) && x.imdb) garde = x;
  } catch { /* pas encore là, ou abîmée : relue chez TMDB */ }
  const sauver = () => {
    if (!change) return;
    try { writeFileSync(chemin + ".tmp", JSON.stringify(garde)); renameSync(chemin + ".tmp", chemin); change = false; }
    catch (e) { console.warn(`titres connus : ${e.message}`); }
  };
  async function relire() {
    const votes = new Map();   // « type:id » → votes
    for (const [type, pages, params] of listes) {
      for (let page = 1; page <= pages; page++) {
        const j = await tmdbGet(env, type === "movie" ? "/discover/movie" : "/discover/tv", { sort_by: "vote_count.desc", page, ...params }, fetchImpl);
        const titres = (j && j.results) || [];
        for (const r of titres) votes.set(`${type}:${r.id}`, r.vote_count || 0);
        if (!titres.length) break;
        if (pause) await new Promise((ok) => setTimeout(ok, pause));
      }
    }
    if (votes.size) { garde.titres = [...votes].sort((a, b) => b[1] - a[1]).map(([c]) => c); garde.lu = horloge(); change = true; sauver(); }
  }
  return {
    /** « movie:550 », « series:1396 »…, les plus connus d'abord. TMDB en panne : la liste d'avant, réessayé la fois suivante. */
    async liste() {
      if (horloge() - garde.lu > MOIS_MS) await relire().catch((e) => console.warn(`titres connus : ${e.message}`));
      return garde.titres;
    },
    /** L'identifiant de son affiche : son numéro IMDb, « tmdb:N » s'il n'en a pas, null si TMDB ne répond pas. */
    async identifiant(titre) {
      const [type, n] = titre.split(":");
      if (garde.imdb[titre] === undefined) {
        try {
          const x = await tmdbGet(env, `/${type === "movie" ? "movie" : "tv"}/${n}/external_ids`, {}, fetchImpl);
          garde.imdb[titre] = x && /^tt\d{1,10}$/.test(x.imdb_id || "") ? x.imdb_id : "";
          change = true;
        } catch { return null; }
      }
      return garde.imdb[titre] || `tmdb:${n}`;
    },
    /** Une lecture de notes de plus aujourd'hui (jour UTC, comme le quota de MDBList) ; false : la part du jour est prise. */
    prendreNotes(max) {
      const jour = new Date(horloge()).toISOString().slice(0, 10);
      if (!garde.notes || garde.notes.jour !== jour) garde.notes = { jour, n: 0 };
      if (garde.notes.n >= max) return false;
      garde.notes.n++;
      change = true;
      return true;
    },
    sauver,
  };
}
