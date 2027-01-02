/** Les rangées « en VF » : candidats, tri, arrivées récentes. */
import { contentKey } from "../config.js";
import { CACHE_V, PAGE, dureeCatalogue } from "./constantes.js";
import { addDays } from "./saisons.js";
import { tmdb } from "./tmdb.js";
import { estimationsVod, bornesVod } from "./vod.js";
import { preparerAvis } from "./avis.js";
import { toMetas, sansInternes } from "./cartes.js";
import { discoverParams, maxDate, sansClassif, MAX_VF, VF_LOTS, VF_PAGES_TMDB } from "./rangees.js";
import { triCle, sha } from "./reponses.js";


/**
 * Rangées « Dispo depuis peu » / « Bientôt dispo » : films dont l'arrivée chez soi (dispoChezSoi : la sortie
 * numérique aux États-Unis, la même date que la fiche et l'affiche) tombe dans la fenêtre. Pour « Bientôt », on
 * ajoute les films encore sans date annoncée dont l'estimation (salle + la fenêtre de leur distributeur, voir
 * dispoChezSoi) tombe dans la fenêtre. Les recherches TMDB (sorties numériques ou en salle de tous pays dans la
 * fenêtre) ramènent de quoi trier : c'est la date de dispoChezSoi qui décide ensuite.
 */
export async function fetchVfPage(env, ctx, def, kind, page, today, opts) {
  const rangee = await rangeeVf(env, ctx, def, kind, today, opts);
  return rangee.slice((page - 1) * PAGE, page * PAGE);
}

/**
 * La rangée entière, triée, puis coupée en pages (fetchVfPage). Avant, chaque page de TMDB était triée à part : « Aucune
 * date » (Buddy) passait avant « Dispo le 10 nov. » (Malfaisante, page suivante), et Crawlers revenait dans deux pages.
 * Gardée comme une page de catalogue. Une fiche manquante (page incomplète) : pas gardée, relue à la page suivante.
 */
async function rangeeVf(env, ctx, def, kind, today, opts) {
  const cle = new Request(`https://rangee.cache/${CACHE_V}/${today}/${def.id}${def.digital && def.digital[0] > 0 ? "-v2" : ""}?k=${await sha(contentKey(opts.cfg))}`);
  const hit = await caches.default.match(cle).catch(() => null);
  const gardee = hit ? await hit.json().catch(() => null) : null;
  if (Array.isArray(gardee)) return gardee;
  const avant = opts.bilan ? opts.bilan.rates : 0;
  const metas = await trierRangeeVf(def, today, await fichesEnLots(env, ctx, await candidatsVf(env, def, kind, today, opts), kind, opts, today));
  if (metas.length && !(opts.bilan && opts.bilan.rates > avant)) {
    ctx.waitUntil(caches.default.put(cle, new Response(JSON.stringify(metas), { headers: { "Cache-Control": `public, max-age=${dureeCatalogue(metas)}` } })));
  }
  return metas;
}

/** Les films à examiner, de la popularité la plus forte à la plus faible : VF_LOTS lots de MAX_VF au plus. */
export async function candidatsVf(env, def, kind, today, opts) {
  const future = def.digital[0] > 0;
  // Filtres de la config (genres masqués, note mini, famille…) appliqués comme ailleurs.
  // Films de l'année : l'âge du mode famille sur chaque fiche (voir classifFamille).
  const base = sansClassif(discoverParams(def, kind, today, opts));
  base["primary_release_date.gte"] = maxDate(base["primary_release_date.gte"], addDays(today, -365));
  const [court, long] = bornesVod(await estimationsVod());
  const numeriques = [], autres = [];
  // Sorties numériques à venir (« Bientôt dispo ») : un film original de plateforme pas encore sorti (The Take,
  // À Contre-Sens 3 : Londres) a 0 vote chez TMDB jusqu'au jour J ; le filtre vote_count.gte les écartait tous.
  const baseNumerique = future ? Object.fromEntries(Object.entries(base).filter(([k]) => k !== "vote_count.gte")) : base;
  // Les sorties numériques en France à part, examinées d'abord : mêlées à celles du monde entier (les VF_PAGES_TMDB pages
  // les plus populaires), un film français n'était jamais lu (L'Inconnue, sortie le 24 décembre 2026, 5e page). Peu de votes
  // chez TMDB les premiers jours : le minimum de « Bientôt dispo » (10) pour « Dispo depuis peu », aucun avant la sortie.
  const enFrance = def.vostfr ? null : tmdb(env, "/discover/movie", { ...baseNumerique, page: 1, region: "FR", with_release_type: "4",
    ...(future ? {} : { "vote_count.gte": Math.min(Number(base["vote_count.gte"]) || 0, VOTES_FRANCE) }),
    "release_date.gte": addDays(today, future ? 0 : def.digital[0]), "release_date.lte": addDays(today, def.digital[1]) }, opts.lang);
  for (let page = 1; page <= VF_PAGES_TMDB; page++) {
    const parPage = { ...base, page };
    const reqs = [tmdb(env, "/discover/movie", { ...baseNumerique, page, with_release_type: "4",
      // « Bientôt dispo » : dès aujourd'hui, les sorties du jour pas encore en VF y restent (_jourJ).
      "release_date.gte": addDays(today, future ? 0 : def.digital[0]), "release_date.lte": addDays(today, def.digital[1]) }, opts.lang)];
    // Sorties en salle dont la sortie chez soi (annoncée ou estimée) peut tomber dans la fenêtre : de la plus longue à la
    // plus courte fenêtre des distributeurs (la même table que dispoChezSoi, déjà lue pour les fiches de la page). Pour
    // « Dispo depuis peu » aussi : la recherche de TMDB ignore une sortie numérique ajoutée le jour même (Verity, le 27
    // octobre) ; la date de la fiche décide ensuite.
    reqs.push(tmdb(env, "/discover/movie", { ...parPage, with_release_type: "3|2",
      "release_date.gte": addDays(today, def.digital[0] - long), "release_date.lte": addDays(today, def.digital[1] - court) }, opts.lang));
    // « Bientôt dispo » : aussi les films déjà sortis chez soi (depuis moins de 90 jours) mais pas encore en VF, d'après
    // leurs sources (The Weight) — la fiche dit « Pas encore en VF » : ils ont leur place ici, à la fin.
    if (future) reqs.push(tmdb(env, "/discover/movie", { ...parPage, with_release_type: "4",
      "release_date.gte": addDays(today, -90), "release_date.lte": today }, opts.lang));
    const lists = await Promise.all(reqs);
    numeriques.push(lists[0]);
    autres.push(...lists.slice(1));
    if (lists.every((d) => !(d.total_pages > page))) break;
  }
  // « Bientôt » : aussi les films des tendances encore au cinéma (retirés des Tendances), que
  // « discover » laisse parfois passer (trop peu de votes). Pas avec des filtres : les tendances
  // n'en acceptent pas.
  if (future && !opts.filtered) {
    const tendances = await Promise.all([1, 2].map((p) => tmdb(env, "/trending/movie/week", { page: p }, opts.lang)));
    tendances.forEach((d) => autres.push({ results: (d.results || []).filter((it) => it.release_date && it.release_date <= today && it.release_date >= addDays(today, -120)) }));
  }
  const seen = new Set(), merged = [];
  const parPopularite = (l) => l.flatMap((d) => d.results || []).sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  // « Dispo depuis peu » : les sorties numériques de la fenêtre d'abord, les sorties en salle ensuite (des films encore
  // au cinéma, plus populaires, en chassaient L'Île des Souvenirs).
  // Et avant eux, ceux dont on vient de voir la VFF arriver, d'après les avis gardés : sortis chez soi depuis des mois, ou
  // trop peu populaires, aucune recherche de TMDB ne les ramenait.
  if (!future && !def.vostfr && !opts.filtered) {
    // Le minimum de votes de la rangée vaut aussi pour eux (téléfilms inconnus, catch), sauf un film assez populaire : il
    // était dans « Bientôt dispo » et ne doit pas disparaître le jour où sa VF arrive (Lilo & Scratch, 1er janvier 2027).
    for (const it of (await vffRecentes(env, addDays(today, def.digital[0]), opts.lang)).filter((x) => (x.vote_count || 0) >= (base["vote_count.gte"] || 0) || (x.popularity || 0) >= POP_A_VENIR)) {
      seen.add(it.id);
      merged.push(it);
    }
  }
  // Dans les deux rangées, les dates numériques d'abord : mêlés par popularité, les films en salle chassaient de
  // « Bientôt dispo » ceux dont la date est annoncée (Klara et le Soleil, NAZA). « Bientôt » : un lot de plus.
  // Sans vote_count.gte sur les sorties numériques à venir, garder un minimum de popularité (POP_A_VENIR) pour écarter
  // les courts-métrages et téléfilms inconnus (pop < 1) tout en gardant les originaux de plateforme (The Take, pop 8).
  const votesMin = Number(base["vote_count.gte"]) || 0;
  const connu = (it) => !future || (it.vote_count || 0) >= votesMin || (it.popularity || 0) >= POP_A_VENIR;
  [...parPopularite(enFrance ? [await enFrance] : []).filter(connu), ...parPopularite(numeriques).filter(connu), ...parPopularite(autres)]
    .forEach((it) => { if (!seen.has(it.id)) { seen.add(it.id); merged.push(it); } });
  return merged.slice(0, MAX_VF * (future ? VF_LOTS + 1 : VF_LOTS));
}

const VOTES_FRANCE = 10;   // votes TMDB au moins, pour une sortie numérique en France (candidatsVf)
const POP_A_VENIR = 3;     // popularité TMDB au moins pour un film à venir à 0 vote (originaux plateforme)
// Fiches retrouvées au plus par leur identifiant IMDb : un appel chacune, dans les 50 d'une requête.
const VFF_RECENTES_MAX = 25;

/**
 * Les films (au format d'une recherche TMDB) dont on a vu la VFF arriver depuis « depuis » (vffDepuis), les plus récents
 * d'abord. Pas vffVu : c'est le plus souvent le premier jour où on a regardé (170 films récents le 3 décembre 2026).
 */
async function vffRecentes(env, depuis, lang) {
  if (!env.LIENS) return [];
  try {
    await preparerAvis(env);
    const jourVff = "json_extract(avis, '$.vffDepuis')";
    const { results } = await env.LIENS.prepare(`SELECT cle FROM avis_vf WHERE cle LIKE 'movie/%' AND json_extract(avis, '$.vff') AND ${jourVff} >= ?1 ORDER BY ${jourVff} DESC LIMIT ?2`)
      .bind(depuis, VFF_RECENTES_MAX).all();
    const trouves = await Promise.all((results || []).map((r) => tmdb(env, `/find/${r.cle.slice("movie/".length)}`, { external_source: "imdb_id" }, lang)
      .then((d) => (d.movie_results || [])[0], () => null)));
    return trouves.filter((it) => it && it.poster_path !== null);
  } catch (e) {
    console.warn(`VFF récentes : ${e && e.message}`);
    return [];
  }
}

/**
 * Les fiches des candidats (champs internes compris), par lots de MAX_VF : chaque lot dans un appel de l'addon à lui-même
 * (liaison SELF, /rangee/lot : son budget de 50 appels sortants), sinon ici même (Docker, sans limite).
 */
async function fichesEnLots(env, ctx, films, kind, opts, today) {
  const lots = [];
  for (let i = 0; i < films.length; i += MAX_VF) lots.push(films.slice(i, i + MAX_VF));
  const lus = await Promise.all(lots.map(async (items) => {
    if (env.SELF) {
      try {
        const res = await env.SELF.fetch("https://self/rangee/lot", { method: "POST", headers: { "Content-Type": "application/json", "x-tri": await triCle(env) },
          body: JSON.stringify({ items, region: opts.region, today }) });
        if (res.ok) {
          const d = await res.json();
          if (opts.bilan) { opts.bilan.vus += d.vus || 0; opts.bilan.rates += d.rates || 0; }
          return d.metas;
        }
      } catch (e) { /* ici même */ }
    }
    return toMetas(env, ctx, items, kind, { ...opts, lireSources: true }, today);
  }));
  return lus.flat();
}

/** Ceux de la fenêtre, dans l'ordre de la rangée, sans les champs internes. */
function trierRangeeVf(def, today, metas) {
  const future = def.digital[0] > 0;
  const from = addDays(today, def.digital[0]), to = addDays(today, def.digital[1]);
  // « Dispo depuis peu » : une date estimée passée compte si les sources confirment la VF (la fiche TMDB, gardée un jour,
  // peut ne pas encore avoir la sortie numérique : Verity le 27 octobre).
  // Et une VFF prouvée par ses sources avant la date annoncée (Heart of the Beast : TRUEFRENCH et VF2 le 5 novembre, date
  // officielle le 10) : dispo depuis aujourd'hui.
  // La VFF arrivée après la date (en avance sur la date française, ou après une sortie en VO seulement) : rangée au jour
  // de son arrivée (vffDepuis), en tête de la rangée le jour même (Resident Evil, en VO le 3 novembre, en VFF le 11).
  const arrivee = (m) => (!future && m._vffDepuis && m._vffDepuis <= today && m._vffDepuis > (m._digital || m._guess || "") ? m._vffDepuis : "");
  const when = (m) => arrivee(m) || (future && (m._vffLe || m._voVff)) || (!future && m._vffSur && m._digital > today ? today : m._digital)
    || (future || m._vfLu ? m._guess : "");
  // « Bientôt dispo » : à la fin, ceux dont on ne sait pas quand la VF viendra (pas encore en VF, doute sans date française).
  const sansDate = (m) => (m._vo && !m._voVff) || (m._vfq && !m._vffLe);
  // Et avant tous, ceux qui sortent aujourd'hui sans VF sûre (_jourJ).
  const rang = (m) => (m._jourJ ? 0 : sansDate(m) ? 2 : 1);
  // « Sorties en VOSTFR » (rangée à cocher) : l'inverse de « Dispo depuis peu », les films déjà chez soi dont les sources
  // n'ont pas la VF (_vo), du plus récent au plus ancien ; ceux qui l'ont reçue depuis en sortent d'eux-mêmes.
  if (def.vostfr) {
    const chezSoi = (m) => m._digital || m._guess || "";
    return metas.filter((m) => m._vo && chezSoi(m) >= from).sort((a, b) => (chezSoi(a) === chezSoi(b) ? 0 : chezSoi(a) > chezSoi(b) ? -1 : 1)).map(sansInternes);
  }
  return metas
    .filter((m) => (when(m) && when(m) >= from && when(m) <= to) || (future && (m._vo || m._vfq)))
    .filter((m) => future || (m._vf && !m._vfq))   // « Dispo depuis peu » : seulement ceux qui ont sûrement une VF
    // « Bientôt dispo » : sans ceux déjà regardables en VF (sources VF, ou plateforme en France : date TMDB en retard).
    .filter((m) => !(future && m._dejaVf && !m._vfq))
    // « Bientôt dispo » : les dates les plus proches d'abord, « Aucune date » et le doute sans date française à la fin.
    .sort((a, b) => (future ? (rang(a) !== rang(b) ? rang(a) - rang(b) : when(a) === when(b) ? 0 : when(a) < when(b) ? -1 : 1) : when(a) === when(b) ? 0 : when(a) > when(b) ? -1 : 1))
    .map(sansInternes);
}
