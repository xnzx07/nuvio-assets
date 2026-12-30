/** La recherche : mots, secours, idées de l'IA, Wikidata. */
import { animesDe } from "../anilist.js";
import { wikidataDe } from "../wikidata.js";
import { smartSearch, prepareWords, isExact, norm, capQuery, genreQuery, filmography, scoreOf } from "../search.js";
import { looksDescriptive, aiTitles, aiMiss, resolveTitles, AI_WAIT_MS } from "../ai.js";
import { AI_MAX, OBSCUR_VOTES, SEARCH_BUDGET, ASSETS } from "./constantes.js";
import { tmdb } from "./tmdb.js";


/** decodeURIComponent sans erreur : null pour un « % » mal formé (« search=%C3%28 » faisait planter l'addon). */
export const decode = (s) => { try { return decodeURIComponent(s); } catch (e) { return null; } };

export function parseExtra(segment) {
  const out = {};
  for (const part of (segment || "").split("&")) {
    const [k, ...v] = part.split("=");
    // Mal encodé : ignoré (une recherche illisible ne trouve rien, plutôt qu'une erreur 500).
    const key = decode(k), value = decode(v.join("="));
    if (key && value !== null) out[key] = value;
  }
  return out;
}

export const SEARCH = [
  // Avec « Afficher le type de catalogue » désactivé (réglage du guide), Nuvio affiche le nom seul.
  { id: "recherche-films", type: "movie", name: "Films" },
  { id: "recherche-series", type: "series", name: "Séries" },
];

// Vocabulaire des titres connus, pour corriger les fautes de frappe de la recherche
// (data/search-words.json, refait chaque nuit) : chargé une fois par instance du Worker.
let WORDS = null;
function searchWords() {
  if (!WORDS) {
    WORDS = fetch(`${ASSETS}/data/search-words.json`, { cf: { cacheTtl: 6 * 3600, cacheEverything: true } })
      .then((r) => (r.ok ? r.json() : null))
      .then(prepareWords)
      .catch(() => { WORDS = null; return null; });
  }
  return WORDS;
}

/** Date d'il y a trois ans (AAAA-MM-JJ) : avant, un titre presque sans votes est oublié. */
const ilYa3Ans = () => new Date(Date.now() - 3 * 365 * 24 * 3600 * 1000).toISOString().slice(0, 10);

/**
 * La recherche (chercher), le titre tapé en entier devant : « dans l'ombre » donnait « Dans l'ombre des Tudors »
 * d'abord, et un titre peu connu pris pour une description (« un homme en fuite ») disparaissait derrière les
 * propositions de Gemini. Identique en entier, article compris, à partir de deux mots (« nolan » garde ses films) ;
 * pas pour un genre ni pour une personne reconnue. Pas non plus un vieux titre presque sans votes devant un titre connu
 * qui contient les mots tapés : « silver surfer » mettait le court métrage de 1972 (1 vote) devant Les 4 Fantastiques
 * et le Surfer d'argent (8 700 votes). Un titre récent reste devant (« Dans l'ombre », 2024, 5 votes).
 */
export async function runSearch(env, type, query, page, opts, trace) {
  const vus = { titres: [], stats: {} };
  const trouves = await chercher(env, type, query, page, opts, trace, vus);
  const q = norm(capQuery(query));
  if (page !== 1 || q.split(" ").length < 2 || vus.stats.personne || genreQuery(query, type)) return trouves;
  const connuProche = trouves.some((it) => (it.vote_count || 0) >= 300 && scoreOf(query, it) >= 0.75);
  const oublie = (it) => (it.vote_count || 0) < 100 && (it.release_date || it.first_air_date || "9999") < ilYa3Ans();
  const identiques = vus.titres.filter((it) => it.poster_path && (it.vote_count > 0 || it.popularity >= 2)
    && [it.title, it.name, it.original_title, it.original_name].some((t) => t && norm(t) === q)
    && !(connuProche && oublie(it)));
  const seen = new Set();
  return [...identiques, ...trouves].filter((it) => !seen.has(it.id) && seen.add(it.id));
}

/**
 * Recherche tolérante (sigles, fautes, année, suites, personnes, studios) : voir search.js.
 * Avec GEMINI_API_KEY, l'IA prend le relais pour les descriptions (« le film où… ») et les
 * requêtes que la recherche classique ne reconnaît pas : voir ai.js.
 */
async function chercher(env, type, query, page, opts, trace, vus) {
  // Une requête très longue est coupée (100 caractères) : pour TMDB, Gemini et la correction des fautes.
  query = capQuery(query);
  const endpoint = `/search/${type === "series" ? "tv" : "movie"}`;
  let left = SEARCH_BUDGET;
  const none = Promise.resolve({});
  const search = (q, p, extra = {}) => {
    if (left-- <= 0) return none;
    const { language, ...rest } = extra;
    return tmdb(env, endpoint, { query: q, page: p, include_adult: "false", region: opts.region, ...rest }, language || opts.lang);
  };
  const api = (path, params = {}) => (left-- > 0 ? tmdb(env, path, params, opts.lang) : none);
  const stats = {};
  const classicSearch = () => smartSearch(query, page, search, type, api, { words: searchWords, region: opts.region, trace, stats });
  // Sans clé Gemini, l'IA ne fait que relire les réponses déjà en cache (aiTitles en lecture seule).
  if (page !== 1) {
    if (trace) trace.ai = "page suivante : recherche classique";
    return classicSearch();
  }
  // Une description : Gemini part tout de suite. Pas toute la recherche classique (une dizaine
  // d'appels TMDB pour rien) : seulement de quoi reconnaître un titre connu fait de ces mots
  // (« danse avec les loups »), qui garde alors la recherche classique.
  // « horreur années 80 », « comédie romantique » : un genre (et une époque), que la recherche classique sait lister.
  const descriptive = looksDescriptive(query) && !genreQuery(query, type);
  const aiOpts = { model: opts.aiModel, thinking: opts.aiThinking, fresh: opts.aiFresh };   // réglages de /debug/search
  const ai = descriptive ? aiTitles(env, opts.ctx, query, aiOpts) : null;
  let classic = [];
  if (descriptive) {
    const quick = await search(query, 1);
    vus.titres.push(...(quick.results || []));
    // Ou un titre tout neuf, encore peu noté mais dont on parle : « l'homme a la hotte » (le 2 décembre 2026, 19 votes),
    // pris pour une description à cause d'« homme », était remplacé par les propositions de Gemini.
    if ((quick.results || []).some((it) => isExact(query, it) && (it.vote_count >= 300 || it.popularity >= 5))) {
      if (trace) trace.ai = { descriptive, why: null, titreConnu: true };
      return classicSearch();
    }
  } else {
    classic = await classicSearch();
    vus.titres.push(...classic);
  }
  vus.stats = stats;
  // Titre connu, personne, saga ou studio : la recherche classique suffit, sans attendre Gemini
  // (s'il est déjà parti, il finit en arrière-plan et remplit son cache).
  const strong = stats.strong || new Set();
  // Seulement des titres obscurs qui contiennent le mot (« ichigo » : Ichigo 100%, 17 votes) : c'est peut-être un
  // personnage ou un surnom (Ichigo, le héros de Bleach), Gemini est consulté comme sans résultat.
  const connu = classic.some((it) => strong.has(it.id) && (it.vote_count || 0) >= OBSCUR_VOTES);
  // Seulement des titres approchants, aucun ne contient le mot tapé (« luffy » → Buffy, « eren » → Eden) : AniList
  // seulement (un personnage d'anime ?), pas Gemini, pour qu'une vraie faute de frappe (« inseption ») reste aussi rapide.
  const why = descriptive ? "description" : stats.sure ? null : !strong.size ? "rien de proche" : !connu ? "rien de connu"
    : stats.devine ? "titres approchants" : null;
  if (trace) trace.ai = { descriptive, sure: !!stats.sure, strong: strong.size, why };
  const court = !descriptive && norm(query).split(" ").length <= 4;
  if (!why) {
    // Sûre d'elle sans titre exact connu : une personne trouvée par TMDB (« jon snow » : un acteur ; « belmondo » :
    // Victor), ou des titres qui contiennent les mots (« jack sparrow » : un téléfilm obscur). Wikidata peut connaître
    // mieux, le personnage ou la personne la plus connue : ses titres passent devant, sauf s'il désigne la même
    // personne (« nolan »). Gardé 7 jours, sans quota.
    const exactConnu = classic.some((it) => isExact(query, it) && (it.vote_count || 0) >= 300);
    if (court && !exactConnu && ((stats.personne && !stats.personneConnue) || !stats.sure)) {
      const refs = await wikidataDe(query);
      if (refs === null) opts.partial = true;
      const autre = refs && refs.length && !(refs[0].type === "person" && refs[0].id === stats.personne);
      const wikiFound = autre ? await titresWikidata(refs, type, api) : [];
      if (trace) trace.ai.wikidata = refs === null ? "pas de réponse" : { refs: (refs || []).map((r) => `${r.type}:${r.id} (${r.nom})`), found: wikiFound.map((it) => it.title || it.name) };
      if (wikiFound.length) {
        const seen = new Set();
        return [...classic.filter((it) => stats.neufs && stats.neufs.has(it.id)), ...wikiFound, ...classic].filter((it) => !seen.has(it.id) && seen.add(it.id)).slice(0, AI_MAX);
      }
    }
    return classic;
  }
  // Les titres retrouvés (AniList, Gemini) d'abord, puis seulement les titres de la recherche classique
  // qui ressemblent à la requête (pas « Fils de personne » pour « des personnages bleus »). Un titre
  // obscur qui est exactement la requête (série toute nouvelle, encore peu notée) reste en tête.
  // Un titre tout neuf qui porte tous les mots tapés (stats.neufs), aussi : « jake paul doumbe » donnait d'abord les
  // titres proposés, le combat en dernier.
  const neufs = stats.neufs || new Set();
  const exact = classic.filter((it) => neufs.has(it.id) || (why === "rien de connu" && strong.has(it.id) && isExact(query, it)));
  const avecClassique = (found) => {
    const seen = new Set();
    return [...exact, ...found, ...classic.filter((it) => strong.has(it.id))]
      .filter((it) => !seen.has(it.id) && seen.add(it.id)).slice(0, AI_MAX);
  };
  // Quelques mots, pas une description : un anime par son nom japonais ou un personnage (« ichigo » : AniList, voir
  // anilist.js), sinon un personnage, un sigle ou une personne d'après Wikidata (« walter white », « got »,
  // « belmondo » : wikidata.js). Les deux en même temps, sans clé et sans quota Gemini ; Gemini seulement s'ils ne
  // trouvent rien pour ce type.
  if (court) {
    const [animes, refs] = await Promise.all([animesDe(query, env), wikidataDe(query)]);
    // Pas de réponse (panne, quota) : la page n'est pas gardée, la même recherche refaite leur redemandera.
    if (animes === null || refs === null) opts.partial = true;
    const aniFound = animes && animes.length ? await resolveTitles(animes, type, search, api) : [];
    if (trace) trace.ai.anilist = animes === null ? "pas de réponse" : { picks: animes.map((t) => `${t.title} (${t.year || "?"}, ${t.type})`),
      found: aniFound.map((it) => it.title || it.name) };
    if (aniFound.length) return avecClassique(aniFound);
    const wikiFound = refs && refs.length ? await titresWikidata(refs, type, api) : [];
    if (trace) trace.ai.wikidata = refs === null ? "pas de réponse" : { refs: refs.map((r) => `${r.type}:${r.id} (${r.nom})`),
      found: wikiFound.map((it) => it.title || it.name) };
    if (wikiFound.length) return avecClassique(wikiFound);
  }
  if (why === "titres approchants") return classic;
  const job = ai || aiTitles(env, opts.ctx, query, aiOpts);
  const answer = await Promise.race([job, new Promise((r) => setTimeout(() => r(null), AI_WAIT_MS))]);
  // Pas de réponse à temps ou erreur : la recherche classique, sans la garder en cache, pour que
  // la même recherche refaite profite de la réponse de Gemini (qui finit en arrière-plan). Sans clé
  // et rien en cache : la recherche classique, gardée (il n'y a rien de mieux à attendre).
  const miss = aiMiss(answer);
  if (miss) {
    if (miss !== "absent") opts.partial = true;
    if (trace) trace.ai.error = miss === "absent" ? "pas de clé Gemini, rien en cache" : answer ? answer.error : `pas de réponse en ${AI_WAIT_MS} ms`;
    return descriptive ? classicSearch() : classic;
  }
  const found = await resolveTitles(answer.titles, type, search, api);
  if (trace) {
    Object.assign(trace.ai, {
      model: answer.model, ms: answer.ms, cached: answer.cached, tried: answer.tried,
      picks: answer.titles, found: found.map((it) => ({ name: it.title || it.name, date: it.release_date || it.first_air_date, votes: it.vote_count })),
      tmdbCalls: SEARCH_BUDGET - Math.max(0, left),
    });
  }
  // Rien pour ce type à partir d'un titre mal écrit : la recherche classique telle quelle. Une
  // description, elle, n'a rien à voir avec les titres trouvés mot à mot (« la série avec le prof
  // de chimie » : Breaking Bad dans Séries, pas « La guerre des drogues » dans Films).
  if (!found.length && !descriptive) return classic;
  return avecClassique(found);
}

/**
 * Les titres TMDB des références de Wikidata (wikidata.js) pour ce type : les œuvres (fiche TMDB, au format d'un
 * résultat de recherche), ou la filmographie d'une personne, comme la recherche classique (filmography) — seulement
 * une personne du cinéma assez connue (pas Harry Truman, en images d'archives, pour « harry »).
 */
async function titresWikidata(refs, kind, api) {
  const media = kind === "series" ? "tv" : "movie";
  const personne = refs.find((r) => r.type === "person");
  if (personne) {
    const [p, credits] = await Promise.all([api(`/person/${personne.id}`), api(`/person/${personne.id}/${media}_credits`)]);
    if (!p || !["Acting", "Directing", "Writing"].includes(p.known_for_department) || (p.popularity || 0) < 1) return [];
    return filmography(p, credits || {}, kind).filter((it) => it.poster_path && it.vote_count > 0)
      .filter((it, i, all) => all.findIndex((x) => x.id === it.id) === i).slice(0, 15);
  }
  const fiches = await Promise.all(refs.filter((r) => r.type === media).map((r) => api(`/${media}/${r.id}`)));
  return fiches.filter((d) => d && d.id && d.poster_path && d.vote_count > 0)
    .map((d) => ({ ...d, genre_ids: (d.genres || []).map((g) => g.id) }));
}
