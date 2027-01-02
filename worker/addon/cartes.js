/** Des titres TMDB aux cartes de Nuvio ; âges, épisodes de remplissage, scènes après générique. */
import { douteStudio } from "../studios-vff.js";
import { imdbRating } from "../ratings.js";
import { IMG } from "./constantes.js";
import { extraInfo } from "./infos.js";
import { episodeNote } from "./notes-series.js";
import { sansVfListe, estimationsVff, delaiVffStudio } from "./vod.js";
import { dispoChezSoi, vffApresVo, vffAbonnement, seulementAuCinema, avecAbonnement, sansVf, sansNumeroImdb, sansPreuve, enVfChezSoi } from "./sorties.js";
import { sourcesVf } from "./avis.js";
import { filmRecent, releaseNote, cinemaNote, combatNote, avecDispoChezSoi, cinemaHere } from "./notes-films.js";
import { donneesDuDepot } from "./depot.js";
import { CINEMETA_PAR_PAGE } from "./rangees.js";
import { readEditsIndex, readVfIndex, catalogTrailers, logoOrigine } from "./images-videos.js";
import { prefetchProfiles } from "./fiche-textes.js";


// Genres TMDB en français (affichés sous le titre dans le grand carrousel).
export const GENRE_NAMES = {
  28: "Action", 12: "Aventure", 16: "Animation", 35: "Comédie", 80: "Crime", 99: "Documentaire",
  18: "Drame", 10751: "Familial", 14: "Fantastique", 36: "Histoire", 27: "Horreur", 10402: "Musique",
  9648: "Mystère", 10749: "Romance", 878: "Science-fiction", 10770: "Téléfilm", 53: "Thriller",
  10752: "Guerre", 37: "Western", 10759: "Action & Aventure", 10762: "Enfants", 10763: "Actualité",
  10764: "Téléréalité", 10765: "SF & Fantastique", 10766: "Feuilleton", 10767: "Talk-show",
  10768: "Guerre & Politique",
};

const LOGOS_PAR_PAGE = 3;

/**
 * Une fiche par résultat, sans en retirer aucun : la pagination reste exacte
 * (20 résultats TMDB = 20 fiches, donc « skip » tombe toujours sur la bonne page). Seule exception : en mode famille,
 * les titres classés au-dessus de l'âge choisi (tropDur) ; pageOf arrondit au-dessus, une page plus courte suit bien.
 * Sans identifiant IMDb, on se rabat sur « tmdb:<id> », que la fiche (/meta) sait ouvrir.
 */
export async function toMetas(env, ctx, results, kind, opts, today) {
  // « Pour qui » de toute la page préparés en arrière-plan (pas pendant la recherche, au budget compté).
  if (!opts.search) prefetchProfiles(env, ctx, results, kind);
  // Infos déjà lues pour trier la page (Tendances) : pas un second appel par titre.
  // Pendant une recherche (budget d'appels compté au plus juste) : Cinemeta seulement s'il est déjà en mémoire.
  const budget = { cinemeta: opts.search ? 0 : CINEMETA_PAR_PAGE };
  const infos = await Promise.all(results.map((it) => (opts.infos && opts.infos.get(it.id)) || extraInfo(env, kind, it.id, budget)));
  if (opts.bilan) { opts.bilan.vus += infos.length; opts.bilan.rates += infos.filter((x) => x.rate).length; }
  const ids = infos.map((x) => x.imdb);
  // Logo de la langue d'origine (logoOrigine) : 3 demandes au plus par page, aucune pendant la recherche ; le reste vient
  // de la mémoire, ou d'une prochaine page.
  const budgetLogos = { logos: opts.search ? 0 : LOGOS_PAR_PAGE };
  const logosVo = await Promise.all(infos.map((x, i) => (x.langueLogo ? logoOrigine(env, kind, results[i].id, x.langueLogo, budgetLogos) : undefined)));
  // VF déjà trouvée par une fiche (Allociné + YouTube) : un seul appel pour toute la page, pas pendant
  // la recherche (son budget d'appels est compté au plus juste).
  const vfIndex = opts.search ? {} : await (opts.vfIndex = opts.vfIndex || readVfIndex());
  const editsIndex = opts.search ? {} : await (opts.editsIndex = opts.editsIndex || readEditsIndex());
  // VF des sources (« Dispo depuis peu », « Bientôt dispo », « Prochainement ») : un appel pour la page.
  const sources = opts.sources || (opts.lireSources && kind === "movie" ? await sourcesVf(env, ids) : new Map());
  const sansVfConnus = kind === "movie" ? await sansVfListe() : new Set();
  const tableVff = kind === "movie" ? await estimationsVff() : null;
  // Mode famille, films : l'âge du visa du CNC (ageFinal), lu seulement dans ce mode.
  const cnc = kind === "movie" && opts.cfg && opts.cfg.f ? await agesCnc() : null;
  return results.map((it, i) => {
    const recent = kind === "movie" && filmRecent(infos[i].releases, today);
    const introuvable = recent && infos[i].lu ? sansNumeroImdb(ids[i], infos[i].plateformeFr || infos[i].abonnementVf) : null;
    const joursFr = delaiVffStudio(tableVff, infos[i].societes);
    const lu = introuvable || (recent ? douteStudio(avecAbonnement(sansPreuve(sources.get(ids[i]), it.original_language, infos[i].plateformeFr), infos[i].abonnementVf, it.original_language,
      kind === "movie" && seulementAuCinema(infos[i].releases, it.original_language, today, infos[i].plateformeFr)), vffApresVo(infos[i].releases || [], today, joursFr),
      { langue: it.original_language, abonnement: infos[i].abonnementVf, societes: infos[i].societes, tableVff }) : null);
    // En VF chez soi aujourd'hui : la date américaine passée, ou les sources (voir enVfChezSoi), comme les affiches.
    // Le jour d'arrivée de la VFF, prouvé pour un film en abonnement (vffAbonnement)
    const vffDepuis = lu && (infos[i].abonnementVf && it.original_language !== "fr" ? vffAbonnement(infos[i].releases, lu, today) : lu.vffDepuis);
    const chezSoi = kind === "movie" ? dispoChezSoi(infos[i].releases, it.original_language, infos[i].vod, infos[i].abonnementVf) : { date: "", vers: false };
    const vf = kind === "movie" && enVfChezSoi(infos[i].releases, it.original_language, today, lu, infos[i].plateformeFr, infos[i].vod);
    // « Pas encore en VF » : le fichier est sorti (date passée), ses sources n'ont pas la VF. Avant la date, la date.
    const vo = sansVf(lu) && !(chezSoi.date > today);
    // En VO seulement : la VFF à sa date française, si on la connaît (vffApresVo).
    const apresVo = vo ? vffApresVo(infos[i].releases, today, joursFr) : null;
    const date = it.release_date || it.first_air_date || "";
    // Sorti chez soi aujourd'hui, VF pas encore sûre (releaseNote) : reste dans « Bientôt dispo », en tête.
    const jourJ = !!lu && (!lu.vf || !!lu.vfqPossible) && !chezSoi.vers && chezSoi.date === today && it.original_language !== "fr";
    // Films : quand ils deviennent regardables (« Les plus attendus » : quand ils sortent au cinéma) ;
    // séries : l'épisode de la semaine.
    const note = kind !== "movie" ? episodeNote(infos[i].episode, today)
      : opts.combats ? combatNote(date, today)
      : sansVfConnus.has(ids[i]) ? "Sans VF"
      : opts.upcoming ? avecDispoChezSoi(cinemaNote(infos[i].releases, opts.region, date, today), chezSoi, today)
      : releaseNote(infos[i].releases, it.original_language, today,
        lu ? { vf: lu.vf, vo: sansVf(lu), vfq: !!lu.vfqPossible, vffLe: lu.vffLe, vffVers: !!lu.vffVers, vff: !!(lu.vf && lu.vff && !infos[i].abonnementVf), abonnement: infos[i].abonnementVf, vffDepuis, vfDepuis: lu.vfDepuis, torDepuis: lu.torDepuis, vffVu: lu.vffVu, incruste: !!(lu.vf && lu.incruste) } : { vf: infos[i].plateformeFr, surPlateforme: !!infos[i].plateformeVo }, infos[i].vod);
    // Pas encore regardable : la date affichée par Nuvio (carrousel, « date de sortie
    // complète ») devient la date de dispo plutôt que la sortie en salle.
    const dispo = chezSoi.date;
    const shownDate = opts.combats ? date : opts.upcoming ? cinemaHere(infos[i].releases, opts.region, today) || date
      : jourJ ? today : apresVo ? apresVo.date : dispo && dispo > today ? dispo : date;
    // Séries : identifiant TMDB direct. Avec l'identifiant IMDb, Nuvio refait la
    // correspondance IMDb → TMDB et tombe parfois sur une autre série (fiches TMDB
    // en double, ex. « Frères d'armes » affiché avec l'image d'une telenovela).
    const meta = {
      id: kind === "series" || !ids[i] ? `tmdb:${it.id}` : ids[i],
      imdb_id: ids[i] || undefined,
      type: kind,
      name: (it.title || it.name || "").replace(/^[‎‏\s]+|[‎‏\s]+$/g, ""),
      poster: opts.region !== "CA" && infos[i].posterFr ? `${IMG}w500${infos[i].posterFr}`
        : it.poster_path ? `${IMG}w500${it.poster_path}` : undefined,
      // Fond en Full HD (w1920) : aussi net que l'original sur une TV 1080p, mais 2 à 5 fois plus léger
      // (l'original est souvent en 4K, plusieurs Mo par image). Le w1280 paraît flou en plein écran.
      background: infos[i].backdrop || it.backdrop_path ? `${IMG}w1920${infos[i].backdrop || it.backdrop_path}` : undefined,
      logo: infos[i].logo || logosVo[i],
      description: [note ? `${kind === "movie" ? "📅" : "📺"} ${note}${note.endsWith(".") ? "" : "."}` : "", it.overview || ""].filter(Boolean).join("\n") || undefined,
      // Séries : l'épisode de la semaine seulement dans le résumé (le hero affiche aussi cette ligne :
      // il apparaissait deux fois, et coupé ici). Films : l'année seule aussi (« 2003 · Déjà dispo » sous les cartes,
      // coupé) ; la dispo reste dans le résumé.
      releaseInfo: date.slice(0, 4) || undefined,
      released: shownDate ? `${shownDate}T00:00:00.000Z` : undefined,
      genres: (it.genre_ids || []).map((g) => GENRE_NAMES[g]).filter(Boolean).slice(0, 3),
      imdbRating: imdbRating(ids[i]),   // vraie note IMDb (rien si IMDb n'en a pas assez)
      ...catalogTrailers(infos[i].trailers || [], vfIndex[`${kind}:${ids[i]}`], editsIndex[`${kind}:${ids[i]}`]),
      // Le jour de dispoChezSoi : annoncé (_digital) ou estimé (_guess), pour les rangées « Dispo depuis peu »,
      // « Bientôt dispo ».
      _digital: chezSoi.vers ? "" : chezSoi.date,
      _guess: chezSoi.vers ? chezSoi.date : "",
      _vf: vf,
      // En VF d'après les sources (pas seulement d'après la date) : « Dispo depuis peu » accepte alors une date estimée.
      _vfLu: !!(lu && lu.vf),
      // VFF prouvée par les noms des sources (TRUEFRENCH, VFF, VF2…) : déjà regardable en VF, même avant la date officielle.
      _vffSur: !!(lu && lu.vf && lu.vff),
      // Le jour où cette VFF est arrivée (vffDepuis) : « Dispo depuis peu » range le film à ce jour-là.
      _vffDepuis: (lu && lu.vf && lu.vff && vffDepuis) || "",
      // Le doute VFF ou VFQ : pas dans « Dispo depuis peu », dans « Bientôt dispo » à la date française annoncée.
      _vfq: !!(lu && lu.vfqPossible),
      _vffLe: lu && lu.vfqPossible ? lu.vffLe || "" : "",
      // Déjà en VF aujourd'hui, avant la date (pour « Bientôt dispo ») : sources VF, sinon une plateforme en France.
      _dejaVf: lu ? lu.vf : !!infos[i].plateformeFr,
      // Déjà chez soi (date passée), mais en VO seulement (sources sans VF) : « Pas encore en VF ».
      _vo: vo,
      // Sa VFF, annoncée ou estimée par la France (vffApresVo) : range « Bientôt dispo » à ce jour-là.
      _voVff: apresVo ? apresVo.date : "",
      _jourJ: jourJ,
      _tmdb: it.id,
    };
    return meta;
  }).filter((_, i) => !tropDur(cnc ? ageFinal(infos[i], cnc[results[i].id]) : infos[i].age, opts.cfg));
}

/**
 * Âge à partir duquel un titre se regarde, d'après ses classifications [[pays, classification], …] : la française
 * d'abord, sinon l'américaine, l'anglaise ou l'allemande (bien plus souvent remplies chez TMDB pour un film récent ou une
 * série). La plus sévère d'un même pays (sortie en salle -12, à la télé -10 : 12). null : classé nulle part.
 */
const AGES_CLASSIF = {
  FR: { U: 0, TP: 0, 10: 10, 12: 12, 16: 16, 18: 18 },
  US: { G: 0, PG: 10, "PG-13": 13, R: 17, "NC-17": 18, "TV-Y": 0, "TV-G": 0, "TV-Y7": 6, "TV-PG": 10, "TV-14": 14, "TV-MA": 17 },
  GB: { U: 0, PG: 10, "12A": 12, 12: 12, 15: 15, 18: 18, R18: 18 },
  DE: { 0: 0, 6: 6, 12: 12, 16: 16, 18: 18 },
};
export function ageDuTitre(classifs) {
  for (const pays of ["FR", "US", "GB", "DE"]) {
    const ages = classifs.filter(([p]) => p === pays).map(([, c]) => AGES_CLASSIF[pays][String(c || "").trim()]).filter((a) => a !== undefined);
    if (ages.length) return Math.max(...ages);
  }
  return null;
}
/**
 * L'âge d'un film pour le Mode famille : celui du visa du CNC quand il existe (data/ages-cnc.json : la vraie
 * classification française, que TMDB n'a que pour un film récent sur dix), ou la classification française de TMDB si
 * elle est plus sévère ; sans visa, ageDuTitre (France, puis États-Unis, Royaume-Uni, Allemagne).
 */
export function ageFinal(info, ageCnc) {
  if (!Number.isInteger(ageCnc)) return info.age;
  return info.ageFr != null ? Math.max(ageCnc, info.ageFr) : ageCnc;
}

/**
 * Les âges du CNC (data/ages-cnc.json, scripts/build_ages_cnc.py) : { id TMDB: âge }, {} tant qu'il n'est pas lu (le
 * film garde son âge de TMDB). Lu seulement en Mode famille.
 */
const AGES_CNC = donneesDuDepot("data/ages-cnc.json", "films");
const agesCnc = async () => (await AGES_CNC.lire()) || {};
export const oublierAgesCnc = AGES_CNC.oublier;

/**
 * Les épisodes de remplissage des anime (data/fillers.json, scripts/build_fillers.py) : { id TMDB: « 26,97,136-140 » }.
 * Lu seulement pour un anime.
 */
export const FILLERS = donneesDuDepot("data/fillers.json", "series");
export const oublierFillers = FILLERS.oublier;

/** Les scènes du générique (data/scenes-generique.json, scripts/build_scenes_generique.py) : { id TMDB: code }. */
export const SCENES = donneesDuDepot("data/scenes-generique.json", "films");
export const oublierScenes = SCENES.oublier;

/**
 * Mode famille : titre classé au-dessus de l'âge choisi (cfg.f, voir AGES_FAMILLE) ? Un titre classé nulle part reste
 * (souvent un film pas encore sorti, ou une série pour enfants que personne n'a classée) : les genres l'ont déjà trié.
 */
const tropDur = (age, cfg) => Boolean(cfg && cfg.f && age != null && age > cfg.f);

/** Une fiche sans les champs internes de toMetas (« _digital »…), telle qu'envoyée à Nuvio. */
export const sansInternes = ({ _tmdb, _digital, _guess, _vf, _vfLu, _vffSur, _vffDepuis, _vfq, _vffLe, _dejaVf, _vo, _voVff, _jourJ, ...m }) => m;
