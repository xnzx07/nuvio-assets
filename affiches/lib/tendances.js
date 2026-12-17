/**
 * Rang d'un titre dans les tendances du jour de TMDB : le « N°4 » des affiches (top 20).
 * Une « photo » du classement est prise une fois par jour, à 4 h UTC, par l'addon, qui la garde dans sa base
 * (worker/tendances.js) : la même pour tous, quelle que soit l'heure où on la lit. Le service la publie sur
 * /tendances/{movie|series}.json, gardée par le CDN jusqu'au changement suivant, et les rangées « Tendances du
 * jour » de l'addon s'y rangent. Le N° d'une affiche est donc celui de sa place dans la rangée.
 * Addon injoignable : le classement du moment chez TMDB, en secours, redemandé à l'addon 5 minutes plus tard.
 * La photo garde les 60 premiers : au-delà du 20e, un titre « presque classé » n'a pas de N°, mais son affiche
 * expire au changement de photo, comme les classées, pour prendre son N° le jour où il entre dans le top 20.
 */
import { tmdbGet } from "./tmdb.js";

export const BASCULE_UTC_H = 4;
export const TOP = 60;
export const ADDON_URL = "https://nuvio-assets.xnzxflix.workers.dev";
// 8 s : l'addon corrige la photo films chaque heure (25 fiches TMDB + base D1) ; 2,5 s coupait trop tôt à froid
// et faisait basculer en « secours » (affiches dessinées sans N° pendant 5–10 min).
const DELAI_MS = 8000, GARDE_ECHEC_MS = 5 * 60 * 1000;
// La photo est corrigée chaque heure par l'addon (corrigerTendances) : relue aussi souvent, pas seulement à 4 h.
export const GARDE_PHOTO_MS = 60 * 60 * 1000;
const jourDe = (now) => new Date(now - BASCULE_UTC_H * 3600000).toISOString().slice(0, 10);

/** Heure (ms) du prochain changement de photo. */
export function prochaineBascule(now = Date.now()) {
  const d = new Date(now), b = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), BASCULE_UTC_H);
  return b > now ? b : b + 86400000;
}
/** Secondes jusqu'au prochain changement (une minute au moins) : la durée de cache des affiches classées. */
export const secondesAvantBascule = (now = Date.now()) => Math.max(60, Math.ceil((prochaineBascule(now) - now) / 1000));

let memo = new Map();   // "movie", "series" (ou "movie@relais"…) → { promesse, until }
export function resetMemo() { memo = new Map(); }

/** Les 60 premiers des tendances du jour chez TMDB (identifiants, dans l'ordre), ou null. */
async function lireTmdb(env, type, fetchImpl) {
  try {
    const pages = await Promise.all([1, 2, 3].map((p) => tmdbGet(env, `/trending/${type === "series" ? "tv" : "movie"}/day`, { page: String(p) }, fetchImpl)));
    const ids = pages.flatMap((d) => (d && d.results) || []).map((it) => it.id);
    return ids.filter((id, i) => ids.indexOf(id) === i).slice(0, TOP);
  } catch { return null; }
}

/**
 * La photo publiée à cette adresse (relais du service, ou l'addon qui la prend) : { ids, vf, secours }, ou null.
 * vf : l'avis VF de l'addon (StreamFusion, sinon Torrentio) pour les titres qu'il a examinés, tmdbId → 1 ou 0 ; q : la
 * qualité de leurs sources VF chez StreamFusion, tmdbId → { u: 4K, x: « DV » | « HDR », p: HDR10+, f: 1080p, a: Atmos } ;
 * secours : le relais a lui-même servi le classement brut (l'addon n'avait pas répondu).
 */
async function lireRelais(relais, type, fetchImpl) {
  try {
    const res = await fetchImpl(`${relais}/tendances/${type}.json`, { signal: AbortSignal.timeout(DELAI_MS) });
    if (!res.ok) return null;
    const d = await res.json();
    if (!Array.isArray(d && d.ids)) return null;
    return { ids: d.ids, vf: d.vf && typeof d.vf === "object" ? d.vf : {}, q: d.q && typeof d.q === "object" ? d.q : {}, secours: !!d.secours };
  } catch { return null; }
}

/** La photo de l'addon ({ ids, vf, secours: false }), sinon le classement du moment chez TMDB ({ ids, secours: true }), ou null. */
async function lireSource(env, type, fetchImpl) {
  const photo = await lireRelais(env.ADDON_URL || ADDON_URL, type, fetchImpl);
  if (photo) return { ids: photo.ids, vf: photo.vf, q: photo.q, secours: false };
  const tmdb = await lireTmdb(env, type, fetchImpl);
  return tmdb ? { ids: tmdb, vf: {}, secours: true } : null;
}

/**
 * La photo du jour, { ids (identifiants TMDB dans l'ordre), secours }, ou null. relais : adresse du service, pour
 * lire la photo commune gardée par son CDN ; sans relais, chez l'addon (c'est ainsi que le relais la prend).
 * secours : l'addon n'a pas répondu, c'est le classement du moment ; gardé 5 minutes seulement.
 */
export function photoDuJour(env, type, fetchImpl = fetch, relais = null) {
  const cle = relais ? type + "@relais" : type, now = Date.now(), jour = jourDe(now), hit = memo.get(cle);
  if (hit && now < hit.until) return hit.promesse;
  const valide = hit && hit.jour === jour ? hit.valide : null;
  const lue = (relais ? lireRelais(relais, type, fetchImpl) : lireSource(env, type, fetchImpl)).then((p) => {
    // Relecture horaire en échec ou en secours : on garde la photo valide déjà lue aujourd'hui (évite des affiches sans N°).
    if ((!p || p.secours) && valide) return { ...valide, _reessayer: true };
    return p;
  });
  const entry = { promesse: lue, until: Math.min(prochaineBascule(now), now + GARDE_PHOTO_MS), jour, valide };
  memo.set(cle, entry);
  entry.promesse.then((p) => {
    if (!p || p.secours || p._reessayer) entry.until = Date.now() + GARDE_ECHEC_MS;
    else entry.valide = p;
  });
  return entry.promesse;
}

/** Les identifiants seuls de la photo du jour, ou null. */
export const photoTendances = (env, type, fetchImpl = fetch, relais = null) => photoDuJour(env, type, fetchImpl, relais).then((p) => (p ? p.ids : null));

/**
 * { rang : place (1 à 60) du titre sur la photo du jour, ou null ; illisible : pas de photo (relais et addon
 * injoignables) — l'affiche part sans N°, avec le cache court, pour le prendre ensuite ; vf : l'avis VF de l'addon }.
 */
export async function lireRang(env, type, tmdbId, fetchImpl = fetch, relais = null) {
  const photo = await photoDuJour(env, type, fetchImpl, relais);
  // Pas de photo, ou un secours servi par le relais (le classement brut, l'addon n'ayant pas répondu à temps) : pas de
  // N°, plutôt qu'un faux gardé toute la journée ; cache court (illisible), pour avoir le bon ensuite.
  if (!photo || (relais && photo.secours)) return { rang: null, illisible: true, vf: null, qualite: null };
  const ids = photo.ids;
  const i = ids.indexOf(tmdbId);
  // vf : l'avis VF de l'addon pour ce titre (true, false), ou null s'il ne l'a pas examiné.
  const avis = photo.vf ? photo.vf[tmdbId] : undefined;
  // qualite : celle des sources VF de StreamFusion pour ce titre, ou null.
  const q = photo.q && photo.q[tmdbId];
  const qualite = q && typeof q === "object" ? { uhd: q.u === 1, extra: q.x === "DV" || q.x === "HDR" ? q.x : null, hdr10p: q.p === 1, fhd: q.f === 1, atmos: q.a === 1 } : null;
  return { rang: i < 0 ? null : i + 1, illisible: false, vf: avis === 1 ? true : avis === 0 ? false : null, qualite };
}

/** Place (1 à 60) du titre sur la photo du jour, ou null (absent, ou photo illisible). */
export const trendingRank = (env, type, tmdbId, fetchImpl = fetch, relais = null) => lireRang(env, type, tmdbId, fetchImpl, relais).then((r) => r.rang);
