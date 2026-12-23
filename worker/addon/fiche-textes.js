/** Les phrases de la fiche : saga, saison suivante, durée, sources, « pour qui ». */
import { norm } from "../search.js";
import { aiRenewal } from "../ai.js";
import { addDays } from "./saisons.js";
import { tmdb } from "./tmdb.js";
import { shortDate } from "./notes-series.js";
import { GENRE_NAMES, FILLERS } from "./cartes.js";
import { sha } from "./reponses.js";


export const STATUS_FR = {
  "Returning Series": "En cours", Ended: "Terminée", Canceled: "Annulée", "In Production": "En production",
  Planned: "Annoncée", Pilot: "Pilote", Released: "Sorti", "Post Production": "Bientôt",
};

export const EPISODE_ATTENTE_MS = 4000, EPISODE_FENETRE_JOURS = 3;
/**
 * TMDB date un épisode au jour de sa diffusion américaine ; chez soi la VFF arrive parfois avant (Dexter : Résurrection
 * S2É7, « Sort demain » alors que 10 sources VFF 4K étaient là). Le prochain épisode pas encore sorti, s'il sort dans les
 * 3 jours : une seule lecture, chez Lumio seulement et dans son propre plafond (EPISODES_PLAFOND, 12 par jour, jamais
 * StreamFusion), l'avis gardé comme les autres (3 h tant qu'il dit non). Une VFF prouvée (vff) : l'épisode est sorti, au
 * jour où on l'a vu arriver (vffDepuis), sinon aujourd'hui. Sans elle, la date de TMDB reste.
 * videos : celles de la fiche, triées (modifiées sur place). lire(clé) → l'avis, ou undefined. Rend l'épisode avancé
 * ({ season, episode, released }), undefined si rien, null en cas d'attente dépassée (avis pas encore là).
 */
export async function episodeEnAvance(videos, imdb, today, lire) {
  if (!/^tt\d{1,10}$/.test(imdb || "")) return undefined;
  const limite = addDays(today, EPISODE_FENETRE_JOURS);
  const prochain = videos.find((v) => v.season > 0 && v.released && !v._aired);
  if (!prochain) return undefined;
  const jour = prochain.released.slice(0, 10);
  if (jour <= today || jour > limite) return undefined;
  const a = await lire(`series/${imdb}:${prochain.season}:${prochain.episode}`);
  if (a === null) return null;
  if (!a || !a.vf || !a.vff) return undefined;
  const depuis = [a.vffDepuis, a.vffVu].find((j) => typeof j === "string" && j <= today) || today;
  prochain.released = `${depuis}T00:00:00.000Z`;
  prochain._aired = true;
  return { season: prochain.season, episode: prochain.episode, released: prochain.released };
}

// Attente maximale des lignes écrites par l'IA (rappel, « pour qui », saison commandée) à la première
// ouverture d'une fiche. Gemini lent ou saturé (un modèle met 5 s à passer la main au suivant) : la fiche
// part sans elles et n'est pas gardée ; elles finissent d'arriver en cache (6 mois) pour l'ouverture suivante.
export const FICHE_AI_WAIT_MS = 2000;

/** « 7 nov. », ou « 7 nov. 2027 » hors de l'année en cours. */
const dateFr = (iso, today) => `${shortDate(iso)}${iso.slice(0, 4) !== today.slice(0, 4) ? ` ${iso.slice(0, 4)}` : ""}`;
// Point final, sauf après un mois abrégé (« le 15 déc. », pas « le 15 déc.. »).
export const dot = (text) => (text.endsWith(".") ? text : `${text}.`);

/**
 * Film d'une saga : le film suivant (sorti, daté ou seulement annoncé), ou « pas de suite annoncée »
 * pour le dernier. D'après la collection TMDB, où les suites annoncées figurent, datées ou non.
 */
export function sagaFollow(parts, d, today) {
  const order = [...parts.filter((p) => p.release_date).sort((a, b) => a.release_date.localeCompare(b.release_date)),
    ...parts.filter((p) => !p.release_date)];
  const i = order.findIndex((p) => p.id === d.id);
  if (i < 0) return "";
  const next = order[i + 1];
  if (!next) return "🏁 Pas de suite annoncée pour l'instant.";
  const title = `« ${next.title || next.original_title} »`;
  if (!next.release_date) return `🔜 Une suite est annoncée : ${title}, pas encore de date.`;
  if (next.release_date > today) return dot(`🔜 La suite : ${title}, sortie prévue le ${dateFr(next.release_date, today)}`);
  return `➡️ La suite : ${title} (${next.release_date.slice(0, 4)}).`;
}

/**
 * Série : terminée, annulée, prochaine saison datée ou annoncée, ou pas encore terminée sans date.
 * Rien pendant une saison en cours (le prochain épisode est déjà en tête du résumé).
 */
export function seriesFollow(d, today) {
  const say = (text) => ({ text });
  if (d.status === "Ended") return say("🏁 Série terminée : il n'y aura pas de suite.");
  if (d.status === "Canceled") return say("❌ Série annulée : il n'y aura pas de suite.");
  if (d.status !== "Returning Series") return null;
  const last = d.last_episode_to_air, next = d.next_episode_to_air;
  const lastSeason = last ? last.season_number : 0;
  if (next && next.season_number > lastSeason && next.air_date) return say(dot(`🔜 Saison ${next.season_number} : à partir du ${dateFr(next.air_date, today)}`));
  if (next) return null;
  const coming = (d.seasons || []).find((x) => x.season_number > lastSeason);
  if (coming) {
    if (coming.air_date && coming.air_date > today) return say(dot(`🔜 Saison ${coming.season_number} : à partir du ${dateFr(coming.air_date, today)}`));
    // Annoncée sans date chez TMDB : la presse en a souvent une (« mars 2027 »), les actualités la donneront.
    return { text: `🔜 Saison ${coming.season_number} annoncée, pas encore de date.`, unsure: true, announced: true, season: coming.season_number };
  }
  // TMDB ne sait pas si la saison suivante est commandée : les actualités trancheront (aiRenewal).
  return { text: `🔜 Pas encore terminée : aucune date pour la saison ${lastSeason + 1}.`, unsure: true, season: lastSeason + 1 };
}

// Nom du logiciel (et de son dépôt) pour Wikimedia : le même pour l'instance principale et les copies.
const WIKI_HEADERS = { "User-Agent": "CatalogueFR/1.0 (+https://github.com/xnzx07/nuvio-assets)" };
const WIKI_CACHE = { cacheTtl: 86400, cacheEverything: true };
// Phrases de l'article qui parlent de la suite : renouvellement, annulation, dernière saison.
const WIKI_NEWS = /renew|cancel|final season|last season|conclud|will end|ended|season (premiere|finale)|upcoming|in production|filming|ordered/i;

/**
 * Extraits de l'article Wikipédia anglais d'une série (mis à jour vite après chaque annonce) :
 * le début de l'article et les phrases sur la suite. Titre trouvé par l'identifiant Wikidata de TMDB.
 */
export async function wikiNews(wikidataId) {
  if (!/^Q\d+$/.test(wikidataId || "")) return "";
  const wd = await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${wikidataId}&props=sitelinks&sitefilter=enwiki&format=json`,
    { headers: WIKI_HEADERS, cf: WIKI_CACHE }).then((r) => (r.ok ? r.json() : null), () => null);
  const title = (((((wd || {}).entities || {})[wikidataId] || {}).sitelinks || {}).enwiki || {}).title;
  if (!title) return "";
  const wp = await fetch(`https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&titles=${encodeURIComponent(title)}`,
    { headers: WIKI_HEADERS, cf: WIKI_CACHE }).then((r) => (r.ok ? r.json() : null), () => null);
  const page = Object.values(((wp || {}).query || {}).pages || {})[0] || {};
  const text = String(page.extract || "");
  if (!text) return "";
  const intro = text.split(/\n\s*\n/)[0].slice(0, 1500);
  const news = text.replace(/^=+.*=+$/gm, "").split(/(?<=[.!?])\s+/).filter((x) => WIKI_NEWS.test(x) && !intro.includes(x));
  return [intro, ...news].join("\n").slice(0, 5000);
}

/** Saison suivante commandée ou non, et sa date, d'après une recherche Google et Wikipédia lus par Gemini. */
export async function renewalOf(env, ctx, d, season, today) {
  const news = await wikiNews(d.external_ids && d.external_ids.wikidata_id);
  const last = d.last_episode_to_air;
  const prompt = [
    `Série : « ${d.name} » (titre original : ${d.original_name}, depuis ${(d.first_air_date || "").slice(0, 4)}).`,
    `Dernière saison diffusée : saison ${season - 1}${last && last.air_date ? `, dernier épisode le ${last.air_date}` : ""}. Question : qu'en est-il de la saison ${season}, et quand sort-elle ? Date du jour : ${today}.`,
    news ? `Extraits de Wikipédia :\n${news}` : "",
  ].filter(Boolean).join("\n");
  return aiRenewal(env, ctx, `tv-${d.id}-s${season}`, prompt, Boolean(news));
}

const MOIS_FR = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/**
 * Date de sortie annoncée d'une saison (AAAA-MM-JJ, AAAA-MM ou AAAA, voir aiRenewal), si elle est encore à venir :
 * { day: true, text: « 12 mars 2027 » } ou { day: false, text: « prévue en mars 2027 » / « prévue en 2027 » } ; null sinon.
 */
export function seasonWhen(date, today) {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(date || "");
  if (!m) return null;
  if (m[3]) return date > today ? { day: true, text: dateFr(date, today) } : null;
  if (m[2]) return `${m[1]}-${m[2]}` >= today.slice(0, 7) ? { day: false, text: `prévue en ${MOIS_FR[Number(m[2]) - 1]} ${m[1]}` } : null;
  return m[1] >= today.slice(0, 4) ? { day: false, text: `prévue en ${m[1]}` } : null;
}

/**
 * Ligne « suite » d'après les actualités : commandée, annulée, terminée ou en attente. Saison déjà
 * annoncée chez TMDB (follow.announced) : on n'y ajoute que la date, sans jamais la dire « pas commandée ».
 */
export function renewalNote(r, season, follow, today) {
  const more = r.detail ? ` : ${r.detail}` : "";
  const stopped = r.status === "ANNULEE" || r.status === "TERMINEE";
  const when = !stopped && today ? seasonWhen(r.date, today) : null;
  // Formes lues par Kalyo (fiche/reperes.ts) : « Saison 2 : à partir du … », « Saison 2 annoncée, … ».
  if (when && when.day) return dot(`🔜 Saison ${season} : à partir du ${when.text}`);
  if (when) return `🔜 Saison ${season} annoncée, ${when.text}.`;
  if (follow && follow.announced) return follow.text;
  if (r.status === "RENOUVELEE") return `🔜 Saison ${season} commandée${more}.`;
  if (r.status === "ANNULEE") return `❌ Série annulée : il n'y aura pas de saison ${season}.`;
  if (r.status === "TERMINEE") return "🏁 Série terminée : il n'y aura pas de suite.";
  return `⏸️ Saison ${season} pas encore commandée${more}.`;
}

/**
 * Scène pendant ou après le générique. code : la note d'aftercredits.com (data/scenes-generique.json : « p » pendant,
 * « a » après, « pa » les deux, « s » une scène sans plus de précision, « 0 » aucune) ; sans elle, les mots-clés TMDB.
 */
export function creditsScene(keywords, code) {
  if (code === "0") return "🎬 Pas de scène après le générique : tu peux partir.";
  if (code === "s") return "🎬 Il y a une scène pendant ou après le générique.";
  const during = code ? code.includes("p") : keywords.includes("duringcreditsstinger");
  const after = code ? code.includes("a") : keywords.includes("aftercreditsstinger");
  if (during && after) return "🎬 Reste jusqu'au bout : il y a des scènes pendant et après le générique.";
  if (after) return "🎬 Reste après le générique : il y a une scène.";
  if (during) return "🎬 Il y a une scène pendant le générique.";
  return "";
}

// Œuvre adaptée (mots-clés TMDB) et métiers TMDB de son auteur.
const SOURCES = [
  [/based on (novel or book|young adult novel)/, "du roman"], [/based on short story/, "de la nouvelle"],
  [/based on manga/, "du manga"], [/based on (comic|graphic novel)/, "de la bande dessinée"],
  [/based on video game/, "du jeu vidéo"], [/based on play or musical/, "de la pièce"],
];
const AUTHOR_JOBS = new Set(["Novel", "Book", "Author", "Short Story", "Comic Book", "Graphic Novel"]);
const de = (name) => (/^[aeiouyhâàéèêîïôûAEIOUYHÂÀÉÈÊÎÏÔÛ]/.test(name) ? `d'${name}` : `de ${name}`);

/** « Adapté du roman de Stephen King », « Tiré d'une histoire vraie »… */
export function sourceNote(keywords, crew) {
  const kw = keywords.join("|");
  const src = SOURCES.find(([re]) => re.test(kw));
  const real = /based on (true story|real events|memoir or autobiography)|biography/.test(kw);
  // L'auteur : le plus connu de la liste (TMDB y range aussi les traducteurs : The Witcher donnait
  // « David French et Danusia Stok » au lieu d'Andrzej Sapkowski), en alphabet latin seulement
  // (TMDB n'a parfois que « 岸本斉史 » pour Masashi Kishimoto).
  const authors = crew.filter((c) => AUTHOR_JOBS.has(c.job) && /^[A-Za-zÀ-ÿ]/.test(c.name || ""))
    .sort((a, b) => (b.popularity || 0) - (a.popularity || 0)).slice(0, 1).map((c) => c.name);
  const parts = [];
  if (src) parts.push(`Adapté ${src[1]}${authors.length ? ` ${de(authors.join(" et "))}` : ""}`);
  if (real) parts.push(parts.length ? "tiré d'une histoire vraie" : "Tiré d'une histoire vraie");
  return parts.length ? `📖 ${parts.join(", ")}.` : "";
}

const duration = (min) => (min >= 600 ? `${Math.round(min / 60)} h`
  : `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, "0")}` : ""}`);

/** « Tout voir : 62 h (5 saisons, 50 épisodes) », d'après les épisodes déjà sortis. */
export function seriesTime(videos, d) {
  const aired = videos.filter((v) => v.season > 0 && v._aired);
  if (aired.length < 2) return "";
  const usual = (d.episode_run_time || [])[0] || 0;
  const minutes = aired.reduce((t, v) => t + (v._minutes || usual), 0);
  if (!minutes) return "";
  const seasons = new Set(aired.map((v) => v.season)).size;
  return `⏳ Tout voir : ${duration(minutes)} (${seasons} saison${seasons > 1 ? "s" : ""}, ${aired.length} épisodes).`;
}

/** « La saga entière : 21 h (8 films) », films déjà sortis (une fiche TMDB par film, en cache). */
export async function sagaTime(env, saga, d, lang) {
  if (saga.length > 12) return "";
  const runtimes = await Promise.all(saga.map((p) => (p.id === d.id ? d.runtime
    : tmdb(env, `/movie/${p.id}`, {}, lang).then((x) => x.runtime))));
  if (runtimes.some((r) => !r)) return "";
  return `⏳ La saga entière : ${duration(runtimes.reduce((t, r) => t + r, 0))} (${saga.length} films).`;
}

/** Les 3 épisodes les mieux notés d'une saison (au moins 6 épisodes sortis et notés), pour l'étoile. */
export function bestEpisodes(episodes, today) {
  const rated = episodes.filter((e) => e.air_date && e.air_date <= today && (e.vote_count || 0) >= 5);
  if (rated.length < 6) return new Set();
  return new Set([...rated].sort((a, b) => b.vote_average - a.vote_average || b.vote_count - a.vote_count)
    .slice(0, 3).map((e) => e.episode_number));
}

/** « 26,97,136-140 » → Set {26, 97, 136, …, 140} (5000 numéros au plus). */
function plagesEnEnsemble(texte) {
  const out = new Set();
  for (const [, a, b] of String(texte || "").matchAll(/(\d+)(?:\s*-\s*(\d+))?/g)) {
    for (let k = Number(a); k <= Number(b || a) && out.size < 5000; k++) out.add(k);
  }
  return out;
}

/**
 * Numéros des épisodes de remplissage d'un anime (numérotation continue), d'après animefillerlist.com : le fichier de la
 * nuit (data/fillers.json, séries reliées à TMDB par leur titre anglais). Une série absente du fichier n'en a pas (ou
 * n'a pas pu être reliée) : null. Fichier illisible : l'ancienne façon, la page du site devinée depuis le titre.
 */
export async function fillerEpisodes(d) {
  const table = await FILLERS.lire();
  if (table) return d.id != null && table[d.id] ? plagesEnEnsemble(table[d.id]) : null;
  const slugs = [...new Set([d.name, d.original_name].map((n) => norm(n).replace(/ /g, "-")).filter(Boolean))];
  for (const slug of slugs) {
    const html = await fetch(`https://www.animefillerlist.com/shows/${slug}`, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; CatalogueFR)" },
      cf: { cacheTtl: 7 * 86400, cacheEverything: true },
    }).then((r) => (r.ok ? r.text() : ""), () => "");
    const m = /<div class="filler">([\s\S]*?)<\/div>/.exec(html);
    if (!m) continue;
    return plagesEnEnsemble(m[1].replace(/<[^>]+>/g, " "));
  }
  return null;
}

/** Ce que Gemini sait de l'œuvre pour « pour qui » et « à savoir ». */
export function profilePrompt(d, movie, keywords, cert) {
  return [
    `${movie ? "Film" : "Série"} : « ${d.title || d.name} » (titre original : ${d.original_title || d.original_name}, ${(d.release_date || d.first_air_date || "").slice(0, 4)}).`,
    `Genres : ${(d.genres || []).map((g) => g.name).join(", ") || "?"}.`,
    cert ? `Classification en France : ${cert}.` : "",
    keywords.length ? `Mots-clés : ${keywords.slice(0, 20).join(", ")}.` : "",
    `Résumé : ${d.overview || "?"}`,
  ].filter(Boolean).join("\n");
}

/**
 * L'œuvre à rappeler avant celle-ci → { id, label, prompt }, ou null :
 *   - film d'une saga : le film précédent de la saga (assez connu pour que Gemini le connaisse) ;
 *   - série : la saison d'avant la saison en cours (ou d'avant celle qui va commencer), racontée
 *     d'après les résumés de ses épisodes (rien d'inventé).
 */
export function previousWork(d, movie, saga, videos) {
  if (movie) {
    const i = (saga || []).findIndex((p) => p.id === d.id);
    const p = i > 0 ? saga[i - 1] : null;
    if (!p || (p.vote_count || 0) < 300) return null;
    const year = p.release_date.slice(0, 4);
    return {
      id: `movie-${p.id}`,
      label: `Rappel de « ${p.title} » (${year})`,
      prompt: `Film à raconter : « ${p.title} » (titre original : ${p.original_title}, ${year}).\nSynopsis : ${p.overview || "?"}\nLa suite qu'on va regarder : « ${d.title} ».`,
    };
  }
  const next = d.next_episode_to_air, last = d.last_episode_to_air;
  const current = next && next.episode_number === 1 ? next.season_number : last && last.season_number;
  if (!current || current < 2) return null;
  const season = current - 1;
  const eps = (videos || []).filter((v) => v.season === season && v.overview);
  // Sans résumés d'épisodes, seulement une série assez connue pour que Gemini la connaisse.
  if (eps.length < 2 && (d.vote_count || 0) < 300) return null;
  const clean = (t) => t.replace(/^⭐ /, "").replace(/ \(remplissage\)$/, "");
  return {
    id: `tv-${d.id}-s${season}`,
    label: `Rappel de la saison ${season}`,
    prompt: [`Série : « ${d.name} » (titre original : ${d.original_name}), saison ${season} à raconter.`,
      eps.length >= 2 ? `Résumés des épisodes :\n${eps.map((e) => `${e.episode}. ${clean(e.title)} : ${e.overview}`).join("\n")}` : ""]
      .filter(Boolean).join("\n").slice(0, 12000),
  };
}

/** Ce que Gemini lit d'un titre pour son « pour qui » de rangée (fiche TMDB : genres en objets ; liste : genre_ids). */
export const profileText = (series, it) => [
  `${series ? "Série" : "Film"} : « ${it.title || it.name} » (titre original : ${it.original_title || it.original_name}, ${(it.release_date || it.first_air_date || "").slice(0, 4)}).`,
  `Genres : ${(it.genre_ids || (it.genres || []).map((g) => g.id)).map((g) => GENRE_NAMES[g]).filter(Boolean).join(", ") || "?"}.`,
  `Résumé : ${(it.overview || "?").slice(0, 600)}`,
].join("\n");

/**
 * Prépare en arrière-plan le « pour qui » et le « à savoir » des titres d'une page, en une seule
 * question à Gemini : le hero de Nuvio, qui charge la fiche de chaque titre survolé, les trouve prêts.
 * Passe par un appel de l'addon à lui-même (liaison SELF de wrangler.toml), qui a son propre budget
 * d'appels : une page de rangée en utilise déjà une vingtaine sur les 50 permis.
 */
export function prefetchProfiles(env, ctx, results, kind) {
  if (!env.GEMINI_API_KEY || !env.SELF || !ctx || !results || !results.length) return;
  // Seulement les identifiants : l'appel relit lui-même chaque titre dans TMDB (un texte venu de la
  // requête irait tel quel à Gemini, et sa réponse, en cache, serait lue par tout le monde).
  const items = results.slice(0, 20).map((it) => ({ key: `${kind === "series" ? "tv" : "movie"}-${it.id}`, id: it.id }));
  ctx.waitUntil((async () => {
    const headers = { "Content-Type": "application/json", "x-prefetch": await sha(env.GEMINI_API_KEY) };
    await env.SELF.fetch("https://self/prefetch/profiles", { method: "POST", headers, body: JSON.stringify({ key: env.GEMINI_API_KEY, items }) });
  })().catch(() => {}));
}
