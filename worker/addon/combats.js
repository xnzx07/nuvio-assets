/** Rangée facultative « Combats » : boxe, MMA et UFC, les derniers diffusés puis les prochains. */
import { PAGE } from "./constantes.js";
import { addDays } from "./saisons.js";
import { tmdb } from "./tmdb.js";
import { toMetas, sansInternes } from "./cartes.js";
import { passeLesFiltres } from "./rangees.js";

const PASSES_JOURS = 60, A_VENIR_JOURS = 90;
const A_VENIR = 6;                    // places des prochains combats sur la première page (les autres : déjà diffusés)
const FAMILLE_AGE = 16;               // mode famille : rangée vide pour les plus jeunes (aucun combat n'est classé)

// Les votes comptent plus que la popularité : Tyson Fury vs. Anthony Joshua (6 votes) n'a que 1,1 de popularité, moins
// qu'un gala régional.
const notoriete = (it) => (it.popularity || 0) + (it.vote_count || 0);
const parNotoriete = (a, b) => notoriete(b) - notoriete(a);

/**
 * TMDB range un combat diffusé en direct parmi les « vidéos » (video: true), exclues par défaut : c'est ce qui le
 * distingue d'un film de boxe (I Play Rocky). Presque jamais de votes : la note et les votes minimaux ne s'appliquent pas.
 * Première page : les combats diffusés les plus en vue, du plus récent au plus ancien, puis les prochains dans l'ordre des
 * dates. Ensuite, les autres combats diffusés.
 */
export async function fetchCombatsPage(env, ctx, def, page, today, opts) {
  const cfg = opts.cfg;
  if (cfg.f && cfg.f < FAMILLE_AGE) return [];
  const demain = addDays(today, 1);
  const lire = (gte, lte, p) => tmdb(env, "/discover/movie", { ...def.discover, include_adult: "false", page: p,
    "primary_release_date.gte": gte, "primary_release_date.lte": lte }, opts.lang);
  const lus = await Promise.all([
    lire(addDays(today, -PASSES_JOURS), today, 1), lire(addDays(today, -PASSES_JOURS), today, 2), lire(addDays(today, -PASSES_JOURS), today, 3),
    lire(demain, addDays(today, A_VENIR_JOURS), 1),
  ]);
  const combats = (listes) => listes.flatMap((d) => (d && d.results) || [])
    .filter((it, i, all) => it.video === true && it.poster_path && it.release_date && all.findIndex((x) => x.id === it.id) === i)
    .filter((it) => passeLesFiltres(it, "movie", { ...cfg, m: 0, f: false }))
    .sort(parNotoriete);
  const parDate = (a, b) => a.release_date.localeCompare(b.release_date);
  const passes = combats(lus.slice(0, 3));
  const prochains = combats(lus.slice(3)).slice(0, A_VENIR).sort(parDate);
  const tete = PAGE - prochains.length;
  const recents = (liste) => liste.sort((a, b) => parDate(b, a));
  const rangee = [...recents(passes.slice(0, tete)), ...prochains, ...recents(passes.slice(tete))];
  const choisis = rangee.slice((page - 1) * PAGE, page * PAGE);
  const metas = choisis.length ? (await toMetas(env, ctx, choisis, "movie", { ...opts, combats: true }, today)).map(sansInternes) : [];
  if (lus.some((d) => !d || !Array.isArray(d.results))) metas.partial = true;   // TMDB n'a pas tout rendu : pas gardée
  return metas;
}
