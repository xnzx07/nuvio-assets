/**
 * Qualité d'un titre (4K, puis DV ou HDR), lue dans les noms des flux de Torrentio, comme le fait
 * un addon de sources. Seulement la 4K : en dessous, pas de badge. Un échec ou un délai dépassé
 * donne null, et l'affiche part sans badge plutôt qu'avec un badge faux.
 * Sur Vercel, elle passe par le relais /qualite/… du service, gardé un jour par le cache de Vercel :
 * ce qu'une instance a lu sert à toutes les autres (même badge partout, donc même ETag).
 */
import { enteteRelais } from "./relais.js";
import { tmdbGet, abonnementVf } from "./tmdb.js";

export const TORRENTIO = "https://torrentio.strem.fun";
const DELAI_MS = 2500;
// Un jour : la VF lue dans les sources (statut des affiches) arrive vite après la sortie.
const GARDE_MS = 86400 * 1000, GARDE_ECHEC_MS = 3600 * 1000;
/**
 * Un film récent qui attend sa VFF (vffImpossible, ou une VFQ en vue : avecDatesVff) : sa réponse ne vaut que 3 heures, ici
 * comme au CDN. Un jour entier, la VFF de Scrooge, sortie le 27 décembre 2026, n'aurait été vue que le lendemain.
 */
export const GARDE_ATTENTE_S = 3 * 3600;
export const attendSaVff = (q) => !!q && !q.vff && !!(q.vffImpossible || q.quebec);
// assez grande pour tout le stock (~10 000 titres) : rien n'est recalculé chaque nuit faute de place
export const MAX_MEMO = Number(process.env.MEMO_MAX) || 60000;

let memo = new Map();
// Secours quand le relais ne répond pas (serveur des affiches : la qualité lue par la machine GitHub, chaque nuit, dans
// la base) : video → qualité ou null. Posé par serveur.js ; sans lui, rien.
let secours = null;
export const definirSecours = (f) => { secours = f; };   // "movie/tt…" ou "series/tt…:saison:1" → { promesse, until }
export function resetMemo() { memo = new Map(); avisMemo = new Map(); menage = null; }
export const tailleMemo = () => memo.size;

const UHD = /\b(2160p|4k|uhd)\b/i;
const DV = /\b(dv|dovi|dolby ?vision)\b/i;
const HDR = /\bhdr(10\+?)?(?=\W|$)/i;
const HDR10P = /\bhdr10(\+|plus)(?=\W|$)/i;
const FHD = /\b1080p\b/i;
const ATMOS = /\batmos\b/i;
// VF dans le nom d'un flux : TRUEFRENCH, FRENCH, VFF…, ou « Multi Audio » avec le drapeau français. Les drapeaux
// seuls ne comptent pas : une sortie WEB-DL en affiche quinze, surtout pour ses sous-titres.
// Seule la VF de France compte (choix de la personne) : un flux québécois (VFQ, QUÉBEC) n'est pas de la VF, sauf s'il
// porte aussi une VF de France (MULTi.VFF.VFQ, TRUEFRENCH). Comme StreamFusion, réglé pour écarter la VFQ.
const VF = /\b(TRUEFRENCH|FRENCH|VFF|VFI|VF2|VOF)\b|\bMULTI\b.*\bVF\b|Multi Audio.*🇫🇷/i;
// « FRENCH.CA », « MULTi.CA » : la version du Canada, une VFQ aussi.
const VFQ = /\b(VFQ|QU[EÉ]BEC|QU[EÉ]B[EÉ]COIS)\b|\b(FRENCH|MULTI)[ ._-]CA\b/i;
const VF_FRANCE = /\b(TRUEFRENCH|VFF|VFI|VF2)\b/i;
// Plus aucun groupe cru sur parole pour un « FRENCH » seul (2026-11-07) : SUPPLY, qui écrit d'habitude « CA » pour la
// VFQ, a sorti Leviticus en « MULTi.FRENCH » avec une piste fr-CA (VFQ, vue dans le lecteur). Seuls TRUEFRENCH, VFF,
// VFI, VF2 prouvent une VF de France.
const vffSure = (t) => VF_FRANCE.test(t);
// Doublage fait par une IA (« MULTi.AI ») : pas une VF.
const IA = /\bMULTI[ ._-]?AI\b/i;
const enVf = (t) => VF.test(t) && !IA.test(t) && !(VFQ.test(t) && !VF_FRANCE.test(t));
// Langue (badge « Langue » des affiches) : un flux VF qui porte aussi MULTI (ou « Multi Audio ») a la VF et la VO ;
// sans VF, des sous-titres français (VOSTFR, SUBFRENCH) ; sinon de la VO seulement.
const MULTI = /\bMULTI\b|Multi Audio/i;
const VOSTFR = /\b(VOSTFR|SUBFRENCH)\b/i;
// Filmé dans une salle de cinéma (CAM, TS, TC) : ce n'est pas une sortie, le film n'est pas dispo pour autant (Tombé du
// ciel, au cinéma : quatre « FRENCH CAM » chez Torrentio, la fiche disait « Déjà dispo »). Ces flux ne comptent pour
// rien : ni VF, ni langue, ni qualité. La qualité que Torrentio met dans le nom (« Torrentio CAM », « TeleSync »), ou le
// mot après l'année dans le nom du fichier (pas avant : le film « Cam » de 2018 en sortie WEB reste un vrai flux).
const SALLE_NOM = /\b(CAM|TeleSync|TeleCine)\b/i;
const SALLE_FICHIER = /\b(19|20)\d{2}\b.*\b(HD-?CAM|CAM-?RIP|CAM|HD-?TS|TELESYNC|TS|HD-?TC|TELECINE|TC)\b/i;
// Sous-titres incrustés dans l'image, impossibles à enlever (« HC », « HARDSUB ») : souvent la sortie d'une plateforme
// étrangère (La Gradiva, film français, le 27 novembre 2026 : « La.Gradiva.2026.1080p.HC.WEB-DL »).
const INCRUSTE = /\b(HC|HARD[ ._-]?SUBS?|HARD[ ._-]?SUBBED|HARDCODED|HC[ ._-]?SUBS?)\b/i;
export const sousTitresIncrustes = (t) => INCRUSTE.test(t);
// Doublé dans une autre langue : des drapeaux sans 🇫🇷, ou un titre en cyrillique, sans rien qui dise le français. Pour un
// film français, ce n'est pas sa VO (Les Misérables au cinéma, le 6 décembre 2026 : deux fichiers en russe seulement).
const AUTRE_LANGUE = /[\u{1F1E6}-\u{1F1FF}]{2}|\p{Script=Cyrillic}/u;
const doubleAilleurs = (t) => AUTRE_LANGUE.test(t) && !/🇫🇷/u.test(t) && !enVf(t) && !/\bOriginal[ ._-]*(Fra|Fre)/i.test(t);
const incrustees = (tous) => {
  const fr = tous.filter((t) => /🇫🇷/u.test(t) || enVf(t));
  const base = fr.length ? fr : tous;
  return base.length > 0 && base.every(sousTitresIncrustes);
};
export const filmeEnSalle = (s) => SALLE_NOM.test(s.name || "") || SALLE_FICHIER.test(`${s.title || ""} ${s.description || ""}`);

/** La meilleure langue des flux pour un Français : "multi", "vf", "vostfr", "vo", ou null sans aucun flux. */
function langueDe(tous) {
  if (!tous.length) return null;
  const vf = tous.filter(enVf);
  if (vf.some((t) => MULTI.test(t))) return "multi";
  if (vf.length) return "vf";
  return tous.some((t) => VOSTFR.test(t)) ? "vostfr" : "vo";
}

/** La qualité de flux en abrégé, comme l'avis VF de l'addon : { u: 4K, x: « DV » ou « HDR », p: HDR10+, f: 1080p, a: Atmos }. */
function qualiteCourte(textes) {
  const uhd = textes.filter((t) => UHD.test(t));
  return { u: uhd.length ? 1 : 0, x: uhd.some((t) => DV.test(t)) ? "DV" : uhd.some((t) => HDR.test(t)) ? "HDR" : null,
    p: uhd.some((t) => HDR10P.test(t)) ? 1 : 0, f: textes.some((t) => FHD.test(t)) ? 1 : 0, a: textes.some((t) => ATMOS.test(t)) ? 1 : 0 };
}

/**
 * { uhd, extra, fhd, hdr10p, atmos, vf, sources, langue } d'après une liste de flux Stremio ({ name, title }). DV, HDR
 * et HDR10+ comptent seulement en 4K ; fhd = un flux 1080p ; atmos = un flux Dolby Atmos, en toute résolution ;
 * langue : la meilleure (langueDe), « multi » ou « vf » exactement quand vf est vrai.
 * Et vff, vfq quand la VF est sûre (un fichier TRUEFRENCH, VFF, VFI, VF2) : vfq = la qualité des seules sources VF.
 * L'addon ne demande alors pas l'avis de Lumio ni de StreamFusion (le compte AllDebrid de la personne).
 * Et vfqDoute quand une VFQ est en vue sans rien de sûr pour la France : les autres flux « FRENCH », « MULTI » sont
 * peut-être la même VFQ renommée (Torrent9), et Lumio ou StreamFusion la prendraient pour de la VF même sans eux
 * (L'Invitation, en « MULTi.CA » seulement). Les dates de sortie le disent (avecDatesVff).
 * Et etranger quand toutes les sources sont doublées dans une autre langue (doubleAilleurs) : voir vfDuFrancais.
 */
export function parseQuality(streams) {
  const tous = (streams || []).filter((s) => !filmeEnSalle(s)).map((s) => `${s.name || ""} ${s.title || ""}`);
  const uhd = tous.filter((t) => UHD.test(t));
  const extra = uhd.some((t) => DV.test(t)) ? "DV" : uhd.some((t) => HDR.test(t)) ? "HDR" : null;
  const vff = tous.some(vffSure);
  const vf = tous.some(enVf);
  return { uhd: uhd.length > 0, extra, fhd: tous.some((t) => FHD.test(t)), hdr10p: uhd.some((t) => HDR10P.test(t)), atmos: tous.some((t) => ATMOS.test(t)),
    vf, sources: tous.length, langue: langueDe(tous), ...(vff ? { vff: true, vfq: qualiteCourte(tous.filter(enVf)) } : {}),
    ...(!vff && tous.some((t) => VFQ.test(t)) ? { vfqDoute: true } : {}),
    // les sources en français (drapeau 🇫🇷 ou VF dans le nom ; sinon toutes) ont toutes des sous-titres incrustés : à dire
    // (affiche, fiche). La Gradiva : les fichiers français « HC », les autres en russe.
    ...(incrustees(tous) ? { incruste: true } : {}),
    ...(tous.length && tous.every(doubleAilleurs) ? { etranger: true } : {}) };
}

/**
 * Film en français : sa VO est la VF. Une vraie sortie dans les sources (les copies filmées en salle sont déjà écartées)
 * le rend regardable, même sans « FRENCH » dans les noms (La Gradiva, le 27 novembre 2026 : « La Gradiva 2026 1080p HC
 * WEB-DL », sortie d'une plateforme étrangère, sous-titres incrustés ; disait « Dispo vers le 21 févr. »). Ni VFQ ni
 * date de VFF à attendre. Pas quand elles sont toutes doublées dans une autre langue (etranger). La même règle que
 * l'addon (worker/index.js, vfDuFrancais).
 */
export function vfDuFrancais(q) {
  if (!q || !(q.sources > 0) || q.etranger) return q;
  const { vfqPossible, vffImpossible, vffLe, vffVers, quebec, vfqDoute, ...reste } = q;
  return { ...reste, vf: true, langue: q.langue === "multi" ? "multi" : "vf" };
}

/**
 * Une VFF peut-elle être dans les sources d'un film ? Elles viennent du fichier américain (sortie numérique aux
 * États-Unis) : sa piste française n'est une VFF que si le doublage pour la France existait déjà, le film sorti en France
 * avant (Verity : en salle le 30 sept., en numérique aux États-Unis le 27 oct., TRUEFRENCH) ; sinon c'est la VFQ (Hope :
 * le 13 oct. aux États-Unis, le 28 en France ; By Any Means : jamais en France). La VFF arrive alors avec la sortie
 * numérique française. Film français : toujours. releases : release_dates de TMDB ; today : AAAA-MM-JJ.
 */
export function vffPossible(releases, langue, today) {
  if (langue === "fr") return true;
  const dates = (types, pays) => (releases || []).filter((r) => r.iso_3166_1 === pays).flatMap((r) => r.release_dates || [])
    .filter((r) => types.includes(r.type)).map((r) => (r.release_date || "").slice(0, 10)).filter(Boolean).sort();
  // Numérique seulement (type 4) : un DVD/Blu-ray (5) ou un passage télé (6) en France ne met pas la VFF dans les
  // fichiers du store américain (Runner : physique en France le 17 nov., que du MULTi.LAT ensuite, marqué dispo à tort).
  const frNumerique = dates([4], "FR")[0];
  if (frNumerique && frNumerique <= today) return true;
  // Sortie en salle en France avant le fichier américain : ne suffit plus (2026-11-06). Le fichier du store américain
  // porte souvent la VFQ même quand une VFF existe pour les salles (Primetime, Your Mother Your Mother Your Mother : en
  // salle en France avant, VFQ seulement). Sans preuve dans les noms (TRUEFRENCH, VFF… : vff, comme Verity et The Dog
  // Stars), la VFF n'est sûre qu'avec la sortie numérique française ; avant, c'est le doute (affiche coupée en deux).
  // Pas de sortie numérique américaine du tout : les sources ne viennent pas d'un store américain.
  const fr = dates([2, 3, 4, 5, 6], "FR")[0];
  if (!fr || fr > today) return false;
  return !dates([4], "US")[0];
}

/** La prochaine sortie numérique en France, annoncée (AAAA-MM-JJ) : la VFF arrive avec elle. Sinon null. */
export function prochaineVff(releases, today) {
  return (releases || []).filter((r) => r.iso_3166_1 === "FR").flatMap((r) => r.release_dates || [])
    .filter((r) => [4].includes(r.type)).map((r) => (r.release_date || "").slice(0, 10)).filter((d) => d > today).sort()[0] || null;
}

/**
 * Sans sortie numérique française annoncée : l'estimation de la chronologie des médias, la vidéo à la demande 4 mois
 * après la salle en France (Primetime, en salle le 23 septembre 2026 : vers le 23 janvier 2027). Seulement à venir ;
 * sinon null.
 */
export function vffEstimee(releases, today) {
  const salle = (releases || []).filter((r) => r.iso_3166_1 === "FR").flatMap((r) => r.release_dates || [])
    .filter((r) => [2, 3].includes(r.type)).map((r) => (r.release_date || "").slice(0, 10)).filter(Boolean).sort()[0];
  if (!salle) return null;
  const d = new Date(`${salle}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 4);
  const le = d.toISOString().slice(0, 10);
  return le > today ? le : null;
}

// Sortie numérique le même jour dans au moins ce nombre de pays : une plateforme mondiale, doublée, même si TMDB ne la
// liste pas encore en France (Colisión : 10 pays, Runner : 2).
const PAYS_MONDIALE = 8;
function sortieMondiale(releases) {
  const parJour = new Map();
  for (const r of releases || []) for (const x of r.release_dates || []) {
    if (x.type !== 4) continue;
    const j = (x.release_date || "").slice(0, 10);
    parJour.set(j, (parJour.get(j) || new Set()).add(r.iso_3166_1));
  }
  return [...parJour.values()].some((p) => p.size >= PAYS_MONDIALE);
}
const ilYaUnAn = (today) => new Date(Date.parse(today) - 365 * 86400000).toISOString().slice(0, 10);
export const filmRecent = (releases, today) => {
  const d = (releases || []).flatMap((r) => r.release_dates || []).filter((r) => [2, 3, 4, 5, 6].includes(r.type)).map((r) => (r.release_date || "").slice(0, 10)).filter(Boolean).sort()[0];
  return !d || d >= ilYaUnAn(today);
};

/**
 * Le doute VFF ou VFQ d'un film récent, tranché par ses dates (vffPossible, TMDB lu par son identifiant IMDb). Pas pour
 * une VF sûre (vff), un film français, en abonnement sur une plateforme en France qui le double, ou sorti partout le
 * même jour.
 * - quebec + vfqPossible : une VFQ en vue, que les dates disent oui ou non : le film se regarde au moins en VFQ, vf true,
 *   l'affiche est coupée en deux (choix de la personne le 2026-11-04 : Hope, L'île des souvenirs ; avant, Hope était
 *   gris et L'île en couleur). quebec : ni Lumio ni StreamFusion, qui la prennent pour de la VF.
 * - vfqPossible seul : seulement « FRENCH » alors que les dates disent non (Torrent9 renomme tout). L'affiche est coupée
 *   en deux.
 * - vffImpossible : pas de VFF possible et pas de VFQ en vue. L'avis de Lumio ou StreamFusion est encore utile : « non »,
 *   pas de VF (Runner, en MULTi.LAT, sans français) ; « oui », le doute, car ils ne distinguent pas la VFQ (Citizen
 *   Vigilante, rien chez Torrentio). Voir avecAvisDoute.
 * Et vffLe : la sortie numérique française annoncée, si la VFF n'est pas encore possible. TMDB pas lu, sans aucune date,
 * ou une série (imdb null) : rien ne change.
 */
export async function avecDatesVff(env, imdb, q, fetchImpl = fetch, today = new Date().toISOString().slice(0, 10)) {
  if (!q || q.vff) return q;
  const { vfqDoute, ...reste } = q;
  // Sans clé TMDB (la machine GitHub en secours) : les noms seuls, comme avant.
  if (!imdb || !env.TMDB_API_KEY) return reste;
  let d = null;
  // frais : comme lib/tmdb.js, le CDN de TMDB garde pour la clé du service une copie d'avant les dernières dates (Coyote vs.
  // Acme, numérique en France le 22 octobre : classé en VFQ le 1er novembre, faute de voir cette date).
  try { d = await tmdbGet(env, `/movie/${imdb}`, { append_to_response: "release_dates,watch/providers,keywords", frais: new Date().toISOString().slice(0, 13) }, fetchImpl); } catch { return reste; }
  const dates = d && d.release_dates && d.release_dates.results;
  if (!d || !dates || !dates.length || d.original_language === "fr" || !filmRecent(dates, today) || abonnementVf(d) || sortieMondiale(dates)) return reste;
  const possible = vffPossible(dates, d.original_language, today), le = prochaineVff(dates, today);
  const estimee = le ? null : vffEstimee(dates, today);
  const avecDate = le ? { vffLe: le } : estimee ? { vffLe: estimee, vffVers: true } : {};
  // Une VFQ en vue : le fichier américain porte la VFQ, la VFF n'y est pas encore, même si le doublage existe (Primetime :
  // en salle en France avant sa sortie numérique américaine, et pourtant en VFQ seulement). La date de la VFF dessous.
  if (vfqDoute) {
    const enVf = reste.langue === "vf" || reste.langue === "multi";
    return { ...reste, vf: true, langue: enVf ? reste.langue : "vf", quebec: true, vfqPossible: true, ...avecDate };
  }
  if (possible) return reste;
  return { ...reste, vffImpossible: true, ...(reste.vf ? { vfqPossible: true } : {}), ...avecDate };
}

/** La qualité une fois l'avis appliqué (vf à jour) : avec vffImpossible, un « oui » est le doute, un « non » le lève. */
export function avecAvisDoute(q) {
  if (!q || !q.vffImpossible) return q;
  const { vfqPossible, ...reste } = q;
  return reste.vf ? { ...reste, vfqPossible: true } : reste;
}
/**
 * Le doute d'après les dates seules (faits de lib/tmdb.js), pour un film en VF sans preuve : la même règle qu'avecDatesVff,
 * mais sans Torrentio. En panne, il laissait l'avis de Lumio seul, qui prend la VFQ pour de la VF (Primetime, le 27
 * décembre 2026 : en couleur, sans « VFQ possible »).
 */
export function douteDesDates(q, faits, today) {
  if (!q || !q.vf || q.vff || q.vfqPossible || faits.type === "series" || faits.originalLanguage === "fr" || faits.abonnementVf) return q;
  const dates = faits.releases || [];
  if (!dates.length || !filmRecent(dates, today) || sortieMondiale(dates) || vffPossible(dates, faits.originalLanguage, today)) return q;
  const le = prochaineVff(dates, today), estimee = le ? null : vffEstimee(dates, today);
  return { ...q, vfqPossible: true, ...(le ? { vffLe: le } : estimee ? { vffLe: estimee, vffVers: true } : {}) };
}
const LANGUES = ["multi", "vf", "vostfr", "vo"];

/**
 * Le serveur des affiches lit Torrentio pour tout le monde depuis une seule adresse (menagerTorrentio, posé par serveur.js) :
 * une demande tous les `ecartMs`, ses lectures gardées sur le disque, et dix minutes sans rien demander après un refus
 * (403, 429), le double à chaque refus de suite, une heure au plus. Et PAR_HEURE demandes au plus : le 2 janvier 2027, 5 000
 * demandes entre 0 h et 8 h, dont 2 700 vieux titres, et plus rien accepté du reste de la journée (Games We Play, jamais lu,
 * dit « dispo »). Dans l'heure, les vieux titres ont VIEUX_PAR_HEURE places, lus ou non avant, et les dernières (au-delà de
 * RELUS_PAR_HEURE) sont gardées aux titres récents jamais lus. Ailleurs (la lecture de nuit chez GitHub, les essais) : rien de tout cela, un refus ne coûte que son titre.
 */
const PAUSE_REFUS_MS = 600 * 1000, FILE_MAX_MS = 60 * 1000;
const PAUSE_MAX_MS = 3600 * 1000, PAR_HEURE = 120, RELUS_PAR_HEURE = 90, VIEUX_PAR_HEURE = 25;
let menage = null, refusJusqua = 0, prochaine = 0, refusDeSuite = 0, lusDansLHeure = [];
export const menagerTorrentio = (reglage) => { menage = reglage; refusJusqua = 0; prochaine = 0; refusDeSuite = 0; lusDansLHeure = []; };
/** Une place pour ce titre dans l'heure (prise si oui). dejaLu : il a une lecture d'avant, qui peut servir. */
function placeDansLHeure(vieux, dejaLu) {
  const t = Date.now(), total = menage.parHeure ?? PAR_HEURE;
  lusDansLHeure = lusDansLHeure.filter((x) => t - x.t < 3600 * 1000);
  if (lusDansLHeure.length >= (vieux || dejaLu ? Math.min(total, menage.relusParHeure ?? RELUS_PAR_HEURE) : total)) return false;
  if (vieux && lusDansLHeure.filter((x) => x.vieux).length >= (menage.vieuxParHeure ?? VIEUX_PAR_HEURE)) return false;
  lusDansLHeure.push({ t, vieux });
  return true;
}
/** Un titre que ses dates disent récent (affiche.js) : relu toutes les 3 à 12 heures, jamais compté parmi les vieux. */
export function noterRecent(type, imdbId, lastSeason) {
  if (!menage || !imdbId) return;
  const video = type === "series" ? `series/${imdbId}:${lastSeason || 1}:1` : `movie/${imdbId}`;
  if (menage.disque.noterRecent(video)) memo.delete(video);
}
/** Attend son tour ; faux si Torrentio vient de refuser, ou si la file est trop longue. */
async function sonTour() {
  const t = Date.now(), a = Math.max(t, prochaine);
  if (t < refusJusqua || a - t > FILE_MAX_MS) return false;
  prochaine = a + menage.ecartMs;
  if (a > t) await new Promise((ok) => setTimeout(ok, a - t));
  return Date.now() >= refusJusqua;
}

/** Attente avant de se rabattre sur la lecture d'avant : le relais, lui, abandonne après 3 s (lireRelais). */
const ATTENTE_ANCIENNE_MS = 1800;
/**
 * Qualité lue directement chez Torrentio pour une vidéo (« movie/tt… », « series/tt…:3:1 ») ; null si échec. Sur le serveur,
 * un refus, un retard ou une liste vide rendent la dernière lecture gardée, marquée ancien (redemandée peu après) : un film
 * déjà vu dispo le reste (I Play Rocky, en VFQ, le 28 décembre 2026).
 */
export async function lireTorrentio(video, fetchImpl = fetch) {
  if (!menage) return demanderTorrentio(video, fetchImpl);
  const gardee = menage.disque.lire(video);
  if (gardee) return gardee;
  const avant = menage.disque.ancienne(video);
  // L'heure est pleine : la dernière lecture ; d'un vieux titre, sans « ancien » (elle vaut la journée) ; d'un récent, avec
  // (redemandée peu après). Jamais lu : rien pour l'instant.
  const vieux = !menage.disque.estRecent(video);
  if (Date.now() >= refusJusqua && !placeDansLHeure(vieux, !!avant)) return avant && !vieux ? { ...avant, ancien: true } : avant;
  const lue = sonTour().then((ok) => (ok ? demanderTorrentio(video, fetchImpl, avant) : null));
  if (!avant) return lue;
  let timer;
  const delai = new Promise((ok) => { timer = setTimeout(() => ok(null), ATTENTE_ANCIENNE_MS); });
  return (await Promise.race([lue, delai]).finally(() => clearTimeout(timer))) || { ...avant, ancien: true };
}
async function demanderTorrentio(video, fetchImpl, avant = null) {
  try {
    // Les flux en français d'abord : sinon, pour un titre très partagé, ils passent après ceux que Torrentio renvoie.
    const res = await fetchImpl(`${TORRENTIO}/language=french/stream/${video}.json`, { signal: AbortSignal.timeout(DELAI_MS) });
    if (menage && (res.status === 403 || res.status === 429)) {
      // Les demandes déjà parties et refusées ensemble ne comptent qu'une fois.
      if (Date.now() >= refusJusqua) refusJusqua = Date.now() + Math.min(PAUSE_MAX_MS, PAUSE_REFUS_MS * 2 ** refusDeSuite++);
    } else if (res.ok) refusDeSuite = 0;
    if (!res.ok) { console.warn(`Torrentio ${res.status} pour ${video}`); return null; }
    const d = await res.json(), q = parseQuality(d && d.streams);
    if (avant && avant.sources > 0 && !q.sources) return null;   // plus rien d'un coup : une panne, pas une disparition
    if (menage && q) menage.disque.ecrire(video, q);
    return q;
  } catch (e) { console.warn(`Torrentio injoignable pour ${video} : ${e && e.message}`); return null; }
}

async function lireRelais(relais, video, fetchImpl, cle, sf = false) {
  try {
    // ?v=3 : avec la VF des sources ; les réponses d'avant restent au CDN sous leurs anciennes adresses. &sf=1 : un
    // titre récent, dont le relais demande aussi la VF à StreamFusion (api/qualite.js) : plus lent la première fois.
    const res = await fetchImpl(`${relais}/qualite/${video}.json?v=3${sf ? "&sf=1" : ""}`, { headers: enteteRelais(cle), signal: AbortSignal.timeout(DELAI_MS + 500 + (sf ? SF_ATTENTE_MS : 0)) });
    if (!res.ok) return null;
    const d = await res.json();
    // Réponse gardée au CDN avant la qualité v2 : sans fhd, hdr10p ni atmos (lus false). { erreur: true } (Torrentio
    // en panne) : null. Sans langue (réponse d'avant le badge Langue) : langue inconnue, pas de badge. Pas de ?v=4
    // pour elle : chaque mise en ligne vide déjà le CDN, et le relais ne garde une réponse qu'un jour.
    return d && typeof d.uhd === "boolean"
      ? { uhd: d.uhd, extra: d.extra === "DV" || d.extra === "HDR" ? d.extra : null, fhd: d.fhd === true, hdr10p: d.hdr10p === true, atmos: d.atmos === true,
        vf: typeof d.vf === "boolean" ? d.vf : null, sources: Number.isInteger(d.sources) ? d.sources : null, langue: LANGUES.includes(d.langue) ? d.langue : null,
        ...(d.vff === true && d.vfq && typeof d.vfq === "object" ? { vff: true, vfq: d.vfq } : {}), ...(d.quebec === true ? { quebec: true } : {}),
        ...(d.vfqPossible === true ? { vfqPossible: true } : {}), ...(d.vffImpossible === true ? { vffImpossible: true } : {}),
        ...(/^\d{4}-\d{2}-\d{2}$/.test(d.vffLe || "") ? { vffLe: d.vffLe } : {}), ...(d.incruste === true ? { incruste: true } : {}), ...(d.etranger === true ? { etranger: true } : {}), ...(d.ancien === true ? { ancien: true } : {}) }
      : null;
  } catch { return null; }
}

/**
 * Qualité d'un film, ou d'une série (premier épisode de sa dernière saison) ; null si inconnue.
 * relais : adresse du service (sur Vercel) pour passer par son cache partagé ; sans relais, Torrentio directement.
 * cle : RELAIS_KEY, envoyée au relais (lib/relais.js). sf : titre récent, la VF vient aussi de StreamFusion (relais).
 */
export async function qualityOf(type, imdbId, lastSeason, fetchImpl = fetch, relais = null, cle = null, sf = false) {
  if (!imdbId) return null;
  const video = type === "series" ? `series/${imdbId}:${lastSeason || 1}:1` : `movie/${imdbId}`;
  const memoCle = relais && sf ? video + "#sf" : video;
  const now = Date.now(), hit = memo.get(memoCle);
  if (hit && now < hit.until) return hit.promesse;
  const lue = relais ? lireRelais(relais, video, fetchImpl, cle, sf) : lireTorrentio(video, fetchImpl);
  const entry = { promesse: secours ? lue.then((q) => q || secours(video).catch(() => null)) : lue, until: now + GARDE_MS };
  memo.delete(memoCle);
  memo.set(memoCle, entry);
  // Mémoire plafonnée : les entrées les plus anciennes sortent (une Map garde l'ordre d'arrivée).
  while (memo.size > MAX_MEMO) memo.delete(memo.keys().next().value);
  // Serveur des affiches : un titre sauté (file, pause) est redemandé dès la fin de la pause, sans rien coûter d'ici là.
  // De même pour une lecture d'avant, ou de secours (ancien) : gardée un jour, elle cachait la suivante.
  entry.promesse.then((q) => { if (!q || q.ancien) entry.until = Date.now() + (menage ? PAUSE_REFUS_MS : GARDE_ECHEC_MS); else if (attendSaVff(q)) entry.until = Date.now() + GARDE_ATTENTE_S * 1000; });
  return entry.promesse;
}

/**
 * La qualité d'un film « tt… », demandée pendant que TMDB répond (150 à 400 ms de gagnés sur un premier dessin). Pas pour
 * un film récent (numéro IMDb haut) : il se lit avec StreamFusion (sf), sous une autre adresse.
 */
const TT_RECENT = 30000000;
export function preparerQualite(imdbId, fetchImpl, relais, cle) {
  if (Number(imdbId.slice(2)) < TT_RECENT) qualityOf("movie", imdbId, null, fetchImpl, relais, cle).catch(() => {});
}

/**
 * Qualité déjà connue seulement : la mémoire de l'instance, sinon le relais sans clé (une réponse déjà au CDN passe,
 * une adresse nouvelle est refusée). Jamais Torrentio, et rien n'est gardé en mémoire : un « inconnu » lu ainsi ne
 * doit pas répondre plus tard à la place d'une vraie lecture avec la clé.
 */
export async function qualiteConnue(type, imdbId, lastSeason, fetchImpl = fetch, relais, sf = false) {
  if (!imdbId || !relais) return null;
  const video = type === "series" ? `series/${imdbId}:${lastSeason || 1}:1` : `movie/${imdbId}`;
  const hit = memo.get(sf ? video + "#sf" : video);
  if (hit && Date.now() < hit.until) return hit.promesse;
  return lireRelais(relais, video, fetchImpl, null, sf);
}

/**
 * La qualité de Torrentio corrigée par l'avis de StreamFusion ({ vf, sources, qualite? }, lu par l'addon : il lit les
 * sites français et écarte la VFQ) : la VF et la langue suivent StreamFusion ; 4K, DV, HDR… ceux de ses sources VF
 * s'il en a, sinon ceux de Torrentio. Sans avis, ou de la VFQ seulement chez Torrentio (quebec) : Torrentio tel quel,
 * sauf une VFF prouvée par les noms de l'avis (vff).
 */
export function avecStreamFusion(t, avis) {
  if (!avis || typeof avis.vf !== "boolean" || (t && t.quebec && !avis.vff)) return t;
  const base = t || { uhd: false, extra: null, fhd: false, hdr10p: false, atmos: false, vf: false, sources: 0, langue: null };
  const q = avis.qualite || null;
  const qualite = q ? { uhd: q.u === 1, extra: q.x === "DV" || q.x === "HDR" ? q.x : null, hdr10p: q.p === 1, fhd: q.f === 1, atmos: q.a === 1 } : {};
  const enVf = base.langue === "vf" || base.langue === "multi";
  const langue = avis.vf ? (enVf ? base.langue : "vf") : (enVf ? "vo" : base.langue);
  const lu = { ...base, ...qualite, vf: avis.vf, sources: Math.max(base.sources || 0, avis.sources || 0, 1), langue };
  return avis.vff ? vffProuvee({ ...lu, ...(avis.franche ? { franche: true } : {}) }) : avecAvisDoute(lu);
}

/**
 * La VFF prouvée par les noms des fichiers de Lumio ou StreamFusion (avis.vff : TRUEFRENCH, VFF, VF2…) : plus de doute,
 * ni VFQ en vue (quebec), ni date de VFF à attendre (Resident Evil, le 11 novembre 2026 : un « MULTi.VFQ » chez
 * Torrentio, huit fichiers TRUEFRENCH, VFF ou VF2 chez Lumio).
 */
export function vffProuvee(q) {
  if (!q) return q;
  const { vfqPossible, vffImpossible, vffLe, vffVers, quebec, vfqDoute, ...reste } = q;
  return { ...reste, vf: true, vff: true };
}

/** Attente de StreamFusion (lu par l'addon), en plus de celle de Torrentio. */
export const SF_ATTENTE_MS = 9000;

/** La qualité des sources VF d'un avis ({ u, x, p, f, a }) en champs de qualité, ou null. */
export const qualiteDeQ = (q) => (q && typeof q === "object"
  ? { uhd: q.u === 1, extra: q.x === "DV" || q.x === "HDR" ? q.x : null, hdr10p: q.p === 1, fhd: q.f === 1, atmos: q.a === 1 } : null);

/**
 * L'avis VF du jour de l'addon pour une vidéo récente (« movie/tt… », « series/tt…:S:1 ») : /sf/…, avec RELAIS_KEY
 * (Lumio, qui lit la langue dans le fichier, sinon StreamFusion ; gardé par l'addon : « pas de VF » 3 heures). Le même
 * que celui des rangées et des fiches. { vf, sources, qualite? }, ou null (pas d'avis : plafond, panne). Gardé ici
 * 3 heures ; « pas de VF » une heure seulement : les fiches et les rangées mettent à jour l'avis commun de l'addon
 * entre-temps (Heart of the Beast : VF pour l'addon à 23 h, affiche encore grise une heure plus tard). Le redemander ne
 * coûte qu'une requête à l'addon, qui le relit dans sa mémoire commune sans appeler le débrideur.
 */
let avisMemo = new Map();
// Pas d'avis du tout (plafond du jour, addon muet) : redemandé une demi-heure plus tard, pas trois heures (Raison et
// Sentiments, le 27 novembre 2026 : avis de Lumio arrivé par les rangées, affiche restée « Au cinéma »).
const AVIS_MEMO_MS = 3 * 3600000, AVIS_MEMO_NON_MS = 3600000, AVIS_MEMO_RIEN_MS = 1800000;
// Une vieille série (plus d'un an) : son avis ne change presque jamais, et chaque nouveau dessin le redemandait (1 312 des
// 2 087 requêtes de l'addon en 70 min, le 24 décembre 2026, pour 100 000 permises par jour chez Cloudflare). Un jour ;
// « pas de VF » 12 heures ; sans avis, 6 heures.
const AVIS_MEMO_VIEUX_MS = 24 * 3600000, AVIS_MEMO_VIEUX_NON_MS = 12 * 3600000, AVIS_MEMO_VIEUX_RIEN_MS = 6 * 3600000;
/** Oublie l'avis gardé d'un titre (« movie/tt… ») : redemandé à l'addon au prochain dessin (une VFF trouvée en journée). */
export const oublierAvisDuJour = (video) => { avisMemo.delete(video); avisMemo.delete(`${video}#g`); };

/** garde : l'avis déjà en base seulement ; vieux : une vieille série, gardée plus longtemps. */
export function avisDuJour(addon, video, cle, fetchImpl = fetch, garde = false, vieux = false) {
  const memoCle = garde ? `${video}#g` : video;
  const hit = avisMemo.get(memoCle);
  if (hit && Date.now() < hit.until) return hit.promesse;
  const promesse = (async () => {
    try {
      const res = await fetchImpl(`${addon}/sf/${video}.json${garde ? "?garde=1" : ""}`, { headers: { "X-Relais-Cle": cle }, signal: AbortSignal.timeout(SF_ATTENTE_MS) });
      if (!res.ok) return null;
      const d = await res.json();
      return d && typeof d.vf === "boolean" ? d : null;
    } catch { return null; }
  })();
  const memo = { promesse, until: Date.now() + (vieux ? AVIS_MEMO_VIEUX_MS : AVIS_MEMO_MS) };
  promesse.then((d) => {
    if (!d) memo.until = Math.min(memo.until, Date.now() + (vieux ? AVIS_MEMO_VIEUX_RIEN_MS : AVIS_MEMO_RIEN_MS));
    else if (d.vf === false) memo.until = Math.min(memo.until, Date.now() + (vieux ? AVIS_MEMO_VIEUX_NON_MS : AVIS_MEMO_NON_MS));
  });
  avisMemo.delete(memoCle);
  avisMemo.set(memoCle, memo);
  while (avisMemo.size > MAX_MEMO) avisMemo.delete(avisMemo.keys().next().value);
  return promesse;
}
