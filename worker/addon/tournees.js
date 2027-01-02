/** Les tournées qui relisent la VF : films à venir, trackers. */
import { trackersRegles, connexion, fichiersDuFilm, premiereVff, vffFranche } from "../trackers.js";
import { sha256 } from "../outils-serveur.js";
import { JOUR_PARIS, HEURE_PARIS, parisToday, addDays } from "./saisons.js";
import { tmdb } from "./tmdb.js";
import { shortDate } from "./notes-series.js";
import { avisUtile, douteux, SF_MAX, AVIS_FORMAT, lignesParCle, preparerAvis, lireAvisGardes, garderAvis, avisDuJour, lireVf } from "./avis.js";
import { PLAFONDS } from "./plafonds.js";
import { HEADERS } from "./reponses.js";


/**
 * /sf/{movie|series}/{tt…|tt…:saison:1}.json : l'avis VF du jour (Lumio, sinon StreamFusion) pour un titre récent,
 * demandé par le service d'affiches (avec la clé RELAIS_KEY : sans elle, refusé). { vf, sources, qualite? } ;
 * { plafond: true } (les plafonds du jour sont atteints) ; { erreur: true } (pas de réponse). Gardé comme le dit
 * avisDuJour : un titre n'est redemandé, d'où qu'il vienne, qu'une fois son avis périmé.
 */
export async function routeStreamFusion(request, env, cle) {
  const entete = { ...HEADERS, "Cache-Control": "no-store" };
  if (!env.RELAIS_KEY || (await sha256(request.headers.get("X-Relais-Cle") || "")) !== (await sha256(env.RELAIS_KEY))) {
    return new Response(JSON.stringify({ error: "refusé" }), { status: 403, headers: entete });
  }
  // ?garde=1 : relit uniquement l'avis déjà gardé en base (sans appeler Lumio ni StreamFusion), pour récupérer
  // franche et vffDepuis quand Torrentio voit déjà la VFF (ex. film indépendant vérifié sur les trackers).
  if (new URL(request.url).searchParams.get("garde") === "1") {
    const gardes = await lireAvisGardes(env, [cle]);
    const { vffVu, ...a } = (gardes.get(cle) || {}).avis || {};
    return new Response(JSON.stringify(a), { headers: entete });
  }
  const { avis, plafond } = await avisDuJour(env, [cle]);
  // vffVu (le premier jour vu) ne sert qu'aux fiches de l'addon (releaseNote) : pas aux affiches.
  const { vffVu, ...a } = avis.get(cle) || {};
  return new Response(JSON.stringify(Object.keys(a).length ? a : (plafond ? { plafond: true } : { erreur: true })), { headers: entete });
}

/**
 * La VF pour la photo du jour : Torrentio (lireVf), puis l'avis du jour (Lumio, sinon StreamFusion) pour ce dont il
 * n'est pas sûr. Sûr (vff : un fichier TRUEFRENCH, VFF… chez lui) : sa réponse suffit, avec la qualité de ses sources
 * VF (vfq) ; pas une demande de plus au compte AllDebrid. S'il ne voit que de la VFQ (quebec), seule une VFF prouvée
 * par les noms chez Lumio ou StreamFusion (vff) le contredit : sinon ils prennent la VFQ pour de la VF (Hope, N°5 le
 * 28 octobre 2026).
 */
export async function lireVfPhoto(env, cles) {
  const tr = cles.length ? await lireVf(env, cles) : new Map();
  for (const [cle, lu] of tr) if (lu.vff && lu.vfq) tr.set(cle, { ...lu, qualite: lu.vfq });
  const pris = cles.filter((c) => avisUtile(tr.get(c))).slice(0, SF_MAX);
  const avis = pris.length ? (await avisDuJour(env, pris, "photo")).avis : new Map();
  const lus = new Map([...tr, ...[...avis].map(([c, a]) => {
    const lu = tr.get(c) || {};
    if (a.vff) return [c, { ...a, vf: true }];
    // Une VFQ en vue chez Torrentio, sans VFF prouvée chez Lumio ou StreamFusion : Torrentio tel quel (Hope).
    if (lu.quebec) return [c, lu];
    return [c, douteux({ ...a, ...(lu.vffImpossible ? { vffImpossible: true } : {}), ...(lu.vffLe ? { vffLe: lu.vffLe } : {}), ...(lu.vffVers ? { vffVers: true } : {}) })];
  })]);
  lus.pasLus = tr.pasLus;
  return lus;
}

/**
 * La tournée des films « VFQ possible » de « Bientôt dispo » : Lumio relu pour chacun (VFQ_PLAFOND, 40 par jour, à part
 * des autres plafonds), même avec un avis « VF » gardé, pour trouver une VFF prouvée par les noms (TRUEFRENCH, VFF, VF2)
 * dès qu'elle sort. Sans elle, un film que personne n'ouvre restait « VFQ possible » jusqu'à la date française (Resident
 * Evil, le 11 novembre 2026 : en VFF bien avant le 16 janvier). L'avis trouvé est gardé comme les autres (mémoire
 * commune) : fiches, rangées et affiches le lisent ensuite. lire(chemin) : une page de la rangée (le serveur qui la sert).
 * { vus, relus, vff : [clés] }.
 * Le plafond est étalé sur la journée et réparti entre tous les films (choixTournee) : les 6, 9 et 12 h UTC du 5 décembre
 * 2026 relisaient les mêmes 18 premiers films et vidaient les 40 lectures avant 11 h ; la VFF de Clayface, sortie dans
 * l'après-midi, n'a été vue que la nuit suivante (« depuis le 6 »).
 */
export async function tourneeVfq(env, lire) {
  return tourneeBientot(env, lire, (m) => /^📅 VFQ possible/u.test(m.description || ""), { budget: "vfq", relire: true, etaler: true });
}
/**
 * Les lectures de la journée, étalées : la part du plafond déjà permise à cette heure de Paris (de 10 % la nuit à tout à
 * 23 h), moins ce qui est lu. Les tournées de 5, 7, 10, 13, 16, 19 et 22 h se partagent ainsi le plafond au lieu de le
 * vider à la première. Rend le nombre de lectures permises à ce passage.
 */
const PART_JOUR_MIN = 0.1;
export async function lecturesPermises(env, source, now = Date.now()) {
  const [variable, defaut, prefixe] = PLAFONDS[source];
  const total = Number(env[variable]) > 0 ? Number(env[variable]) : defaut;
  const heure = Number(HEURE_PARIS.format(new Date(now)));
  const part = Math.min(1, Math.max(PART_JOUR_MIN, (heure - 3) / 20));
  let prises = 0;
  if (env.LIENS) {
    try {
      const r = await env.LIENS.prepare("SELECT n FROM sf_budget WHERE j = ?1").bind(prefixe + parisToday()).first();
      prises = (r && r.n) || 0;
    } catch (e) { /* pas de compteur : le plafond (reserver) reste seul juge */ }
  }
  return Math.max(0, Math.ceil(total * part) - prises);
}
/** Relue au plus tôt 2 h après sa dernière lecture, et d'autant plus vite qu'elle approche de sa date (7 jours : triple). */
const RELECTURE_MIN_MS = 2 * 3600000, JOURS_PROCHES = 7, POIDS_PROCHE = 3;
/**
 * Les films à relire à ce passage, parmi tous ceux de la rangée : le plus longtemps resté sans lecture d'abord (un film
 * jamais lu en tête), pondéré par la proximité de sa date de sortie chez soi ; pas ceux lus depuis moins de 2 h.
 * films : [{ cle, jour }] (jour : la date affichée du film, AAAA-MM-JJ ou rien) ; lus : Map clé → { t }.
 */
export function choixTournee(films, lus, max, now = Date.now()) {
  const proche = addDays(JOUR_PARIS.format(new Date(now)), JOURS_PROCHES);
  return films
    .map((f, i) => {
      const t = (lus.get(f.cle) || {}).t;
      const age = t > 0 ? now - t : Infinity;
      return { cle: f.cle, i, age, score: age * (f.jour && f.jour <= proche ? POIDS_PROCHE : 1) };
    })
    .filter((f) => f.age >= RELECTURE_MIN_MS)
    .sort((a, b) => (b.score === a.score ? a.i - b.i : b.score - a.score))
    .slice(0, max)
    .map((f) => f.cle);
}
/**
 * Les films de « Bientôt dispo » qui sortent dans les VEILLE_JOURS jours (« 📅 Dispo le 1 déc. ») : relus dans la journée, même
 * avec un « pas de VF » encore frais. La VFF arrive souvent la veille : Englouti, VFF sortie le 30 novembre 2026,
 * la veille de sa date française, restait « Dispo le 1 déc. » au lieu de « en avance ». Plafond à part (veille).
 * Aussi ceux sortis aujourd'hui ou hier encore « Aucune date » : L'Homme à la Hotte, le 2 décembre 2026, vu sans VF à
 * 5 h, plafonds des rangées pris à midi, jamais relu alors que la VFF était là.
 * Trois jours et pas la veille seulement : Scrooge, en VFF dès le 27 décembre 2026 pour une date au 29, attendait encore,
 * alors que cette tournée n'avait pris que 7 de ses 80 lectures du jour.
 */
const VEILLE_JOURS = 3;
export async function tourneeVeille(env, lire) {
  const proches = Array.from({ length: VEILLE_JOURS }, (_, i) => `📅 Dispo le ${shortDate(addDays(parisToday(), i + 1))}`);
  const aujourdhui = parisToday(), hier = addDays(aujourdhui, -1);
  const sortiSansVf = (m) => /^📅 Aucune date/u.test(m.description || "") && [aujourdhui, hier].includes(String(m.released || "").slice(0, 10));
  // Le jour même, sources sans VF (« Dispo le 15 déc. · VF pas encore confirmée ») : relus toutes les heures aussi, la VFF
  // arrive dans la journée (The Last Pickpocket in New York, le 15 décembre 2026 : VFF chez Lumio, StreamFusion et View,
  // fiche encore « VF pas encore confirmée » faute de relecture).
  const jourJ = (m) => (m.description || "").startsWith(`📅 Dispo le ${shortDate(aujourdhui)} · VF pas encore confirmée`);
  return tourneeBientot(env, lire, (m) => proches.some((p) => (m.description || "").startsWith(p)) || sortiSansVf(m) || jourJ(m), { budget: "veille", forcer: true, etaler: true });
}
async function tourneeBientot(env, lire, garder, opts) {
  const films = [];
  for (const skip of [0, 20, 40]) {
    let metas = [];
    try { metas = ((await lire(`/catalog/movie/accueil-vod-bientot${skip ? `/skip=${skip}` : ""}.json`)) || {}).metas || []; } catch (e) { break; }
    for (const m of metas) {
      if (/^tt\d{1,10}$/.test(m.id || "") && garder(m)) films.push({ cle: `movie/${m.id}`, jour: String(m.released || "").slice(0, 10) });
    }
    if (metas.length < 20) break;
  }
  const uniques = [...new Map(films.map((f) => [f.cle, f])).values()];
  if (!uniques.length) return { vus: 0, relus: 0, vff: [] };
  let cles = uniques.slice(0, SF_MAX).map((f) => f.cle);
  if (opts.etaler) {
    // Tous les films de la rangée à tour de rôle, au rythme du jour (lecturesPermises, choixTournee).
    const permises = await lecturesPermises(env, opts.budget);
    cles = permises > 0 ? choixTournee(uniques, await lireAvisGardes(env, uniques.map((f) => f.cle)), Math.min(SF_MAX, permises)) : [];
    if (!cles.length) return { vus: uniques.length, relus: 0, vff: [], rythme: permises > 0 ? "rien à relire" : "part du jour prise" };
  }
  const { avis, trace } = await avisDuJour(env, cles, opts.budget, opts);
  const vff = cles.filter((c) => avis.get(c) && avis.get(c).vff);
  // Les « VFQ possible » regardables (VF sans VFF prouvée) : leur affiche publiée a pu être dessinée avant, « Au cinéma »
  // (Paper Tiger, I Play Rocky, le 15 décembre 2026). Notés une fois (3 jours), redessinés par le serveur des affiches.
  const vfq = cles.filter((c) => avis.get(c) && avis.get(c).vf && !avis.get(c).vff);
  await noterNouvellesVff(env, [...vff, ...vfq]).catch((e) => console.warn(`nouvelles VFF : ${e && e.message}`));
  return { vus: uniques.length, relus: avis.size, vff, trace };
}

/**
 * Les films passés en VFF à une tournée (« VFQ possible » jusque-là) : notés dans une petite table, que le serveur des
 * affiches lit toutes les 15 minutes (/vff/nouvelles.json) pour les redessiner tout de suite, sans attendre la nuit.
 * Gardés 3 jours ; un film n'y est noté qu'une fois.
 */
const NOUVELLES_VFF_MS = 3 * 86400000;
let nouvellesPret = null;
const preparerNouvelles = (env) => (nouvellesPret = nouvellesPret || env.LIENS.prepare(
  "CREATE TABLE IF NOT EXISTS vff_nouvelles (cle TEXT PRIMARY KEY, t INTEGER NOT NULL)").run()
  .catch((e) => { nouvellesPret = null; throw e; }));
export async function noterNouvellesVff(env, cles) {
  if (!env.LIENS || !cles.length) return;
  await preparerNouvelles(env);
  const now = Date.now();
  await env.LIENS.batch([
    env.LIENS.prepare("DELETE FROM vff_nouvelles WHERE t < ?").bind(now - NOUVELLES_VFF_MS),
    ...cles.map((c) => env.LIENS.prepare("INSERT OR IGNORE INTO vff_nouvelles (cle, t) VALUES (?, ?)").bind(c, now)),
  ]);
}
/** /vff/nouvelles.json (clé du relais) : { nouvelles: [{ cle: "movie/tt…", t }] }, les 3 derniers jours. */
export async function nouvellesVff(env) {
  if (!env.LIENS) return [];
  await preparerNouvelles(env);
  const { results } = await env.LIENS.prepare("SELECT cle, t FROM vff_nouvelles WHERE t >= ?").bind(Date.now() - NOUVELLES_VFF_MS).all();
  return (results || []).map((r) => ({ cle: r.cle, t: r.t }));
}

/**
 * La date d'arrivée de la VFF lue sur les trackers (worker/trackers.js), toutes les heures, sur les films de « Bientôt
 * dispo » et « Dispo depuis peu » : la date vient du fichier, pas du jour où l'on a regardé (Toi, Moi et la Toscane, en
 * VFF depuis le 17 août 2026, dit « depuis le 4 déc. »). Un film attendu (TRACKERS_AVANT jours avant sa date à
 * TRACKERS_APRES après) est relu toutes les 2 heures, les autres une fois par jour ; TRACKERS_MAX par passage (50 appels
 * sortants par requête). Trouvée et franche (vffFranche), elle n'est plus redemandée ; pas encore franche, le film
 * reste relu au même rythme. Le jour est gardé (table vff_trackers), et remis dans les avis si un autre l'a effacé. Rend { vus, relus, vff : [clés] }.
 */
const TRACKERS_MAX = 10, TRACKERS_AVANT = 5, TRACKERS_APRES = 7, TRACKERS_PAUSE_MS = 1500;
// un peu moins que 2 h et qu'un jour : le réveil ne tombe pas à la seconde près
const TRACKERS_PROCHE_MS = 110 * 60000, TRACKERS_LOIN_MS = 23 * 3600000;
let trackersPrets = null;
const preparerTrackers = (env) => (trackersPrets = trackersPrets || env.LIENS.prepare(
  "CREATE TABLE IF NOT EXISTS vff_trackers (cle TEXT PRIMARY KEY, jour TEXT, t INTEGER NOT NULL)").run()
  .then(() => env.LIENS.prepare("CREATE TABLE IF NOT EXISTS vff_demandes (cle TEXT PRIMARY KEY, jour TEXT, t INTEGER NOT NULL)").run())
  .catch((e) => { trackersPrets = null; throw e; }));

/**
 * Les films récents que l'addon montre sans VF, où que ce soit (fiche, rangées, catalogues : sources en VO, ou rien,
 * plus d'avis de Lumio quand son quota est dépensé) : notés dans vff_demandes, la tournée les relit sur les trackers
 * pendant TRACKERS_DEMANDE_JOURS, même hors des rangées (La Nirvana, le 20 décembre 2026 : neuf fichiers « FRENCH » chez
 * Lumio, rien chez Torrentio, « Aucune date »). Notés aussi par le serveur Oracle, qui sert les fiches sans avoir le
 * compte des trackers : la base est commune, la tournée (Cloudflare) fait les recherches. Un film encore montré sans VF
 * est renoté au plus une fois par semaine (sa demande ne vieillit pas tant qu'on le voit). films : [[imdb, jour]].
 */
export const TRACKERS_DEMANDE_JOURS = 60, TRACKERS_RENOTE_MS = 7 * 86400000;
const demandes = new Map();
export async function demanderTrackers(env, films, now = Date.now()) {
  if (!env.LIENS) return;
  const neufs = (films || []).filter(([imdb]) => /^tt\d{1,10}$/.test(imdb || "") && !(now - (demandes.get(imdb) || 0) < TRACKERS_RENOTE_MS));
  if (!neufs.length) return;
  for (const [imdb] of neufs) demandes.set(imdb, now);
  if (demandes.size > 20000) demandes.clear();
  await preparerTrackers(env);
  const sql = "INSERT INTO vff_demandes (cle, jour, t) VALUES (?1, ?2, ?3) ON CONFLICT(cle) DO UPDATE SET t = ?3, jour = CASE WHEN ?2 = '' THEN vff_demandes.jour ELSE ?2 END";
  await env.LIENS.batch(neufs.map(([imdb, jour]) => env.LIENS.prepare(sql).bind(`movie/${imdb}`, String(jour || "").slice(0, 10), now)));
}
/**
 * Les films demandés à lire dans l'heure qui vient : [{ cle, jour }], DEMANDES_MAX au plus (12 passages de TRACKERS_MAX,
 * avec de la marge). Les attendus d'abord, puis les moins récemment lus ; pas ceux déjà en VFF franche. Gardés une heure :
 * parcourir toute la table à chaque passage de 5 minutes prendrait la moitié des lectures permises par jour à D1.
 */
const DEMANDES_MAX = 150, DEMANDES_ICI_S = 3300;
const DEMANDES_CLE = "https://avis.cache/trackers/demandes";
async function filmsDemandes(env, now, avant, apres) {
  const hit = await caches.default.match(new Request(DEMANDES_CLE)).catch(() => null);
  const gardes = hit ? await hit.json().catch(() => null) : null;
  if (Array.isArray(gardes)) return gardes;
  const { results } = await env.LIENS.prepare(`SELECT d.cle, d.jour FROM vff_demandes d LEFT JOIN vff_trackers v ON v.cle = d.cle
    WHERE d.t >= ?1 AND COALESCE(v.t, 0) <= ?2
      AND NOT EXISTS (SELECT 1 FROM avis_vf a WHERE a.cle = d.cle AND json_extract(a.avis, '$.franche'))
    ORDER BY (d.jour BETWEEN ?3 AND ?4) DESC, COALESCE(v.t, 0) LIMIT ?5`)
    .bind(now - TRACKERS_DEMANDE_JOURS * 86400000, now - TRACKERS_PROCHE_MS, avant, apres, DEMANDES_MAX).all();
  await caches.default.put(new Request(DEMANDES_CLE), new Response(JSON.stringify(results || []), { headers: { "Cache-Control": `public, max-age=${DEMANDES_ICI_S}` } })).catch(() => {});
  return results || [];
}
export async function tourneeTrackers(env, lire, { now = Date.now(), pause = TRACKERS_PAUSE_MS } = {}) {
  const rien = { vus: 0, relus: 0, vff: [] };
  if (!env.LIENS || !trackersRegles(env)) return rien;
  const films = new Map();
  for (const [rangee, skips] of [["accueil-vod-bientot", [0, 20, 40]], ["accueil-vod-semaine", [0, 20]]]) {
    for (const skip of skips) {
      let metas = [];
      try { metas = ((await lire(`/catalog/movie/${rangee}${skip ? `/skip=${skip}` : ""}.json`)) || {}).metas || []; } catch (e) { break; }
      for (const m of metas) {
        if (/^tt\d{1,10}$/.test(m.id || "")) films.set(`movie/${m.id}`, { cle: `movie/${m.id}`, imdb: m.id, jour: String(m.released || "").slice(0, 10), rangee: true });
      }
      if (metas.length < 20) break;
    }
  }
  await preparerTrackers(env);
  const avant = addDays(parisToday(), -TRACKERS_APRES), apres = addDays(parisToday(), TRACKERS_AVANT);
  // les films demandés par les fiches (demanderTrackers), même absents des rangées. Illisibles : les rangées seules.
  const demandés = await preparerAvis(env).then(() => filmsDemandes(env, now, avant, apres))
    .catch((e) => { console.warn(`films demandés aux trackers : ${e && e.message}`); return []; });
  for (const r of demandés) {
    const imdb = String(r.cle || "").slice(6);
    if (/^tt\d{1,10}$/.test(imdb) && !films.has(r.cle)) films.set(r.cle, { cle: r.cle, imdb, jour: r.jour || "" });
  }
  if (!films.size) return rien;
  const cles = [...films.keys()];
  const notes = new Map((await lignesParCle(env, "SELECT cle, jour, t FROM vff_trackers", cles)).map((r) => [r.cle, r]));

  // Les VFF déjà trouvées qu'un autre avis a effacées (Lumio relu sans elle) : remises, sans rien redemander.
  const trouvees = cles.filter((c) => notes.get(c) && notes.get(c).jour);
  const gardes = await lireAvisGardes(env, trouvees);
  const aEcrire = new Map(trouvees.filter((c) => {
    const a = (gardes.get(c) || {}).avis;
    return !(a && a.vff && a.vffDepuis && a.vffDepuis <= notes.get(c).jour);
  }).map((c) => [c, notes.get(c).jour]));

  const franches = new Set(trouvees.filter((c) => ((gardes.get(c) || {}).avis || {}).franche));
  const choisis = [...films.values()]
    .filter((f) => !((notes.get(f.cle) || {}).jour && franches.has(f.cle)))
    .map((f) => ({ ...f, proche: f.jour >= avant && f.jour <= apres, t: (notes.get(f.cle) || {}).t || 0 }))
    .filter((f) => now - f.t >= (f.proche ? TRACKERS_PROCHE_MS : TRACKERS_LOIN_MS))
    // Les attendus, puis les films des rangées, puis les films demandés.
    .sort((a, b) => b.proche - a.proche || !!b.rangee - !!a.rangee || a.t - b.t)
    .slice(0, TRACKERS_MAX);

  const lus = [];
  if (choisis.length) {
    const { cookie, erreur } = await connexion(env);
    if (erreur) return { ...rien, vus: films.size, erreur };
    for (const [i, f] of choisis.entries()) {
      if (i && pause) await new Promise((r) => setTimeout(r, pause));
      const d = await tmdb(env, `/find/${f.imdb}`, { external_source: "imdb_id" }).catch(() => null);
      const film = d && (d.movie_results || [])[0];
      if (!film) continue;
      const fichiers = await fichiersDuFilm(env, cookie, film);
      if (!fichiers) continue;
      const jour = premiereVff(fichiers, film.id, { langue: film.original_language }) || (notes.get(f.cle) || {}).jour || null;
      if (jour && vffFranche(fichiers, film.id, { langue: film.original_language })) franches.add(f.cle);
      lus.push([f.cle, jour]);
      if (jour) aEcrire.set(f.cle, jour);
    }
  }

  for (const [c, d] of await lireAvisGardes(env, [...aEcrire.keys()].filter((c) => !gardes.has(c)))) gardes.set(c, d);

  if (aEcrire.size) {
    await garderAvis(env, [...aEcrire].map(([cle, jour]) => {
      const a = (gardes.get(cle) || {}).avis || {};
      return [cle, { avis: { vf: true, vff: true, sources: Math.max(1, a.sources || 0), ...(a.qualite ? { qualite: a.qualite } : {}), ...(franches.has(cle) ? { franche: true } : {}), l: AVIS_FORMAT, vffDepuis: jour, vffVu: jour }, t: now, depuis: null }];
    }));
  }
  if (lus.length) {
    const sql = "INSERT INTO vff_trackers (cle, jour, t) VALUES (?1, ?2, ?3) ON CONFLICT(cle) DO UPDATE SET jour = ?2, t = ?3";
    await env.LIENS.batch(lus.map(([cle, jour]) => env.LIENS.prepare(sql).bind(cle, jour, now)));
  }
  // Les affiches redessinées tout de suite : seulement pour une VFF qui vient d'arriver, ou devenue franche.
  const vff = lus.filter(([, jour]) => jour).map(([cle]) => cle);
  await noterNouvellesVff(env, vff.filter((c) => franches.has(c) || aEcrire.get(c) >= addDays(parisToday(), -3))).catch((e) => console.warn(`nouvelles VFF : ${e && e.message}`));
  return { vus: films.size, relus: lus.length, vff };
}

/** Pour les tests : oublie ce qui est gardé en mémoire ici. */
export const oublierTournees = () => { nouvellesPret = null; trackersPrets = null; demandes.clear(); };
