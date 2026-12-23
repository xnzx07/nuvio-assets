/** La note d'une série : prochain épisode, saison finie, pause. */
import { addDays } from "./saisons.js";
import { vfSurPlateforme, sansVf } from "./sorties.js";
import { sourcesSerie } from "./avis.js";


const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
export const shortDate = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
/** Ce qu'il faut savoir des épisodes d'une série TMDB, pour episodeNote et betweenSeasons. */
export const episodeOf = (d) => ({ next: d.next_episode_to_air, last: d.last_episode_to_air, counts: seasonCounts(d.seasons), status: d.status });
/** { numéro de saison: nombre d'épisodes } d'après la liste des saisons TMDB. */
export const seasonCounts = (seasons) => Object.fromEntries((seasons || []).map((x) => [x.season_number, x.episode_count]));
const DAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const dayName = (iso) => DAYS[new Date(`${iso}T12:00:00Z`).getUTCDay()];

/**
 * Épisode d'une série à signaler :
 *   - saison finie (son dernier épisode est sorti, il y a moins d'un mois) : « Saison 1 terminée le
 *     15 oct. », ou « Série terminée le 7 oct. (dernier épisode) » si TMDB dit la série finie ;
 *   - épisode sorti ces 3 derniers jours : « Nouvel épisode sorti jeudi 15 oct. (S1 É8) » ;
 *   - épisode prévu dans les 7 prochains : « Prochain épisode mardi 20 oct. (S1 É3) », « Dernier
 *     épisode de la saison 1 mardi… », « Saison 3 : 1er épisode vendredi 7 nov. ».
 * ep = { next, last } de TMDB, counts = { saison: nombre d'épisodes }, status = statut TMDB.
 */
export function episodeNote(ep, today) {
  if (!ep) return "";
  const { next, last, status } = ep;
  const when = (e) => (e.air_date === today ? "aujourd'hui" : `${dayName(e.air_date)} ${shortDate(e.air_date)}`);
  const tag = (e) => `(S${e.season_number} É${e.episode_number})`;
  if (betweenSeasons(ep, today) && last.air_date >= addDays(today, -30)) {
    if (status === "Ended") return `Série terminée le ${shortDate(last.air_date)} (dernier épisode)`;
    if (status === "Canceled") return `Série annulée, dernier épisode le ${shortDate(last.air_date)}`;
    return `Saison ${last.season_number} terminée le ${shortDate(last.air_date)}`;
  }
  if (last && last.air_date && last.air_date <= today && last.air_date >= addDays(today, -3)) {
    if (last.episode_number === 1) return `Saison ${last.season_number} : 1er épisode sorti ${when(last)}`;
    return `Nouvel épisode sorti ${when(last)} ${tag(last)}`;
  }
  if (next && next.air_date && next.air_date >= today && next.air_date <= addDays(today, 7)) {
    if (next.episode_number === 1) return `Saison ${next.season_number} : 1er épisode ${when(next)}`;
    if (isFinale(next, ep.counts)) return `Dernier épisode de la saison ${next.season_number} ${when(next)} ${tag(next)}`;
    return `Prochain épisode ${when(next)} ${tag(next)}`;
  }
  return "";
}

/**
 * La ligne d'une série dans sa fiche : l'épisode de la semaine, et pour une série récente (moins d'un an, comme
 * l'affiche) dont la dernière saison n'a pas de VF dans les sources : « pas encore en VF » — sauf sur une
 * plateforme en France qui la double (série en anglais ou en français, Netflix, Disney+ : comme l'affiche).
 */
export async function noteSerie(env, d, imdb, wp, today) {
  const ep = episodeNote(episodeOf(d), today);
  const debut = d.first_air_date || "";
  // Une vieille série n'est pas jugée sur Torrentio seul : il a très peu de fichiers français pour les séries (Super Wings,
  // le 15 décembre 2026 : des dizaines de séries à tort « pas encore en VF »).
  if (!debut || debut > today || debut < addDays(today, -365) || vfSurPlateforme(wp, d.original_language)) return ep;
  const saison = (d.last_episode_to_air && d.last_episode_to_air.season_number) || d.number_of_seasons || 1;
  const lu = await sourcesSerie(env, imdb, saison);
  if (!sansVf(lu)) return ep;
  return ep ? `${ep} · pas encore en VF` : "Pas encore en VF";
}

/** Dernier épisode de sa saison (TMDB le marque « finale », sinon son numéro = nombre d'épisodes). */
const isFinale = (e, counts = {}) => e.episode_type === "finale" || (e.episode_number > 1 && e.episode_number === counts[e.season_number]);

/** La saison en cours est finie (son dernier épisode est sorti) et la suivante n'a pas commencé. */
export function betweenSeasons(ep, today) {
  const { next, last, counts } = ep || {};
  return !!(last && last.air_date && last.air_date <= today && isFinale(last, counts)
    && !(next && next.season_number === last.season_number));
}
