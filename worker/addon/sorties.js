/** Les dates de sortie : chez soi, au cinéma, en VF ou pas. */
import { addDays } from "./saisons.js";
import { SALLE_JOURS, fenetreVod } from "./vod.js";


/** Dates de sortie (AAAA-MM-JJ, triées) des types demandés, dans les pays demandés (tous sans pays). */
export function releaseDates(releases, types, countries) {
  return (releases || [])
    .filter((r) => !countries || countries.includes(r.iso_3166_1))
    .flatMap((r) => r.release_dates || [])
    .filter((r) => types.includes(r.type))
    .map((r) => (r.release_date || "").slice(0, 10))
    .filter(Boolean)
    .sort();
}

/**
 * Le jour où un film arrive chez soi, et si ce n'est qu'une estimation (vers) : { date, vers }, date vide sans aucune
 * sortie. Le calendrier américain des sorties numériques (Premium VOD) seulement : c'est le fichier américain qui fait
 * apparaître les sources, souvent déjà avec la VF (les sources le disent ensuite) ; la chronologie des médias française
 * ne compte pas.
 *   - sa sortie numérique aux États-Unis, annoncée (L'Odyssée : le 17 nov., même en salle en France depuis juillet) ;
 *   - sinon sa sortie en salle aux États-Unis + la fenêtre habituelle de son distributeur américain, en estimation
 *     (vod = estimationDe : Universal 18 jours, Disney 60…, voir fenetreVod) ;
 *   - film français (rarement sorti aux États-Unis), ou film étranger jamais sorti aux États-Unis : ses propres dates,
 *     la première sortie numérique (vidéo, télé) où que ce soit, sinon la première salle + 45 jours.
 * La même fonction que dispoChezSoi dans affiches/lib/statut.js : la fiche et l'affiche disent le même jour.
 */
export function dispoChezSoi(releases, langue, vod = null, plateformeVf = false) {
  if (langue !== "fr") {
    const numerique = releaseDates(releases, [4], ["US"])[0];
    if (numerique) return { date: numerique, vers: false };
    // Déjà sur une plateforme d'abonnement en France qui le double (abonnementVf) sans sortie numérique américaine :
    // sa sortie numérique française est le jour d'arrivée chez soi. The Mongoose (Prime Video, le 4 novembre) était
    // estimé « salle américaine + délai », en décembre, et manquait à « Dispo depuis peu ».
    const francaise = plateformeVf ? releaseDates(releases, [4], ["FR"])[0] : "";
    if (francaise) return { date: francaise, vers: false };
    const salle = releaseDates(releases, [2, 3], ["US"])[0];
    // Date déjà annoncée par le studio (dvdsreleasedates.com, dans la table de la nuit) : sûre, plus une estimation.
    const annonce = vod && vod.film && /^\d{4}-\d{2}-\d{2}$/.test(vod.film.annonce || "") ? vod.film.annonce : "";
    if (salle && annonce) return { date: annonce, vers: false };
    if (salle) return { date: addDays(salle, fenetreVod(vod)), vers: true };
  }
  const connu = releaseDates(releases, [4, 5, 6])[0];
  if (connu) return { date: connu, vers: false };
  // Film en français : la chronologie des médias, la vidéo à la demande 4 mois après la salle en France (avant, salle +
  // 45 jours : Les Misérables, Moulin, Karma « Dispo vers le 28 nov. » au lieu de février).
  const salleFr = langue === "fr" ? releaseDates(releases, [2, 3], ["FR"])[0] : "";
  if (salleFr) return { date: addMonths(salleFr, VOD_FR_MOIS), vers: true };
  const salle = releaseDates(releases, [2, 3])[0];
  return salle ? { date: addDays(salle, SALLE_JOURS), vers: true } : { date: "", vers: false };
}
const VOD_FR_MOIS = 4;

/**
 * Sorti chez soi en VO seulement (sources sans VF, date américaine passée) : quand la VFF viendra, seulement si on le
 * sait vraiment — sa sortie numérique en France annoncée, sinon la chronologie des médias (la salle en France + 4 mois,
 * comme la VFQ : vffEstimee dans affiches/lib/qualite.js). Malfaisante, en salle en France le 14 oct. 2026, en VO aux
 * États-Unis le 10 nov. : « Dispo vers le 14 févr. » au lieu de « Aucune date » (rangé à la fin de « Bientôt dispo »,
 * plus visible). Jamais sorti en France (Crawlers, El despertar) : rien, pas de date inventée. { date, vers } ou null.
 */
export function vffApresVo(releases, today, joursFr = null) {
  const numerique = releaseDates(releases, [4], ["FR"]).find((d) => d > today);
  if (numerique) return { date: numerique, vers: false };
  const salle = releaseDates(releases, [2, 3], ["FR"])[0];
  if (!salle) return null;
  const le = Number.isInteger(joursFr) && joursFr >= 20 && joursFr <= 180 ? addDays(salle, joursFr) : addMonths(salle, VOD_FR_MOIS);
  return le > today ? { date: le, vers: true } : null;
}
const addMonths = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };

/**
 * Sur une plateforme (abonnement, gratuit, pub, location, achat) en France (watch/providers TMDB). La France seule :
 * en Suisse ou au Canada, la plateforme peut n'avoir que l'allemand ou l'anglais.
 */
export function plateformeFrance(wp) {
  const fr = (wp && wp.results && wp.results.FR) || {};
  return ["flatrate", "free", "ads", "rent", "buy"].some((k) => (fr[k] || []).length > 0);
}

/**
 * … et en VF : film en anglais ou en français, ou autre film étranger sur Netflix ou Disney+ en abonnement (ils
 * doublent presque tout). EB (néerlandais) est sur Prime Video en VO seulement. Même règle que les affiches.
 */
export function vfSurPlateforme(wp, originalLanguage, kw) {
  if (!plateformeFrance(wp) || standUp(kw, originalLanguage)) return false;
  const fr = wp.results.FR;
  return ["en", "fr"].includes(originalLanguage) || (fr.flatrate || []).some((p) => /netflix|disney/i.test(p.provider_name || ""));
}

// Spectacle de stand-up étranger (mots-clés TMDB « stand-up comedy », « comedy special ») : jamais doublé, même sur
// Netflix. Un spectacle en français est déjà en VF.
const STAND_UP = [9716, 362573];
const standUp = (kw, langue) => langue !== "fr" && ((kw && kw.keywords) || []).some((k) => STAND_UP.includes(k.id));
// Grandes plateformes d'abonnement qui doublent ce qu'elles diffusent (identifiants TMDB) : Netflix (avec ou sans pub),
// Prime Video, Disney+, Paramount+, HBO Max, Apple TV+, Canal+. Pas MUBI ni les petites, souvent en VOSTFR.
const DOUBLEURS = new Set([8, 1796, 119, 337, 531, 1899, 350, 381]);
const DOUBLENT_TOUT = new Set([8, 1796, 337]);   // Netflix, Disney+ : aussi les films étrangers

/**
 * Film en abonnement en France sur une plateforme qui le double : en VF même si ses sources n'ont que la VO (les
 * documentaires Netflix, Turning Point, L'Envers du sport : personne ne publie la VF, Netflix l'a). Film en anglais ou
 * en français ; un autre film étranger seulement sur Netflix ou Disney+. Jamais un spectacle de stand-up. Même règle
 * que les affiches (affiches/lib/tmdb.js).
 */
export function abonnementVf(wp, originalLanguage, kw) {
  const fr = (wp && wp.results && wp.results.FR) || {};
  const ids = ["flatrate", "free", "ads"].flatMap((k) => fr[k] || []).map((p) => p.provider_id);
  if (standUp(kw, originalLanguage)) return false;
  return ids.some((id) => (["en", "fr"].includes(originalLanguage) ? DOUBLEURS : DOUBLENT_TOUT).has(id));
}

/**
 * Film en français encore au cinéma : sorti en salle (en France, sinon ailleurs) depuis moins de 4 mois ou à venir, sans
 * aucune sortie numérique, en disque ou à la télé passée, et sur aucune plateforme en France. Les fichiers qui circulent
 * ne sont pas une sortie : sous-titres incrustés sans le dire (Coward), un autre film renommé ou doublé en russe (Les
 * Misérables). Règle choisie le 6 décembre 2026, quels que soient les fichiers. La même que les affiches (statut.js).
 */
export function seulementAuCinema(releases, langue, today, plateforme = false) {
  if (langue !== "fr" || plateforme) return false;
  const salle = releaseDates(releases || [], [2, 3], ["FR"])[0] || releaseDates(releases || [], [2, 3])[0];
  return !!salle && addMonths(salle, VOD_FR_MOIS) > today && !releaseDates(releases, [4, 5, 6]).some((d) => d <= today);
}

/**
 * Film en abonnement en France : le jour où sa VFF est arrivée, seulement s'il est prouvé. Sa sortie numérique en France
 * annoncée (Assaut, le 30 décembre 2026 sur Prime Video), ou un fichier daté par les trackers (franche) s'il est plus ancien.
 * Jamais le jour où l'addon l'a remarqué : Sacrifice, en VF sur Netflix le 16 octobre, n'avait été relu que le 13 novembre.
 */
export function vffAbonnement(releases, lu, today) {
  const prouves = [releaseDates(releases || [], [4], ["FR"]).sort()[0], lu && lu.franche && lu.vffDepuis].filter((d) => d && d <= today);
  return prouves.sort()[0] || "";
}

/**
 * Un film récent que Torrentio n'a pas pu lire, sans aucun avis (pasLu) : sans preuve de VF, la date américaine ne suffit plus
 * (Games We Play, le 2 janvier 2027 : « Dispo depuis le 4 déc. », jamais lu, sans VF ; 7 films récents lus sur 10 n'en ont
 * pas). Compté comme des sources sans VF, sauf un film français (sa VO) ou sur une plateforme en France : les dates.
 */
export const sansPreuve = (lu, langue, plateforme) => (lu && lu.pasLu && (langue === "fr" || plateforme) ? undefined : lu);

/**
 * Les sources lues, en VF si le film est en abonnement sur une plateforme qui le double (abonnementVf) : la VFF, sans
 * doute VFQ (My Best Friend sur Netflix, « VFQ possible » le 4 novembre 2026 d'après une réponse gardée).
 * auCinema (seulementAuCinema) : pas de VF, quoi que disent les sources.
 */
export const avecAbonnement = (lu, abonnement, langue = null, auCinema = false) => {
  if (lu && auCinema && !abonnement) return { vf: false, sources: lu.sources };
  if (langue === "fr") lu = vfDuFrancais(lu);
  if (!lu || !abonnement) return lu;
  const { vfqPossible, vffImpossible, vffLe, vffVers, quebec, ...reste } = lu;
  return { ...reste, vf: true };
};

/**
 * Film en français : sa VO est la VF. Une vraie sortie chez Torrentio (tor : son nombre de sources, les copies filmées
 * en salle déjà écartées) le rend regardable, même sans « FRENCH » dans les noms (La Gradiva, le 27 novembre 2026 : « La
 * Gradiva 2026 1080p HC WEB-DL », sortie d'une plateforme étrangère ; la fiche disait « Dispo vers le 21 févr. »). Ni
 * VFQ ni date de VFF à attendre. Pas d'après le seul avis de Lumio : son « aucun résultat » compte une source. Ni quand
 * elles sont toutes doublées dans une autre langue (etranger : Les Misérables au cinéma, deux fichiers en russe, le 6
 * décembre 2026). La même règle que les affiches (affiches/lib/qualite.js).
 */
function vfDuFrancais(lu) {
  if (!lu || !(lu.tor > 0) || lu.etranger) return lu;
  const { vfqPossible, vffImpossible, vffLe, vffVers, quebec, ...reste } = lu;
  return { ...reste, vf: true };
}

/**
 * Les sources lues n'ont pas la VF : des sources en VO seulement, ou aucune source (rien de publié, pas de VF non
 * plus : 空枪, N°4 des Tendances le 25 octobre 2026, « Dispo depuis le 23 oct. » sans une seule source).
 */
export const sansVf = (lu) => !!lu && !lu.vf;

/**
 * Titre récent sans numéro IMDb, sur aucune plateforme en France qui l'a en VF : les addons de sources cherchent par
 * ce numéro, il n'y a donc rien à lancer. Compté comme des sources lues et vides ; avant, la date de TMDB décidait seule (la soirée
 * « Avengers: Doomsday World Premiere », le 26 décembre 2026 : « Dispo depuis le 14 déc. », aucune source). Même règle
 * que les affiches (affiches/lib/statut.js) et que les Tendances (sansImdb).
 */
export const sansNumeroImdb = (imdb, plateforme) => (imdb || plateforme ? null : { vf: false, sources: 0 });

/**
 * Regardable chez soi en VF aujourd'hui (la règle des affiches, affiches/lib/statut.js) : des sources VF (même avant la
 * date), sinon la date de dispoChezSoi passée — le fichier américain est sorti —, sauf si ses sources n'ont pas la VF
 * ou s'il n'en a aucune (rien de publié : pas de VF non plus) ; sans sources lues (vieux film, service muet), la date
 * dit vrai. Sources pas lues : une plateforme en France (en VF, vfSurPlateforme) suffit, même avant la date.
 * lu = { vf, sources } des sources (ou rien), plateformeFr = vfSurPlateforme, vod = estimationDe (voir dispoChezSoi).
 */
export function enVfChezSoi(releases, langue, today, lu, plateformeFr = false, vod = null) {
  if (lu && lu.vf) return true;
  const { date } = dispoChezSoi(releases, langue, vod);
  // Sources lues sans VF : en VO, ou aucune (空枪, N°4 des Tendances le 25 octobre 2026, « Dispo depuis le 23 oct. »).
  if (date && date <= today) return !lu;
  return !lu && !!plateformeFr;
}
