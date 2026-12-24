/** Ce que l'addon garde de chaque titre (dates, saisons, plateformes), en mémoire et en cache. */
import { videosReduites, oublierCinemeta, decoupageCinemeta, ficheRecomptee } from "../episodes.js";
import { IMG } from "./constantes.js";
import { addDays } from "./saisons.js";
import { tmdb } from "./tmdb.js";
import { seasonCounts } from "./notes-series.js";
import { estimationsVod, estimationDe, besoinEstimation, oublierEstimations, oublierSansVf } from "./vod.js";
import { plateformeFrance, vfSurPlateforme, abonnementVf } from "./sorties.js";
import { avisLu } from "./avis.js";
import { ageDuTitre } from "./cartes.js";
import { bestImage, afficheDeFrance, trailersOf, langueLogoOrigine, oublierLogosOrigine } from "./images-videos.js";


/**
 * Infos complémentaires d'un titre : identifiant IMDb et, pour les films, dates de sortie
 * (cinéma et numérique) par pays ; pour les séries, dernier et prochain épisode. Un seul appel
 * TMDB par titre, gardé 1 jour par Cloudflare (dates numériques et épisodes bougent).
 *
 * Le résumé (quelques champs) reste aussi 3 h dans la mémoire de cette instance du Worker : une page relue (autre
 * lien, autre rangée, autre page) ne relit pas la grosse fiche TMDB (images, vidéos, dates de tous les pays), longue
 * à décoder, et ne refait pas l'appel. Les réponses ratées ne sont pas gardées.
 */
const INFOS = new Map();
const INFOS_MAX = 3000, INFOS_MS = 3 * 3600e3;
/** Pour les tests : oublie les résumés gardés en mémoire, et la table des estimations. */
export const oublierInfos = () => { INFOS.clear(); avisLu.clear(); oublierSansVf(); oublierEstimations(); oublierCinemeta(); oublierLogosOrigine(); };

export async function extraInfo(env, kind, tmdbId, budget) {
  const k = `${kind}:${tmdbId}`, memo = INFOS.get(k);
  if (memo && Date.now() - memo.at < INFOS_MS) return avecEstimation(memo.info);
  const info = await lireInfo(env, kind, tmdbId, budget);
  // Saisons pas recomptées faute de budget (voir lireInfo) : pas gardé, recompté à une prochaine page.
  if (info.lu && !info.provisoire) {
    INFOS.delete(k);
    INFOS.set(k, { at: Date.now(), info });
    if (INFOS.size > INFOS_MAX) INFOS.delete(INFOS.keys().next().value);   // le plus ancien
  }
  return avecEstimation(info);
}

/**
 * Un film en salle aux États-Unis sans date numérique : ses infos avec son estimation (vod, voir estimationDe), pour
 * dispoChezSoi. Ajoutée à chaque lecture, pas gardée avec le résumé : la table change chaque nuit. Les autres titres
 * ne lisent pas la table (aucun appel pour une page qui n'en a pas besoin).
 */
async function avecEstimation(info) {
  if (!info.releases || !besoinEstimation(info.releases)) return info;
  return { ...info, vod: estimationDe(await estimationsVod(), info.imdb) };
}

/** Ce qui sert d'un épisode TMDB (episodeNote, isFinale). */
const slimEpisode = (e) => e && { air_date: e.air_date, season_number: e.season_number, episode_number: e.episode_number, episode_type: e.episode_type };

async function lireInfo(env, kind, tmdbId, budget) {
  const movie = kind !== "series";
  const url = new URL(`https://api.themoviedb.org/3/${movie ? "movie" : "tv"}/${tmdbId}`);
  // Même appel qu'avant, avec en plus les images : logo (en français si possible) et fond
  // sans texte en pleine définition pour le grand carrousel et le mode ambiant.
  url.search = new URLSearchParams({
    api_key: env.TMDB_API_KEY, language: "fr-FR", include_image_language: "fr,en,null", include_video_language: "fr,en",
    // Vidéos : la bande-annonce de l'accueil (Nuvio la prend dans la rangée, sans ouvrir la fiche).
    // Plateformes (films) : en France = VF disponible, même avant la sortie numérique américaine (enVfChezSoi).
    // Séries : les plateformes aussi (une nouvelle série sur une plateforme en France qui la double : en VF).
    // Mots-clés (films) : un spectacle de stand-up n'est jamais doublé (abonnementVf).
    // Classifications (séries : content_ratings ; films : dans release_dates) : l'âge du mode famille (ageDuTitre).
    append_to_response: movie ? "release_dates,images,videos,watch/providers,keywords" : "external_ids,images,videos,watch/providers,content_ratings",
  });
  // Sans réponse (limite d'appels de Cloudflare ou de TMDB…) : le titre s'affiche quand même, sans ces infos, et la
  // page est marquée incomplète (rate). Un titre retiré de TMDB (404) n'y changera rien : pas compté.
  let rate = false;
  // Gardée 3 heures (comme en mémoire, INFOS_MS) : une sortie numérique ajoutée chez TMDB le jour même (Verity, le
  // 27 octobre) entre dans « Dispo depuis peu » le jour même.
  let j = await fetch(url, { cf: { cacheTtl: INFOS_MS / 1000, cacheEverything: true } })
    .then((res) => { if (res.ok) return res.json(); rate = res.status !== 404; return null; })
    .catch(() => { rate = true; return null; });
  if (!j) return { imdb: null, rate };
  const logo = bestImage(j.images && j.images.logos, "fr");
  const backdrop = bestImage((j.images && j.images.backdrops || []).filter((b) => !b.iso_639_1), "fr");
  // Dates de sortie : seulement pays, type et date (releaseDates), pas les certifications ni les notes.
  const releases = movie ? ((j.release_dates && j.release_dates.results) || []).map((r) => ({ iso_3166_1: r.iso_3166_1,
    release_dates: (r.release_dates || []).map((x) => ({ type: x.type, release_date: x.release_date })) })) : null;
  // Série d'animation dont la rangée dira l'épisode (sorti ce mois-ci, ou dans la semaine) : saison et numéro comptés
  // comme Cinemeta (voir episodes.js), comme sa fiche. Seulement celles-là, et quelques appels par page (budget).
  const imdbSerie = !movie && j.external_ids && j.external_ids.imdb_id;
  let provisoire = false;
  const jour = new Date().toISOString().slice(0, 10);
  const proche = (e, avant, apres) => e && e.air_date && e.air_date >= addDays(jour, -avant) && e.air_date <= addDays(jour, apres);
  if (imdbSerie && (j.genres || []).some((g) => g.id === 16) && (proche(j.last_episode_to_air, 31, 0) || proche(j.next_episode_to_air, 0, 8))) {
    const cine = await videosReduites(imdbSerie, budget);
    provisoire = cine === undefined;
    const decoupage = cine && decoupageCinemeta(j.seasons, cine);
    if (decoupage) j = ficheRecomptee(j, decoupage);
  }
  const classifs = movie
    ? ((j.release_dates && j.release_dates.results) || []).flatMap((r) => (r.release_dates || []).map((x) => [r.iso_3166_1, x.certification]))
    : ((j.content_ratings && j.content_ratings.results) || []).map((r) => [r.iso_3166_1, r.rating]);
  return {
    lu: true,
    provisoire,
    imdb: (movie ? j.imdb_id : j.external_ids && j.external_ids.imdb_id) || null,
    releases,
    age: ageDuTitre(classifs),
    // La classification française seule (TMDB) : avec l'âge du CNC, la plus sévère des deux (ageFinal).
    ageFr: ageDuTitre(classifs.filter(([p]) => p === "FR")),
    plateformeFr: movie && vfSurPlateforme(j["watch/providers"], j.original_language, j.keywords),
    plateformeVo: movie && plateformeFrance(j["watch/providers"]),
    abonnementVf: movie && abonnementVf(j["watch/providers"], j.original_language, j.keywords),
    societes: movie ? (j.production_companies || []).map((c) => c.name) : null,
    // Série : de quoi savoir si elle est en VF chez soi (seriesRegardables), comme ses affiches.
    serie: movie ? null : { firstAir: j.first_air_date || "", lastSeason: (j.last_episode_to_air && j.last_episode_to_air.season_number) || 1,
      plateformeFr: vfSurPlateforme(j["watch/providers"], j.original_language) },
    episode: movie ? null : { next: slimEpisode(j.next_episode_to_air), last: slimEpisode(j.last_episode_to_air), counts: seasonCounts(j.seasons), status: j.status },
    logo: logo ? `${IMG}w500${logo.file_path.replace(/\.svg$/, ".png")}` : undefined,
    // Pas de logo lisible en France : la langue d'origine où le chercher, demandé par la page (toMetas)
    langueLogo: langueLogoOrigine(j, logo),
    backdrop: backdrop ? backdrop.file_path : null,
    // Affiche du Québec remplacée (afficheDeFrance), pour les rangées en français de France (pas la région Québec)
    posterFr: afficheDeFrance(j.images && j.images.posters, j.poster_path),
    // Pas d'appel YouTube oEmbed ici (lireInfo tourne sur 20 à 25 titres par page ou dans corrigerTendances : jusqu'à
    // 100 appels sortants, au-dessus de la limite Cloudflare de 50). La vérification YouTube reste sur la fiche (/meta).
    trailers: trailersOf(j.videos && j.videos.results, 2),
  };
}

/**
 * Un onglet d'une tuile de collection (une source TMDB), chargé comme Nuvio TV le fait
 * (TmdbCollectionSourceResolver) : « discover » page par page, ou les films d'une saga. Sert à l'aperçu du site.
 */
export async function dossierSource(env, src, lang, page) {
  const tv = src.mediaType === "TV", kind = tv ? "series" : "movie";
  const toMeta = (it) => {
    const name = it.title || it.name || it.original_title || it.original_name;
    if (!name) return null;
    const date = (tv ? it.first_air_date : it.release_date) || "";
    return {
      id: `tmdb:${it.id}`, type: kind, name,
      poster: it.poster_path ? `${IMG}w500${it.poster_path}` : it.backdrop_path ? `${IMG}w780${it.backdrop_path}` : undefined,
      background: it.backdrop_path ? `${IMG}w1280${it.backdrop_path}` : undefined,
      description: it.overview || undefined, releaseInfo: date.slice(0, 4) || undefined, released: date ? `${date}T00:00:00.000Z` : undefined,
    };
  };
  if (src.tmdbSourceType === "COLLECTION") {
    if (page > 1) return { metas: [], hasMore: false };
    const d = await tmdb(env, `/collection/${Number(src.tmdbId)}`, {}, lang);
    return { metas: (d.parts || []).map(toMeta).filter(Boolean), hasMore: false };
  }
  if (src.tmdbSourceType === "PERSON" || src.tmdbSourceType === "DIRECTOR") {
    // Filmographie (une seule page, comme Nuvio TV) : rôles, ou films réalisés ; les plus populaires d'abord.
    if (page > 1) return { metas: [], hasMore: false };
    const d = await tmdb(env, `/person/${Number(src.tmdbId)}/${tv ? "tv" : "movie"}_credits`, {}, lang);
    const rows = src.tmdbSourceType === "DIRECTOR" ? (d.crew || []).filter((c) => c.job === "Director") : d.cast || [];
    const seen = new Set();
    const metas = rows.filter((it) => !seen.has(it.id) && seen.add(it.id))
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0)).map(toMeta).filter(Boolean);
    return { metas, hasMore: false };
  }
  const f = src.filters || {};
  const sort = src.sortBy || "popularity.desc";
  const p = { page: String(page), sort_by: tv ? sort.replace("primary_release_date.desc", "first_air_date.desc") : sort.replace("first_air_date.desc", "primary_release_date.desc") };
  const set = (k, v) => { if (v != null && v !== "") p[k] = String(v); };
  set("with_companies", f.withCompanies); set("vote_count.gte", f.voteCountGte); set("with_genres", f.withGenres); set("without_genres", f.withoutGenres); set("without_keywords", f.withoutKeywords);
  set("vote_average.gte", f.voteAverageGte); set("with_original_language", f.withOriginalLanguage);
  set("with_keywords", f.withKeywords); set("with_origin_country", f.withOriginCountry); set("with_networks", f.withNetworks);
  set(tv ? "first_air_date.gte" : "primary_release_date.gte", f.releaseDateGte); set(tv ? "first_air_date.lte" : "primary_release_date.lte", f.releaseDateLte);
  if (f.withWatchProviders) { set("watch_region", f.watchRegion || "US"); set("with_watch_providers", f.withWatchProviders); set("with_watch_monetization_types", "flatrate|free|ads|rent|buy"); }
  const d = await tmdb(env, `/discover/${tv ? "tv" : "movie"}`, p, lang);
  const seen = new Set();
  const metas = (d.results || []).map(toMeta).filter((m) => m && !seen.has(m.id) && seen.add(m.id));
  return { metas, hasMore: (d.page || page) < (d.total_pages || page) && metas.length > 0 };
}
