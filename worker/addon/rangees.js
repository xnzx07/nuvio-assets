/** Lire une page de rangée : filtres, tendances, films vraiment regardables. */
import { lireListe, ErreurMdblist } from "../mdblist.js";
import { GENRES, classifsFamille, fournisseursIci } from "../config.js";
import { relaisUrl } from "../reglages.js";
import { lireReglages, ecrireReglages, dossierDe, MEMOIRES, MEMOIRES_PAYSAGE } from "../lien-affiches.js";
import { PAGE, NOISE_TV } from "./constantes.js";
import { parisToday, addDays } from "./saisons.js";
import { tmdb } from "./tmdb.js";
import { extraInfo } from "./infos.js";
import { vfSeriesListe, sansVfListe } from "./vod.js";
import { dispoChezSoi, seulementAuCinema, avecAbonnement, sansPreuve, enVfChezSoi } from "./sorties.js";
import { avisLu, sourcesVf, sourcesVfSeries, avisFrais, lireAvisGardes, lireVf } from "./avis.js";
import { lireVfPhoto } from "./tournees.js";
import { filmRecent } from "./notes-films.js";
import { toMetas, sansInternes } from "./cartes.js";
import { fetchVfPage } from "./rangees-vf.js";
import { fetchCombatsPage } from "./combats.js";
import { triCle } from "./reponses.js";


/** Paramètres TMDB d'une recherche « discover », avec les règles de qualité communes
 *  et les réglages de la config (pays, genres masqués, note et année minimales, famille). */
export function discoverParams(def, kind, today, opts) {
  const p = { ...def.discover };
  const cfg = opts.cfg;
  if (p["vote_count.gte"] === undefined) p["vote_count.gte"] = 50;   // pas de titres confidentiels
  const excluded = new Set(String(p.without_genres || "").split(/[|,]/).filter(Boolean));
  // Téléréalité, talk-shows… masqués, sauf dans une rangée sur mesure qui les demande.
  const wanted = String(p.with_genres || "").split(/[|,]/);
  if (kind === "series") NOISE_TV.filter((g) => !wanted.includes(g)).forEach((g) => excluded.add(g));
  const col = kind === "series" ? 2 : 1;
  for (const name of cfg.e) { const g = GENRES.find(([n]) => n === name); if (g && g[col]) excluded.add(String(g[col])); }
  // Mode famille : les genres ici (pas d'horreur ; séries pour la famille, les enfants ou en dessin animé), l'âge plus bas
  // (classifFamille) et sur chaque fiche (tropDur).
  if (cfg.f) {
    if (kind === "series") { p.with_genres = p.with_genres ? p.with_genres : "10751|10762|16"; ["80", "10768", "9648"].forEach((g) => excluded.add(g)); }
    else excluded.add("27");
  }
  if (excluded.size) p.without_genres = [...excluded].join("|");
  if (p.watch_region) p.watch_region = opts.region;
  if (p.with_watch_providers) p.with_watch_providers = fournisseursIci(p.with_watch_providers, opts.region);
  if (p.region) p.region = opts.region;
  if (def.availableHere && !cfg.u) {
    // Seulement ce qu'on peut déjà regarder dans le pays choisi (abonnement, location ou achat) :
    // pas les films encore au cinéma, ni ceux sortis en numérique ailleurs seulement. C'est un
    // filtre de la même requête : aucun appel en plus.
    p.watch_region = opts.region;
    p.with_watch_monetization_types = p.with_watch_monetization_types || "flatrate|free|ads|rent|buy";
  }
  // Pas pour les films à venir : sans note avant leur sortie, ils seraient tous écartés (rangée vide, cachée par Nuvio).
  if (cfg.m && !def.nextDays && !def.upcoming) p["vote_average.gte"] = Math.max(Number(p["vote_average.gte"]) || 0, cfg.m);
  const gte = kind === "series" ? "first_air_date.gte" : "primary_release_date.gte";
  const lte = kind === "series" ? "first_air_date.lte" : "primary_release_date.lte";
  if (def.lastDays) { p[gte] = addDays(today, -def.lastDays); p[lte] = today; }
  if (def.nextDays) { p[gte] = today; p[lte] = addDays(today, def.nextDays); }
  if (def.untilToday) p[lte] = today;
  if (def.fromYear) p[gte] = maxDate(p[gte], `${def.fromYear}-01-01`);
  if (def.toYear) p[lte] = minDate(p[lte], `${def.toYear}-12-31`);
  if (def.airedSince) p["air_date.gte"] = addDays(today, -def.airedSince);
  if (def.airDays !== undefined) { p["air_date.gte"] = addDays(today, -def.airDays); p["air_date.lte"] = addDays(today, def.airDays); }
  if (cfg.a) {
    p[gte] = maxDate(p[gte], `${cfg.a}-01-01`);
    const yearKey = kind === "series" ? "first_air_date_year" : "primary_release_year";
    if (p[yearKey] && Number(p[yearKey]) < cfg.a) p[yearKey] = cfg.a;   // année demandée trop ancienne : liste vide
  }
  if (cfg.f) classifFamille(p, kind, today, cfg);
  return p;
}
export const maxDate = (a, b) => (!a || b > a ? b : a);

/**
 * Mode famille, films : seulement ceux classés en France à l'âge choisi ou en dessous (AGES_FAMILLE), demandé à TMDB,
 * ce qui garde des pages pleines. Mais pas pour une rangée de films récents ou à venir : TMDB n'a la classification
 * française que d'un film en salle sur dix (Prochainement : 27 sur 2 261) ; la fiche de chacun décide (tropDur). Pas pour
 * les séries non plus (4 séries famille de l'année sur 147). Avant, les films demandaient « certification.lte=10 »,
 * classification qui n'existe pas au cinéma : TMDB ne filtrait rien (The Dark Knight passait).
 */
function classifFamille(p, kind, today, cfg) {
  const gte = p["primary_release_date.gte"] || (p.primary_release_year ? `${p.primary_release_year}-01-01` : "");
  if (kind === "series" || (gte && gte >= addDays(today, -730))) { sansClassif(p); return; }
  p.certification_country = "FR";
  p.certification = classifsFamille(cfg.f, "movie");
}
/** Sans la classification demandée à TMDB (rangée de films récents ou à venir, voir classifFamille). */
export const sansClassif = (p) => { delete p.certification; delete p.certification_country; return p; };

/**
 * Un titre d'une liste TMDB (Tendances du jour) passe-t-il les filtres généraux (genres masqués, note minimale, année
 * minimale, mode famille) ? Les mêmes que discoverParams, appliqués à la liste au lieu de la requête : la rangée garde
 * le classement du jour et ses N°, sans les titres filtrés (un N° filtré laisse un trou). Mode famille d'un film :
 * sans horreur ni thriller, comme les tuiles (filterSource) : sa classification n'est pas dans la liste.
 */
export function passeLesFiltres(it, kind, cfg) {
  const col = kind === "series" ? 2 : 1;
  const genres = (it.genre_ids || []).map(String);
  const exclus = new Set();
  for (const name of cfg.e) { const g = GENRES.find(([n]) => n === name); if (g && g[col]) exclus.add(String(g[col])); }
  if (cfg.f) (kind === "series" ? ["80", "10768", "9648"] : ["27", "53"]).forEach((g) => exclus.add(g));
  if (genres.some((g) => exclus.has(g))) return false;
  if (cfg.f && kind === "series" && !genres.some((g) => ["10751", "10762", "16"].includes(g))) return false;
  if (cfg.m && !((it.vote_average || 0) >= cfg.m)) return false;
  if (cfg.a && !((it.release_date || it.first_air_date || "") >= `${cfg.a}-01-01`)) return false;
  return true;
}
const minDate = (a, b) => (!a || b < a ? b : a);

/**
 * Listes « toutes faites » de TMDB (tendances, à l'affiche…) : elles n'acceptent aucun
 * filtre. Quand des filtres globaux sont actifs, on les remplace par l'équivalent « discover ».
 */
function endpointAsDiscover(def) {
  const map = {
    "/trending/movie/week": { lastDays: 365 }, "/trending/tv/week": { lastDays: 365 },
    "/trending/movie/day": { lastDays: 120 }, "/trending/tv/day": { lastDays: 120 },
    "/movie/now_playing": { lastDays: 45, discover: { with_release_type: "2|3", region: "FR" } },
    "/movie/upcoming": { nextDays: 90, discover: { with_release_type: "2|3", region: "FR", "vote_count.gte": 0 } },
    "/tv/on_the_air": { airDays: 7 }, "/tv/airing_today": { airDays: 0 },
  };
  const m = map[def.endpoint];
  if (!m) return def;
  const { endpoint, params, ...rest } = def;
  return { ...rest, ...m, discover: { sort_by: "popularity.desc", "vote_count.gte": 10, ...(m.discover || {}) } };
}

/**
 * Photo du jour des tendances (worker/tendances.js), publiée par le service d'affiches : identifiant TMDB → place.
 * Les « N° » des affiches en viennent ; les rangées « Tendances du jour » s'y rangent, pour que les numéros se
 * suivent. Elle change chaque jour à 4 h UTC : gardée par Cloudflare jusque-là. Illisible : vide.
 */
async function photoTendances(env, kind) {
  try {
    // ?v=8 : la photo avec l'avis VF et la qualité de StreamFusion ; les précédentes restent sous leurs adresses. Films : ?v=9,
    // la photo reprise le 24 octobre ; ?v=10, celle du 25. Séries : ?v=9, celle du 25 (voir VERSION_PHOTO dans tendances.js).
    // Gardée par Cloudflare le temps que dit le service (jusqu'au changement ; 5 minutes pour un secours, le classement
    // brut de TMDB quand l'addon n'a pas répondu à temps) : jamais un secours toute la journée.
    const res = await fetch(`${relaisUrl(env)}/tendances/${kind === "series" ? "series.json?v=10" : "movie.json?v=11"}`, { cf: { cacheEverything: true } });
    const d = res.ok ? await res.json() : {};
    if (d.secours) return new Map();
    avisLu.set(kind, { vfi: d.vfi || {}, t: Date.now() });
    return new Map((Array.isArray(d.ids) ? d.ids : []).map((id, i) => [id, i]));
  } catch (e) { return new Map(); }
}
/**
 * Le dossier des affiches toutes faites pour des réglages de la régie (s, sans « 1. ») : le style tout prêt qu'ils
 * donnent, en portrait ou en paysage (Signature a le sien), sinon « maison ».
 */
export function dossierApercu(forme, s) {
  // Réglages perso : leur dossier (le paysage s'y dessine avec ces réglages-là, comme un portrait sans paysage à part).
  const perso = s ? `perso/${s}` : "maison";
  if (forme !== "landscape") return dossierDe(lireReglages(new URLSearchParams(s ? { s: "1." + s } : {})), null) || perso;
  const m = Object.keys(MEMOIRES).find((k) => ecrireReglages(MEMOIRES_PAYSAGE[k] || MEMOIRES[k]) === s && dossierDe(MEMOIRES[k], MEMOIRES_PAYSAGE[k] || null));
  return m ? dossierDe(MEMOIRES[m], MEMOIRES_PAYSAGE[m] || null) : perso;
}

/** Titres rangés dans l'ordre de la photo ; ceux qu'elle n'a pas, à la suite, dans leur ordre. */
const dansLOrdre = (items, photo) => (photo.size ? [...items].sort((a, b) => (photo.has(a.id) ? photo.get(a.id) : 1e9) - (photo.has(b.id) ? photo.get(b.id) : 1e9)) : items);
const tendancesDuJour = (def) => /^\/trending\/(movie|tv)\/day$/.test(def.endpoint || "");

/** Une page (1, 2, 3…) d'une définition de liste. */
export async function fetchPage(env, ctx, def, kind, page, today, opts) {
  if (def.mdblist) return fetchMdblistPage(env, ctx, def.mdblist, page, today, opts);
  if (def.mix) {
    // Rangée mélangée : page N des films + page N des séries, en alternance. Les séries (et suivantes) par un appel de
    // l'addon à lui-même s'il le peut (40 fiches à lire frôlaient les 50 appels permis), sinon ici.
    const lists = await Promise.all(def.mix.map(async (sub, k) => (k > 0 && opts.moitie && await opts.moitie(k, page, opts.bilan))
      || fetchPage(env, ctx, sub, sub.type, page, today, { ...opts, moitie: null })));
    const out = [];
    for (let i = 0; i < Math.max(...lists.map((l) => l.length)); i++) {
      lists.forEach((l) => { if (l[i]) out.push(l[i]); });
    }
    return out;
  }
  if (def.digital) return fetchVfPage(env, ctx, def, kind, page, today, opts);
  if (def.combats) return fetchCombatsPage(env, ctx, def, page, today, opts);
  if (def.upcoming) return fetchUpcomingPage(env, ctx, kind, page, today, opts);
  // Filtres généraux : une liste TMDB devient une recherche (discover) qui les applique. Sauf les Tendances (sans les titres
  // à venir) : elles gardent le classement du jour et ses N°, filtré après coup (fetchReleasedPage). Avant, elles devenaient
  // « les plus populaires des 120 derniers jours » : sans ordre ni N°, avec des films encore au cinéma (Hope, L'Odyssée).
  const tendances = def.endpoint && def.endpoint.startsWith("/trending/") && !opts.cfg.u;
  if (def.endpoint && opts.filtered && !tendances) def = endpointAsDiscover(def);
  if (tendances) return fetchReleasedPage(env, ctx, def, kind, page, today, opts);
  let data;
  if (def.endpoint) {
    const params = { ...(def.params || {}) };
    if (params.region) params.region = opts.region;
    const [lue, photo] = await Promise.all([tmdb(env, def.endpoint, { ...params, page }, opts.lang), tendancesDuJour(def) ? photoTendances(env, kind) : new Map()]);
    data = photo.size && lue.results ? { ...lue, results: dansLOrdre(lue.results, photo) } : lue;
  } else {
    const endpoint = `/discover/${kind === "series" ? "tv" : "movie"}`;
    const params = discoverParams(def, kind, today, opts);
    let p = page;
    if (def.rotateDaily) {
      // Sélection différente chaque jour : on démarre plus loin dans la liste selon la date.
      const dayIndex = Math.floor(Date.parse(`${today}T00:00:00Z`) / 86400000);
      p = page + (dayIndex % 15);
    }
    data = await tmdb(env, endpoint, { ...params, page: p }, opts.lang);
    // Liste plus courte que ce départ (« Films cultes », 9 pages) : elle reprend au début, sinon la rangée était vide.
    const total = data.total_pages || 0;
    if (p > total && page <= total) data = await tmdb(env, endpoint, { ...params, page: ((p - 1) % total) + 1 }, opts.lang);
  }
  if (!data.results || page > (data.total_pages || 0)) return [];
  // « Prochainement » (sorties en salle à venir) : sans les films déjà regardables chez soi en VF (enVfChezSoi : sortis
  // en numérique aux États-Unis, sources VF…), comme les affiches maison (règle « pas sorti »). Infos gardées un jour.
  // La page reste pleine (20) : complétée par la page TMDB suivante, comme les Tendances (Nuvio demande la suite
  // avec skip = titres reçus et ignore les doublons). Chaque fiche n'est lue qu'une fois (passée à toMetas).
  if (def.endpoint === "/movie/upcoming") {
    const sources = new Map();
    const garder = async (liste) => {
      const infos = await Promise.all(liste.map((it) => extraInfo(env, "movie", it.id)));
      (await sourcesVf(env, infos.map((x) => x.imdb))).forEach((v, k) => sources.set(k, v));
      return liste.map((it, i) => [it, infos[i]]).filter(([it, info]) => {
        // Sans dates (TMDB muet) : gardé. Une ressortie (Les Diables, 1971) aussi : un vieux film a sa VF, mais il
        // revient au cinéma, sa place est ici.
        if (!info.releases || !filmRecent(info.releases, today)) return true;
        return !enVfChezSoi(info.releases, it.original_language, today, avecAbonnement(sansPreuve(sources.get(info.imdb), it.original_language, info.plateformeFr), info.abonnementVf, it.original_language,
          seulementAuCinema(info.releases, it.original_language, today, info.plateformeFr)), info.plateformeFr, info.vod);
      });
    };
    let gardes = await garder(data.results);
    if (gardes.length < PAGE && page < (data.total_pages || 0)) {
      const suite = await tmdb(env, def.endpoint, { ...(def.params || {}), region: opts.region, page: page + 1 }, opts.lang);
      const vus = new Set(gardes.map(([it]) => it.id));
      // (+1 : de quoi remplacer un titre retiré ; MAX_FILL au plus, pour rester loin des 50 appels de Cloudflare. Page
      // encore courte : Nuvio demande la suivante, voir pageOf.)
      gardes = gardes.concat(await garder((suite.results || []).filter((it) => !vus.has(it.id)).slice(0, Math.min(PAGE - gardes.length + 1, MAX_FILL))));
    }
    gardes = gardes.slice(0, PAGE);
    data = { ...data, results: gardes.map(([it]) => it) };
    opts = { ...opts, infos: new Map(gardes.map(([it, info]) => [it.id, info])), sources };
  }
  const metas = await toMetas(env, ctx, data.results, kind, opts, today);
  return metas.map(sansInternes);
}

/**
 * Une page d'une liste MDBList (mdblist.js), dans son ordre : les titres lus chez TMDB en français, avec les filtres du
 * lien (genres masqués, note, année, famille) ; une page peut donc être plus courte, Nuvio demande la suite avec skip.
 */
async function fetchMdblistPage(env, ctx, { md, t }, page, today, opts) {
  let titres;
  try { titres = await lireListe(md, opts.cfg.mk); }
  catch (e) {
    if (!(e instanceof ErreurMdblist)) throw e;
    console.warn(e.message);
    return Object.assign([], { partial: true });
  }
  const voulus = titres.filter((x) => t === 2 || x.type === (t === 1 ? "series" : "movie")).slice((page - 1) * PAGE, page * PAGE);
  const fiches = await Promise.all(voulus.map((x) => tmdb(env, `/${x.type === "series" ? "tv" : "movie"}/${x.tmdb}`, {}, opts.lang)));
  const lus = fiches.map((d, i) => (d && d.id ? { type: voulus[i].type, it: { ...d, genre_ids: (d.genres || []).map((g) => g.id) } } : null)).filter(Boolean)
    .filter((x) => !opts.filtered || passeLesFiltres(x.it, x.type, opts.cfg));
  const metas = new Map();
  for (const kind of ["movie", "series"]) {
    const lot = lus.filter((x) => x.type === kind).map((x) => x.it);
    if (lot.length) (await toMetas(env, ctx, lot, kind, opts, today)).forEach((m) => metas.set(`${kind}:${m._tmdb}`, sansInternes(m)));
  }
  return lus.map((x) => metas.get(`${x.type}:${x.it.id}`)).filter(Boolean);
}

/**
 * Une moitié (k) d'une rangée mélangée, préparée par un appel de l'addon à lui-même (liaison SELF de wrangler.toml) :
 * cet appel a son propre budget de 50 appels sortants, et garde sa page en cache comme une autre. Réglages passés
 * dans l'adresse (prefixe = « /<segment> », même pour un lien fixe : pas de base à relire). null sans la liaison
 * (copies Docker, sans limite d'appels) ; la fonction rend null si l'appel échoue : la moitié est alors lue ici.
 */
export function moitieParSelf(env, prefixe, type, id) {
  if (!env.SELF) return null;
  return async (k, page, bilan) => {
    try {
      const res = await env.SELF.fetch(`https://self${prefixe}/catalog/${type}/${encodeURIComponent(id)}/partie=${k}&page=${page}.json`);
      const metas = res.ok ? (await res.json()).metas : null;
      if (!Array.isArray(metas)) return null;
      // Moitié incomplète (TMDB a refusé des fiches) : la rangée entière l'est aussi.
      if (bilan && res.headers.get("X-Partiel")) { bilan.vus += metas.length; bilan.rates += metas.length; }
      return metas;
    } catch (e) {
      return null;
    }
  };
}

/**
 * Tendances avec seulement ce qu'on peut déjà regarder chez soi en VF : TMDB y classe aussi les films
 * attendus dès leur bande-annonce (Godzilla Minus Zero, voir « Les plus attendus »), ceux qui ne sont
 * encore qu'au cinéma (Street Fighter, voir « Bientôt dispo ») et ceux qu'on ne trouve qu'en VO (The
 * Weight : sources sans VF, une fois sorti en numérique aux États-Unis). Séries : déjà diffusées.
 * Pages pleines (20) : la page N part de la page N de TMDB et se complète avec la suivante. Nuvio
 * demande la suite avec skip = titres déjà reçus et ignore les doublons : rien ne manque ni ne
 * s'affiche deux fois. Les infos lues pour trier (dates de sortie) resservent pour les fiches.
 */
// Fiches TMDB lues au plus par page (50 appels sortants par requête chez Cloudflare, cache, base des liens fixes et
// « pour qui » compris) : de quoi garder une marge, au pire une quarantaine d'appels en tout.
const MAX_CHECKED = 30;   // Tendances : titres examinés pour en garder 20 déjà regardables en VF
const MAX_FILL = 8;       // « Prochainement » : titres de la page TMDB suivante pour compléter la page
export const MAX_VF = 28;        // « Dispo depuis peu », « Bientôt dispo » : candidats examinés par lot
export const VF_LOTS = 3, VF_PAGES_TMDB = 3;   // et les lots d'une rangée, lus sur ces pages de TMDB
export const CINEMETA_PAR_PAGE = 3;   // saisons d'animes recomptées (lireInfo) : appels à Cinemeta au plus, la mémoire en plus
async function fetchReleasedPage(env, ctx, def, kind, page, today, opts) {
  // Dans l'ordre de la photo du jour (celle des « N° » des affiches maison), sinon de TMDB.
  const [lists, photo] = await Promise.all([
    Promise.all([page, page + 1].map((p) => tmdb(env, def.endpoint, { ...(def.params || {}), page: p }, opts.lang))),
    tendancesDuJour(def) ? photoTendances(env, kind) : new Map(),
  ]);
  // Un titre passé d'une page de TMDB à l'autre entre deux lectures n'est gardé qu'une fois.
  const released = dansLOrdre(lists.flatMap((d) => d.results || []), photo)
    .filter((it, i, all) => all.findIndex((x) => x.id === it.id) === i)
    .filter((it) => { const date = it.release_date || it.first_air_date; return date && date <= today; })
    .filter((it) => !opts.filtered || passeLesFiltres(it, kind, opts.cfg));
  // Les titres classés de la photo (N°1 à 20) : tels quels et dans l'ordre, sans refaire le tri (déjà fait à la
  // photo). Refait à une autre heure, il en écartait parfois un (Colony, N°8) : un trou dans les N° de la rangée. Ceux
  // que TMDB ne range plus dans ses deux pages : lus à part. En page 1 seulement ; les pages suivantes ne les reprennent pas.
  const classes = tendancesDuJour(def) ? titresClasses(photo) : [];
  // Seulement les titres classés : chaque carte de la rangée porte son N° (pas de page 2 sans numéros).
  if (classes.length && page > 1) return [];
  const enTete = [];
  if (page === 1 && classes.length) {
    const vus = new Map(released.map((it) => [it.id, it]));
    // Classés plus loin que la page 2 (la photo lit 5 pages, voir worker/tendances.js) : les pages 3 à 5 plutôt
    // qu'une fiche TMDB par titre (jusqu'à 20 appels de plus, sur les 50 permis).
    if (classes.filter((id) => !vus.has(id)).length > 3) {
      const suite = await Promise.all([3, 4, 5].map((p) => tmdb(env, def.endpoint, { ...(def.params || {}), page: p }, opts.lang)));
      suite.flatMap((d) => d.results || []).forEach((it) => { if (!vus.has(it.id)) vus.set(it.id, it); });
    }
    const lus = await Promise.all(classes.map((id) => vus.get(id) || tmdb(env, `/${kind === "series" ? "tv" : "movie"}/${id}`, {}, opts.lang)
      .then((d) => (d && d.id ? { ...d, genre_ids: (d.genres || []).map((g) => g.id) } : null))));
    enTete.push(...lus.filter((it) => it && (!opts.filtered || passeLesFiltres(it, kind, opts.cfg))));
  }
  const reste = classes.length ? [] : released;
  let picked = reste.slice(0, PAGE - enTete.length);
  if (kind === "movie" && picked.length) {
    const garde = await filmsRegardables(env, reste, today, PAGE - enTete.length);
    picked = garde.picked;
    opts = { ...opts, infos: garde.infos, sources: garde.sources };
  }
  // Sans photo, une rangée Tendances de séries : seulement celles qui passent la règle des séries (jamais la liste brute).
  if (kind === "series" && tendancesDuJour(def) && !classes.length && picked.length) {
    const garde = await seriesRegardables(env, reste, today, PAGE - enTete.length);
    picked = garde.picked;
    opts = { ...opts, infos: garde.infos, sources: garde.sources };
  }
  picked = [...enTete, ...picked];
  if (!picked.length) return [];
  // Titres classés de la photo (pas passés par filmsRegardables) : leurs sources lues aussi (un appel pour la page), sinon
  // la carte disait la date seule quand la fiche disait « VFQ possible » (Hope, N°12 le 8 novembre 2026).
  if (kind === "movie" && !opts.sources) opts = { ...opts, lireSources: true };
  const metas = await toMetas(env, ctx, picked, kind, opts, today);
  return metas.map(sansInternes);
}

/**
 * Les films déjà regardables chez soi en VF parmi `released` (dans leur ordre), au plus `max` :
 * { picked, infos, sources } (infos et sources resservent pour les fiches). Regardable : voir watchable ; en VF : les
 * sources (un appel pour tous), sinon les dates, comme les affiches (enVfChezSoi) ; un vieux film reste (ses sources
 * ne sont pas lues). 4 de plus examinés pour remplacer les titres en VO seulement.
 */
/**
 * Titre récent sans identifiant IMDb, fiche TMDB lue : Torrentio ne trouve rien sans lui, donc aucune VF à voir (Oh! My
 * Guard, série coréenne, N°10 des Tendances le 25 octobre 2026, diffusée la veille). Pas un titre en français (il a sa
 * VF), ni un film en abonnement sur une plateforme en France qui le double (abonnementVf, plateformeFr).
 */
const sansImdb = (info, it) => !!info && info.lu && !info.imdb && it.original_language !== "fr" && !info.abonnementVf && !info.plateformeFr;

export async function filmsRegardables(env, released, today, max, lire = lireVf) {
  const infos = new Map();
  let picked = [];
  for (let i = 0; i < released.length && picked.length < max + 4 && infos.size < MAX_CHECKED;) {
    const batch = released.slice(i, i + Math.min(max + 4 - picked.length, MAX_CHECKED - infos.size));
    i += batch.length;
    const got = await Promise.all(batch.map((it) => extraInfo(env, "movie", it.id)));
    batch.forEach((it, k) => {
      infos.set(it.id, got[k]);
      if (picked.length < max + 4 && watchable(got[k], it, today)) picked.push(it);
    });
  }
  const recent = (it) => !!infos.get(it.id).releases && filmRecent(infos.get(it.id).releases, today);
  const sources = await sourcesVf(env, picked.filter(recent).map((it) => infos.get(it.id).imdb), lire);
  // Retiré ici, pas seulement de la page (catalog) : son N° laisserait un trou dans les Tendances.
  const sansVfConnus = await sansVfListe();
  picked = picked.filter((it) => {
    if (sansVfConnus.has(infos.get(it.id).imdb)) return false;
    if (!recent(it)) return true;
    const info = infos.get(it.id);
    if (sansImdb(info, it)) return false;
    return enVfChezSoi(info.releases, it.original_language, today, avecAbonnement(sansPreuve(sources.get(info.imdb), it.original_language, info.plateformeFr), info.abonnementVf, it.original_language,
          seulementAuCinema(info.releases, it.original_language, today, info.plateformeFr)), info.plateformeFr, info.vod);
  }).slice(0, max);
  return { picked, infos, sources };
}

/**
 * Les séries déjà en VF chez soi parmi `released` (déjà diffusées, dans leur ordre), au plus `max` : { picked, infos }.
 * Même règle que leurs affiches (affiches/lib/statut.js) : toute série est jugée sur les sources du 1er épisode d'une
 * saison (la dernière pour une nouvelle série, première diffusion il y a moins d'un an ; la 1re pour une vieille : sa
 * dernière saison manque souvent de VF, One Piece, alors qu'une série jamais doublée, Signal, n'en a nulle part) ; sans
 * aucune VF (aucune source en VF, ou aucune source du tout : Small Town Remedy, chinoise, diffusée depuis deux jours),
 * elle est écartée, sauf sur une plateforme en France qui la double. Sans identifiant IMDb, aussi (sansImdb). Une série
 * pas lue (fiche, sources) n'entre pas.
 */
export async function seriesRegardables(env, released, today, max, lire = lireVf) {
  // Tout ce qu'on lui donne est lu (le lot entier, ou les tops) : une série pas lue ne passe jamais.
  const aLire = released.slice(0, max);
  const budget = { cinemeta: CINEMETA_PAR_PAGE };
  const lues = await Promise.all(aLire.map((it) => extraInfo(env, "series", it.id, budget)));
  const infos = new Map(aLire.map((it, i) => [it.id, lues[i]]));
  const sources = await sourcesVfSeries(env, lues.filter((x) => x.imdb && x.serie).map((x) => {
    const vieille = x.serie.firstAir < addDays(today, -365);
    return { imdb: x.imdb, saison: vieille ? 1 : x.serie.lastSeason, vieille };
  }), lire);
  // Comme les films (filmsRegardables) : sans VF prouvée, elle n'entre pas, vieille série comprise (Signal, 2016).
  // Dans l'ordre : la liste « sans VF » ; une preuve de VF de France (data/vf-series.json, scripts/build_vf_series.py :
  // RS Doublage, Wikipédia, BnF) ; sans identifiant IMDb, écartée ; une source qui dit « pas de VF » bat la plateforme
  // (Signal : Netflix France la diffuse, les sources disent « pas de VF ») ; sinon une plateforme en France qui double, ou une source qui a la VF.
  const sansVfConnus = await sansVfListe();
  const vfProuvee = await vfSeriesListe();
  const picked = released.filter((it) => {
    const info = infos.get(it.id);
    if (!info || !info.serie) return false;   // pas lue : pas de VF prouvée, elle n'entre pas
    if (info.imdb && sansVfConnus.has(info.imdb)) return false;
    if (info.imdb && vfProuvee.has(info.imdb)) return true;
    if (sansImdb(info, it)) return false;
    const lu = sources.get(info.imdb);
    if (lu && lu.vf === false) return false;
    if (info.serie.plateformeFr) return true;
    return !!(lu && lu.vf === true);
  }).slice(0, max);
  return { picked, infos, sources };
}

/**
 * Les « N° » du jour (worker/tendances.js) : le classement TMDB (results, dans l'ordre) gardé seulement pour ce que la
 * rangée « Tendances du jour » montre (déjà sorti ; en VF chez soi : films regardables, séries), renuméroté sans trous, dans le
 * même ordre. Toujours 20 places (seules elles portent un N°) : moins de 20 titres gardés, les places en trop sont
 * des 0 (aucun titre), pour qu'un titre écarté n'hérite jamais d'un N°. Une fiche TMDB pas lue : on ne sait pas
 * trier, la photo n'est pas enregistrée (worker/tendances.js la reprend quelques minutes plus tard).
 */
const RANGS = 20, RESERVE = 5;
export async function classerTendances(env, kind, results) {
  const today = parisToday();
  const released = results.filter((it) => { const date = it.release_date || it.first_air_date; return date && date <= today; });
  let ids, vf, q, vfi, r = [];
  if (kind === "movie") {
    // Films : beaucoup sont encore au cinéma ou en VO (9 sur les 30 premiers gardés un jour d'octobre). Examinés par
    // lots de 20, dans l'ordre, jusqu'à en avoir 20 : chaque lot dans un appel de l'addon à lui-même (son budget de 50).
    ids = []; vf = {}; q = {}; vfi = {};
    // RESERVE de plus : les remplaçants de la correction horaire (corrigerTendances), triés comme les autres.
    for (let i = 0; i < released.length && ids.length < RANGS + RESERVE; i += TRI_LOT) {
      const lot = await trierLot(env, released.slice(i, i + TRI_LOT), today);
      if (!lot.complet) throw new Error("fiches TMDB pas toutes lues");
      ids.push(...lot.ids); Object.assign(vf, lot.vf); Object.assign(q, lot.q); Object.assign(vfi, lot.vfi || {});
    }
    r = ids.slice(RANGS, RANGS + RESERVE);
    ids = ids.slice(0, RANGS);
  } else {
    // La VF : StreamFusion s'il est réglé (lireVfPhoto), sinon Torrentio.
    // Les talk-shows et journaux télévisés étrangers (genres 10767, 10763) : jamais doublés, et trop vieux pour qu'on lise
    // leurs sources (seriesRegardables ne lit que les séries de moins d'un an). Jimmy Kimmel Live!, N°3 le 13 novembre
    // 2026 : Kalyo le cachait, les affiches suivantes disaient N°4, N°5 sous ses grands 3, 4.
    const tele = (it) => it.original_language !== "fr" && (it.genre_ids || []).some((g) => g === 10767 || g === 10763);
    // Par lots, comme les films : on lit jusqu'à avoir RANGS séries en VF chez soi (chaque lot dans un appel de l'addon à
    // lui-même, son budget de 50 appels sortants).
    const lues = released.filter((it) => !tele(it));
    ids = []; vf = {}; q = {}; vfi = {};
    for (let i = 0; i < lues.length && ids.length < RANGS && i < TRI_LOT_SERIES * MAX_LOTS_SERIES; i += TRI_LOT_SERIES) {
      const lot = await trierSeriesLot(env, lues.slice(i, i + TRI_LOT_SERIES), today);
      if (!lot.complet) throw new Error("fiches TMDB pas toutes lues");
      ids.push(...lot.ids); Object.assign(vf, lot.vf); Object.assign(q, lot.q); Object.assign(vfi, lot.vfi || {});
    }
    ids = ids.slice(0, RANGS);
  }
  return { ids: [...ids, ...Array(RANGS - ids.length).fill(0)], vf, q, vfi, r };
}

/**
 * L'avis VF de chaque titre examiné (StreamFusion, sinon Torrentio) : publié avec la photo, les affiches s'en servent
 * à la place de Torrentio (StreamFusion n'est appelé qu'ici, pas à chaque affiche).
 * Et la qualité des sources VF de StreamFusion (4K, DV, HDR…) : les affiches la préfèrent à celle de Torrentio.
 */
function avisVf(garde) {
  const vf = {}, q = {}, vfi = {};
  for (const [id, info] of garde.infos) {
    const lu = info && info.imdb ? garde.sources.get(info.imdb) : null;
    if (lu && !lu.pasLu && typeof lu.vf === "boolean") { vf[id] = lu.vf ? 1 : 0; vfi[info.imdb] = lu.vf ? 1 : 0; }
    if (lu && lu.qualite) q[id] = lu.qualite;
  }
  return { vf, q, vfi };
}

/**
 * Un lot de films des tendances (TRI_LOT au plus) : { ids (les regardables en VF, dans l'ordre), complet (toutes les
 * fiches lues), vf, q }. 20 fiches TMDB, StreamFusion (18 au plus) et Torrentio : une quarantaine d'appels sortants,
 * d'où un appel de l'addon à lui-même par lot (liaison SELF, /tendances/tri), sinon ici même (Docker, sans limite).
 */
export const TRI_LOT = 20;
async function trierLot(env, films, today) {
  const items = films.slice(0, TRI_LOT).map(({ id, release_date, original_language }) => ({ id, release_date, original_language }));
  if (env.SELF) {
    try {
      const res = await env.SELF.fetch("https://self/tendances/tri", { method: "POST",
        headers: { "Content-Type": "application/json", "x-tri": await triCle(env) }, body: JSON.stringify({ items }) });
      if (res.ok) return await res.json();
    } catch (e) { /* ici même */ }
  }
  return trierIci(env, items, today);
}
export async function trierIci(env, items, today) {
  // Tout le lot examiné (max = sa taille) : un film gardé ne passe jamais devant un film du lot pas encore lu.
  const garde = await filmsRegardables(env, items, today, items.length, lireVfPhoto);
  return { ids: garde.picked.map((it) => it.id), complet: [...garde.infos.values()].every((info) => info.lu), ...avisVf(garde) };
}

// Séries : même principe que les films (trierLot / trierIci), un lot de TRI_LOT_SERIES par appel (ses sources : StreamFusion
// et Torrentio, plus une fiche TMDB par série : 6 séries font une trentaine d'appels, sous la limite de 50 ; 10 séries en
// ont fait 50 en mesure).
export const TRI_LOT_SERIES = 6, MAX_LOTS_SERIES = 10;
async function trierSeriesLot(env, series, today) {
  const items = series.slice(0, TRI_LOT_SERIES).map(({ id, original_language }) => ({ id, original_language }));
  if (env.SELF) {
    try {
      const res = await env.SELF.fetch("https://self/tendances/tri-series", { method: "POST",
        headers: { "Content-Type": "application/json", "x-tri": await triCle(env) }, body: JSON.stringify({ items }) });
      if (res.ok) return await res.json();
    } catch (e) { /* ici même */ }
  }
  return trierSeriesIci(env, items, today);
}
export async function trierSeriesIci(env, items, today) {
  const garde = await seriesRegardables(env, items, today, items.length, lireVfPhoto);
  return { ids: garde.picked.map((it) => it.id), complet: [...garde.infos.values()].every((info) => info.lu), ...avisVf(garde) };
}

/**
 * La photo du jour remise à jour (chaque heure, voir routeTendances) : un film dont l'avis VF gardé dit maintenant « pas de
 * VF » (frais : avisFrais) quitte les N°, les suivants remontent et la réserve du matin (photo.r) comble la fin. La photo de 4 h l'avait pris pour de la VF, la VFQ d'un
 * film encore au cinéma (You Can See Everything, N°10 le 9 décembre 2026, « AU CINÉMA » sur sa carte) : l'avis « VF » est
 * gardé 7 jours, la photo une journée. Pas un film sur une plateforme qui le double (abonnementVf), ni sans avis gardé.
 * Films seulement ; les séries gardent leur photo.
 */
export async function corrigerTendances(env, kind, photo) {
  if (kind !== "movie" || !env.LIENS || !Array.isArray(photo.ids)) return photo;
  const reserve = Array.isArray(photo.r) ? photo.r.filter((id) => id > 0) : [];
  const classes = photo.ids.slice(0, RANGS).filter((id) => id > 0);
  const examines = [...classes, ...reserve];
  if (!classes.length) return photo;
  const infos = await Promise.all(examines.map((id) => extraInfo(env, "movie", id)));
  const cles = infos.map((info) => (info && info.imdb ? "movie/" + info.imdb : null));
  const gardes = await lireAvisGardes(env, cles.filter(Boolean));
  const now = Date.now();
  const retires = new Set(examines.filter((id, i) => {
    const d = cles[i] && gardes.get(cles[i]);
    return d && avisFrais(d, now) && d.avis.vf === false && !d.avis.mince && !(infos[i] && infos[i].abonnementVf);
  }));
  if (!classes.some((id) => retires.has(id))) return photo;
  // Les places libérées vont à la réserve (films triés le matin : sortis, en VF), jamais à la suite sans N° : elle n'a
  // pas été triée, son premier titre peut ne pas être sorti (Avengers : Doomsday N°20 le 10 décembre 2026, « AU
  // CINÉMA LE 16 DÉC. », après le retrait d'un film sans VF).
  const gardesTete = photo.ids.slice(0, RANGS).filter((id) => id > 0 && !retires.has(id));
  const tete = [...gardesTete, ...reserve.filter((id) => !retires.has(id))].slice(0, RANGS);
  const pris = new Set(tete);
  const suite = photo.ids.slice(RANGS).filter((id) => !pris.has(id));
  // Toujours 20 places (voir classerTendances) : réserve épuisée, les trous sont des 0, jamais un titre non trié.
  return { ...photo, ids: [...tete, ...Array(Math.max(0, RANGS - tete.length)).fill(0), ...suite] };
}

/** Les titres qui portent un N° sur la photo du jour (Map id → place), dans l'ordre. */
const titresClasses = (photo) => [...photo].filter(([id, i]) => id && i < RANGS).sort((a, b) => a[1] - b[1]).map(([id]) => id);

/**
 * Film arrivé chez soi : la date de dispoChezSoi passée (sortie numérique américaine, ou son estimation), ou déjà sur
 * une plateforme en France (en VF) ; la VF est vérifiée ensuite. Sans infos : gardé.
 */
function watchable(info, it, today) {
  if (!info.releases || info.plateformeFr) return true;
  const { date } = dispoChezSoi(info.releases, it.original_language, info.vod);
  return date ? date <= today : (it.release_date || "") <= addDays(today, -45);
}

/**
 * Rangée « Les plus attendus » : les films pas encore sortis que les Tendances écartent, dans le
 * même ordre (le buzz). Ils sont rares (2 ou 3 sur 20) : une seule page, lue sur les 10 premières
 * pages des tendances. Avec des filtres globaux (les tendances n'en acceptent pas) : les films à
 * venir les plus populaires d'après « discover ».
 */
const UPCOMING_PAGES = 10;
async function fetchUpcomingPage(env, ctx, kind, page, today, opts) {
  if (page > 1) return [];
  let found, lues;
  if (opts.filtered) {
    const params = sansClassif(discoverParams({ upcoming: true, discover: { sort_by: "popularity.desc", "vote_count.gte": 0 } }, kind, today, opts));
    params["primary_release_date.gte"] = maxDate(params["primary_release_date.gte"], addDays(today, 1));
    lues = [await tmdb(env, "/discover/movie", params, opts.lang)];
    found = lues[0].results || [];
  } else {
    lues = await Promise.all(Array.from({ length: UPCOMING_PAGES }, (_, i) =>
      tmdb(env, "/trending/movie/week", { page: i + 1 }, opts.lang)));
    const seen = new Set();
    found = lues.flatMap((d) => d.results || [])
      .filter((it) => !(it.release_date && it.release_date <= today) && !seen.has(it.id) && seen.add(it.id));
  }
  // Vide parce que TMDB n'a pas répondu : pas gardée, sinon la rangée disparaissait de Nuvio jusqu'à une heure.
  if (!found.length) return Object.assign([], { partial: lues.some((d) => !d.results) });
  const metas = await toMetas(env, ctx, found.slice(0, PAGE), kind, { ...opts, upcoming: true }, today);
  return metas.map(sansInternes);
}
