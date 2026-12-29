/** Fichiers du dépôt sur les sorties : fenêtres salle → numérique, séries en VF, films sans VF. */
import { ASSETS } from "./constantes.js";
import { releaseDates } from "./sorties.js";


// ---------- Fenêtres salle → numérique des distributeurs américains ----------
// data/estimations-vod.json, refait chaque nuit par scripts/build_fenetres_vod.py : la fenêtre habituelle de chaque
// distributeur (mesurée sur ses films des deux dernières années) et l'estimation des films en salle aux États-Unis
// sans sortie numérique annoncée. Lu sur le dépôt principal (ASSETS), comme les copies : rien à régler chez elles.
// Gardé 1 h dans la mémoire de l'instance (et par Cloudflare) : au plus un appel par requête, aucun d'habitude.
// Illisible : la salle + 45 jours, comme avant. Le service d'affiches lit le même fichier (affiches/lib/estimations.js).
const VOD_URL = `${ASSETS}/data/estimations-vod.json`;
export const VOD_MS = 3600e3, VOD_ECHEC_MS = 5 * 60e3, VOD_DELAI_MS = 3000;
export const SALLE_JOURS = 45;   // sans le fichier : le délai habituel d'avant (salle + 45 jours)
let VOD = null;           // { table (ou null), until, promesse (lecture en cours, ou null) }

const joursValides = (n) => Number.isInteger(n) && n >= 0 && n <= 200;
/** Le fichier lu, vérifié : { mediane (ou null), films, fenetres }, ou null s'il n'a pas la bonne forme. */
function tableVod(d) {
  if (!d || typeof d !== "object" || !d.films || typeof d.films !== "object") return null;
  return { mediane: joursValides(d.mediane) ? d.mediane : null, films: d.films, fenetres: d.fenetres && typeof d.fenetres === "object" ? d.fenetres : {} };
}

/**
 * La table des estimations, ou null (pas lue, illisible). Une seule lecture à la fois pour toute l'instance ; une
 * requête qui arrive pendant celle d'une autre ne l'attend pas plus de VOD_DELAI_MS (l'autre requête peut finir avant).
 * Échec : l'ancienne table sert encore, nouvel essai dans 5 minutes.
 */
/**
 * Les séries dont la VF de France est prouvée (data/vf-series.json, scripts/build_vf_series.py) : Set de tt…, lu une
 * fois par heure ; échec : l'ancienne liste sert encore, vide au départ.
 */
const VF_SERIES_URL = `${ASSETS}/data/vf-series.json`;
let VF_SERIES = null;     // { ids, until, promesse }
export function vfSeriesListe() {
  const now = Date.now();
  if (!VF_SERIES || (!VF_SERIES.promesse && now >= VF_SERIES.until)) {
    const etat = { ids: VF_SERIES ? VF_SERIES.ids : new Set(), until: Infinity, promesse: null };
    etat.promesse = fetch(VF_SERIES_URL, { signal: AbortSignal.timeout(VOD_DELAI_MS), cf: { cacheTtl: 3600, cacheEverything: true } })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((d) => {
        const lu = d && Array.isArray(d.series);
        if (lu) etat.ids = new Set(d.series);
        etat.until = Date.now() + (lu ? VOD_MS : VOD_ECHEC_MS);
        etat.promesse = null;
        return etat.ids;
      });
    VF_SERIES = etat;
  }
  return VF_SERIES.promesse || Promise.resolve(VF_SERIES.ids);
}

/**
 * Les vieux films sans VF (data/sans-vf.json, scripts/build_sans_vf.py) : Set de tt…, vide tant qu'il n'est pas lu (un
 * film jamais marqué à tort : il garde sa place habituelle). Une lecture par heure ; échec : l'ancienne liste sert encore.
 */
const SANS_VF_URL = `${ASSETS}/data/sans-vf.json`;
let SANS_VF = null;       // { films, until, promesse }
export function sansVfListe() {
  const now = Date.now();
  if (!SANS_VF || (!SANS_VF.promesse && now >= SANS_VF.until)) {
    const etat = { films: SANS_VF ? SANS_VF.films : new Set(), until: Infinity, promesse: null };
    etat.promesse = fetch(SANS_VF_URL, { signal: AbortSignal.timeout(VOD_DELAI_MS), cf: { cacheTtl: 3600, cacheEverything: true } })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((d) => {
        const lu = d && Array.isArray(d.films);
        // Films et séries ensemble (data/sans-vf.json : « films », « series » depuis le 2026-11-08) : des identifiants IMDb.
        if (lu) etat.films = new Set([...d.films, ...(Array.isArray(d.series) ? d.series : [])]);
        etat.until = Date.now() + (lu ? VOD_MS : VOD_ECHEC_MS);
        etat.promesse = null;
        return etat.films;
      });
    SANS_VF = etat;
  }
  return SANS_VF.promesse || Promise.resolve(SANS_VF.films);
}

export function estimationsVod() {
  const now = Date.now();
  if (!VOD || (!VOD.promesse && now >= VOD.until)) {
    const ancienne = VOD ? VOD.table : null;
    const etat = { table: ancienne, until: Infinity, promesse: null };
    etat.promesse = fetch(VOD_URL, { signal: AbortSignal.timeout(VOD_DELAI_MS), cf: { cacheTtl: 3600, cacheEverything: true } })
      .then((r) => (r.ok ? r.json() : null)).then(tableVod).catch(() => null)
      .then((t) => {
        etat.table = t || ancienne;
        etat.until = Date.now() + (t ? VOD_MS : VOD_ECHEC_MS);
        etat.promesse = null;
        return etat.table;
      });
    VOD = etat;
  }
  const etat = VOD;
  if (!etat.promesse) return Promise.resolve(etat.table);
  let timer;
  return Promise.race([etat.promesse, new Promise((ok) => { timer = setTimeout(() => ok(etat.table), VOD_DELAI_MS + 500); })])
    .finally(() => clearTimeout(timer));
}

// ---------- Habitudes VFF par studio (data/estimations-vff.json, scripts/build_fenetres_vff.py) ----------
const VFF_URL = `${ASSETS}/data/estimations-vff.json`;
let VFF = null;
const normStudio = (n) => String(n || "").trim().toLowerCase();
function tableVff(d) {
  if (!d || typeof d !== "object" || !d.studios || typeof d.studios !== "object") return null;
  const studios = {};
  for (const [k, v] of Object.entries(d.studios)) {
    if (!v || typeof v !== "object") continue;
    const joursFr = Number.isInteger(v.joursFr) && v.joursFr >= 20 && v.joursFr <= 180 ? v.joursFr : null;
    studios[normStudio(k)] = { vffAvecUs: !!v.vffAvecUs, joursFr };
  }
  return { studios };
}
export function estimationsVff() {
  const now = Date.now();
  if (!VFF || (!VFF.promesse && now >= VFF.until)) {
    const ancienne = VFF ? VFF.table : null;
    const etat = { table: ancienne, until: Infinity, promesse: null };
    etat.promesse = fetch(VFF_URL, { signal: AbortSignal.timeout(VOD_DELAI_MS), cf: { cacheTtl: 3600, cacheEverything: true } })
      .then((r) => (r.ok ? r.json() : null)).then(tableVff).catch(() => null)
      .then((t) => {
        etat.table = t || ancienne;
        etat.until = Date.now() + (t ? VOD_MS : VOD_ECHEC_MS);
        etat.promesse = null;
        return etat.table;
      });
    VFF = etat;
  }
  const etat = VFF;
  if (!etat.promesse) return Promise.resolve(etat.table);
  let timer;
  return Promise.race([etat.promesse, new Promise((ok) => { timer = setTimeout(() => ok(etat.table), VOD_DELAI_MS + 500); })])
    .finally(() => clearTimeout(timer));
}
/** Délai médian salle FR → VFF appris pour l'un des studios du film, ou null (on garde les 4 mois fixes). */
export function delaiVffStudio(table, societes) {
  if (!table || !table.studios || !societes || !societes.length) return null;
  const delais = societes.map((n) => (table.studios[normStudio(n)] || {}).joursFr).filter((x) => Number.isInteger(x));
  return delais.length ? Math.min(...delais) : null;
}

/** L'entrée d'un film (identifiant IMDb) dans la table, et la médiane générale, pour dispoChezSoi ; null sans table. */
export function estimationDe(table, imdb) {
  if (!table) return null;
  return { film: imdb && Object.hasOwn(table.films, imdb) ? table.films[imdb] : null, mediane: table.mediane };
}

/**
 * Jours entre la salle américaine et l'estimation de la sortie numérique : la fenêtre du distributeur du film (table),
 * sinon la médiane de tous les films mesurés, sinon 45 jours. On ajoute les jours de la table à la salle connue
 * aujourd'hui (pas sa date toute faite) : une sortie en salle repoussée depuis la nuit décale l'estimation aussi.
 */
export function fenetreVod(vod) {
  const f = vod && vod.film;
  if (f && joursValides(f.jours)) return f.jours;
  return vod && joursValides(vod.mediane) ? vod.mediane : SALLE_JOURS;
}

/**
 * [plus courte, plus longue] fenêtre de la table (distributeurs, films estimés, médiane générale) ; [45, 45] sans
 * table. Un film resté longtemps en salle sans date a une estimation plus lointaine que la fenêtre de son distributeur.
 */
export function bornesVod(table) {
  const jours = table ? [table.mediane, ...[...Object.values(table.fenetres), ...Object.values(table.films)].map((f) => f && f.jours)].filter(joursValides) : [];
  return jours.length ? [Math.min(...jours), Math.max(...jours)] : [SALLE_JOURS, SALLE_JOURS];
}

/** Une estimation à faire : sortie en salle aux États-Unis, sans sortie numérique américaine annoncée. */
export const besoinEstimation = (releases) => releaseDates(releases, [2, 3], ["US"]).length > 0 && !releaseDates(releases, [4], ["US"]).length;

/** Pour les tests : oublie la table gardée en mémoire. */
export const oublierEstimations = () => { VOD = null; };

/** Pour les tests : oublie ce qui est gardé en mémoire ici. */
export const oublierSansVf = () => { SANS_VF = null; };
