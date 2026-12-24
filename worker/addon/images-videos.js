/** Images et bandes-annonces des fiches. */
import { IMG } from "./constantes.js";
import { tmdb } from "./tmdb.js";
import { donneesDuDepot } from "./depot.js";


/**
 * Image dans la langue voulue, sinon anglais, sinon sans texte. En français : celle de France (ou sans pays) d'abord ;
 * celle du Canada (Toy Story 4 : « Histoire de jouets 4 ») seulement s'il n'y a rien d'autre.
 */
// Logos québécois que TMDB marque « France » par erreur (le même relevé dans affiches/lib/tmdb.js) : en dernier.
const LOGOS_QUEBEC = new Set(["/4wNoTeDnpnwxKNydVoq2B8MCMLI.png", "/cRh4wmVSb9GF02ifaZXGL17bgZA.png"]);
export function bestImage(list, lang) {
  const order = [lang, "en", null, undefined];
  const rang = (x) => (LOGOS_QUEBEC.has(x.file_path) || (x.iso_639_1 === "fr" && x.iso_3166_1 && x.iso_3166_1 !== "FR") ? 8 : (order.indexOf(x.iso_639_1) + 1 || 9));
  return [...(list || [])].sort((a, b) =>
    rang(a) - rang(b) || (b.iso_3166_1 === "FR") - (a.iso_3166_1 === "FR") || (b.vote_average || 0) - (a.vote_average || 0))[0];
}

/**
 * Ni logo français, ni anglais, ni sans langue (« Felicidades », en France « Affreux Anniversaire » : seulement en
 * espagnol) : celui de la langue d'origine, comme sur l'affiche (affiches/lib/tmdb.js). Rend la langue à demander, ou
 * "" s'il n'y a rien à demander : un titre écrit dans un autre alphabet (hindi, chinois) garde son nom français en
 * lettres, qu'on peut lire.
 */
export function langueLogoOrigine(d, logo) {
  const langue = (d && d.original_language) || "";
  if (logo || !langue || langue === "fr" || langue === "en") return "";
  const lisible = (x) => /[a-z]/i.test(x || "");
  return lisible(d.original_title || d.original_name) || !lisible(d.title || d.name) ? langue : "";
}

const LOGOS_ORIGINE = new Map();
const LOGOS_MAX = 1000, LOGOS_MS = 24 * 3600e3;
export const oublierLogosOrigine = () => LOGOS_ORIGINE.clear();
/**
 * L'adresse du premier logo dans cette langue (le même que l'affiche), ou undefined : un appel TMDB de plus, pour ces
 * titres seulement, gardé un jour en mémoire. budget.logos : les appels encore permis pour la page (sans budget : une fiche).
 */
export async function logoOrigine(env, kind, tmdbId, langue, budget) {
  const cle = `${kind}:${tmdbId}`, deja = LOGOS_ORIGINE.get(cle);
  if (deja && Date.now() - deja.at < LOGOS_MS) return deja.logo;
  if (budget && !(budget.logos-- > 0)) return undefined;
  const j = await tmdb(env, `/${kind === "series" ? "tv" : "movie"}/${tmdbId}/images`, { include_image_language: langue });
  if (!Array.isArray(j.logos)) return undefined;   // TMDB muet : redemandé la prochaine fois
  const x = j.logos.find((l) => l.iso_639_1 === langue && l.file_path);
  const logo = x ? `${IMG}w500${x.file_path.replace(/\.svg$/, ".png")}` : undefined;
  LOGOS_ORIGINE.delete(cle);
  LOGOS_ORIGINE.set(cle, { at: Date.now(), logo });
  if (LOGOS_ORIGINE.size > LOGOS_MAX) LOGOS_ORIGINE.delete(LOGOS_ORIGINE.keys().next().value);   // le plus ancien
  return logo;
}

/**
 * L'affiche en français de TMDB (poster_path en fr-FR) est parfois celle du Québec : sans affiche de France, TMDB prend
 * celle du Canada (Runner devenu « Le Transport », You Can See Everything « Vous pouvez tout voir », novembre 2026).
 * Alors la règle des logos (bestImage) : de France ou sans pays, sinon en anglais, sinon sans texte ; le Québec en dernier.
 * Rend le chemin à mettre à la place, ou null pour garder celle de TMDB.
 */
export function afficheDeFrance(posters, chosen) {
  const it = chosen && (posters || []).find((x) => x.file_path === chosen);
  if (!it || it.iso_639_1 !== "fr" || !it.iso_3166_1 || it.iso_3166_1 === "FR") return null;
  const best = bestImage(posters, "fr");
  return best && best.file_path !== chosen ? best.file_path : null;
}

// Vraie VF : TMDB classe aussi en « fr » les VOSTFR (son original, sous-titres français).
export const isVf = (lang, name) => lang === "fr" && !/\bVOST/i.test(name || "");

export function trailersOf(videos, max = 4) {
  return (videos || [])
    .filter((v) => v.site === "YouTube" && (v.type === "Trailer" || v.type === "Teaser"))
    // VF d'abord, puis VOSTFR, puis la meilleure définition (4K, 1080p, 720p…) : Nuvio lit la première dans
    // le hero, et une vidéo pas en HD y devient floue (le hero zoome l'image).
    .sort((a, b) => isVf(b.iso_639_1, b.name) - isVf(a.iso_639_1, a.name) || (b.iso_639_1 === "fr") - (a.iso_639_1 === "fr")
      || (b.size || 0) - (a.size || 0) || (b.type === "Trailer") - (a.type === "Trailer")
      || (b.official === true) - (a.official === true))
    .slice(0, max)
    .map((v) => ({ source: v.key, ytId: v.key, type: v.type, name: v.name, lang: v.iso_639_1 }));
}

/**
 * YouTube répond 404 à l'oEmbed d'une vidéo supprimée ou rendue privée (« Vidéo non disponible ») : TMDB la garde
 * quand même. Une erreur réseau ou une autre réponse ne compte pas : la vidéo reste proposée.
 */
export async function ytExiste(key) {
  try {
    const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${key}`)}`;
    const res = await fetch(url, { cf: { cacheTtl: 86400, cacheEverything: true } });
    return res.status !== 404;
  } catch (e) {
    return true;
  }
}

/**
 * Les bandes-annonces YouTube de TMDB (trailersOf), sans celles que YouTube ne sert plus. On en regarde quelques
 * de plus pour garder `max` valables.
 */
export async function trailersDispo(videos, max = 4) {
  const candidats = trailersOf(videos, max + 2);
  const ok = await Promise.all(candidats.map((t) => ytExiste(t.ytId)));
  return candidats.filter((_, i) => ok[i]).slice(0, max);
}

// Bande-annonce en VF quand TMDB n'en a pas (séries, films moins connus) : préparée la nuit par l'API YouTube officielle
// (data/bandes-annonces-vf.json, scripts/build_bandes_annonces.py) pour les titres des rangées, et lue ici. Plus de
// lecture d'AlloCiné ni de la page de recherche de YouTube à l'ouverture d'une fiche : leurs conditions l'interdisent,
// et YouTube bloquait souvent (« pas un robot »).
const BA_VF = donneesDuDepot("data/bandes-annonces-vf.json", "titres");
export const oublierBandesAnnonces = BA_VF.oublier;

/**
 * Bande-annonce du fichier pour un titre ({ key: identifiant YouTube, title, vost }, ou { key: null }) : une VF, ou une
 * VOSTFR (vost) quand YouTube n'a pas de VF.
 */
export async function vfTrailer(kind, imdb) {
  const table = await BA_VF.lire();
  const x = table && table[`${kind}:${imdb}`];
  if (x && x.k && x.l === "vo") return { key: x.k, title: x.t, vo: true };
  return x && x.k ? { key: x.k, title: x.t, vost: x.l === "vost" || x.l === "fr", sansLangue: x.l === "fr" } : { key: null };
}

// Un « edit » (montage de fans qui donne envie de voir) par titre, trouvé la nuit par l'API YouTube officielle
// (data/edits.json, scripts/build_edits.py) : ajouté à la fin des bandes-annonces, jamais devant (type « Clip » : Nuvio ne
// lance et ne marque « officielle » que la première).
const EDITS = donneesDuDepot("data/edits.json", "titres");
export const oublierEdits = EDITS.oublier;
export async function editDe(kind, imdb) {
  const table = await EDITS.lire();
  const x = table && table[`${kind}:${imdb}`];
  return x && x.k ? { key: x.k, title: x.t } : null;
}
/** Ceux du fichier pour les rangées : { "movie:tt…": { key, title } }. */
export async function readEditsIndex() {
  const table = (await EDITS.lire()) || {};
  const out = {};
  for (const [cle, x] of Object.entries(table)) if (x && x.k) out[cle] = { key: x.k, title: x.t };
  return out;
}
/** Les bandes-annonces avec l'edit du fichier à la fin (rien si la liste le contient déjà). */
export function withEdit(trailers, edit) {
  if (!edit || !edit.key || trailers.some((t) => t.ytId === edit.key)) return trailers;
  return [...trailers, { source: edit.key, ytId: edit.key, type: "Clip", name: `Edit · ${edit.title || ""}`.trim() }];
}

/** Celles du fichier pour les rangées (Nuvio y lance la bande-annonce sans ouvrir la fiche) : { "movie:tt…": { key, vost } }. */
export async function readVfIndex() {
  const table = (await BA_VF.lire()) || {};
  const out = {};
  for (const [cle, x] of Object.entries(table)) {
    if (x && x.k) out[cle] = x.l === "vo" ? { key: x.k, title: x.t, vo: true } : { key: x.k, vost: x.l === "vost" || x.l === "fr" };
  }
  return out;
}

/**
 * Les bandes-annonces de TMDB (déjà VF, puis VOSTFR, puis VO) avec celle du fichier à sa place, partout pareil (rangées,
 * fiches, Nuvio TV comme AppTV) : la VF d'abord, sinon la VOSTFR, sinon la VO. Celle du fichier ne passe devant que si
 * TMDB n'a rien d'aussi bien. La VOSTFR garde « VOSTFR » dans son nom (AppTV reconnaît la langue au nom).
 */
export function withFileTrailer(trailers, vf) {
  if (!vf || !vf.key) return trailers;
  // La VO du fichier (ni VF ni VOSTFR sur YouTube) : seulement quand TMDB n'a aucune bande-annonce, sans langue française.
  if (vf.vo) return trailers.length ? trailers : [{ source: vf.key, ytId: vf.key, type: "Trailer", ...(vf.title ? { name: vf.title } : {}) }];
  if (vf.vost ? trailers.some((t) => t.lang === "fr") : trailers.some((t) => isVf(t.lang, t.name))) return trailers;
  // sansLangue (« fr » : l'annonce d'une chaîne officielle qui ne dit pas sa langue) : son titre tel quel, sans lui prêter « VOSTFR ».
  const name = vf.vost && !vf.sansLangue ? (/\bVOST/i.test(vf.title || "") ? vf.title : "VOSTFR") : vf.title;
  const item = { source: vf.key, ytId: vf.key, type: "Trailer", ...(name ? { name } : {}), lang: "fr" };
  return [item, ...trailers];
}

/** Bandes-annonces d'un titre de rangée : celles de TMDB, avec celle de l'index à sa place (withFileTrailer). */
export function catalogTrailers(trailers, vf, edit = null) {
  const list = withEdit(withFileTrailer(trailers, vf), edit);
  return list.length ? { trailers: list, trailerStreams: list.map((t) => ({ ytId: t.ytId })) } : {};
}

/**
 * Nuvio mobile (Android et iPhone) ne suit pas l'ordre de la liste (HeroTrailerSelector.kt) : « Trailer » officielle
 * d'abord, puis date, taille, et enfin le nom, le dernier de l'alphabet. « Official Trailer » (VO) passait ainsi devant
 * la VF (Madden). Seule la première, celle de la télé, est marquée officielle.
 */
export const premiereOfficielle = (list) => list.map((t, i) => (i ? t : { ...t, type: "Trailer", official: true }));

export const person = (p) => ({ name: p.name, character: p.character || p.job || undefined, photo: p.profile_path ? `${IMG}w185${p.profile_path}` : undefined, tmdbId: p.id });

/**
 * Bande-annonce YouTube d'un titre (pour l'aperçu de la page de personnalisation) :
 * en français si elle existe, sinon en version originale. L'identifiant peut être IMDb
 * (films) ou « tmdb:<id> » (séries et films sans IMDb).
 */
export async function trailer(env, kind, id) {
  let tmdbId = id.startsWith("tmdb:") ? id.slice(5) : null;
  if (!tmdbId && /^tt\d{1,10}$/.test(id)) {
    const found = await tmdb(env, `/find/${id}`, { external_source: "imdb_id" });
    const hit = (kind === "series" ? found.tv_results : found.movie_results) || [];
    tmdbId = hit[0] ? String(hit[0].id) : null;
  }
  if (!tmdbId || !/^\d+$/.test(tmdbId)) return { key: null };
  const path = `/${kind === "series" ? "tv" : "movie"}/${tmdbId}/videos`;
  const pick = (r) => (r.results || [])
    .filter((v) => v.site === "YouTube" && (v.type === "Trailer" || v.type === "Teaser"))
    .sort((a, b) => isVf(b.iso_639_1, b.name) - isVf(a.iso_639_1, a.name) || (b.size >= 1080) - (a.size >= 1080)
      || (b.type === "Trailer") - (a.type === "Trailer") || (b.official === true) - (a.official === true))[0];
  const fr = pick(await tmdb(env, path, {}, "fr-FR"));
  if (fr && isVf(fr.iso_639_1, fr.name)) return { key: fr.key, lang: fr.iso_639_1 };
  // Pas de VF sur TMDB : celle du fichier (YouTube, la nuit), sinon la VOSTFR de TMDB, sinon celle du fichier, sinon la VO.
  const d = await tmdb(env, `/${kind === "series" ? "tv" : "movie"}/${tmdbId}`, { append_to_response: "external_ids" });
  const imdb = (d.imdb_id || (d.external_ids && d.external_ids.imdb_id)) || null;
  const vf = imdb ? await vfTrailer(kind, imdb).catch(() => null) : null;
  const vfFichier = vf && vf.key && !vf.vo ? vf : null;
  if (vfFichier && !vfFichier.vost) return { key: vfFichier.key, lang: "fr" };
  if (fr) return { key: fr.key, lang: fr.iso_639_1, vost: true };
  if (vfFichier) return { key: vfFichier.key, lang: "fr", vost: true };
  const v = pick(await tmdb(env, path, {}, "en-US"));
  if (!v && vf && vf.key && vf.vo) return { key: vf.key, lang: null };
  return { key: v ? v.key : null, lang: v ? v.iso_639_1 : null };
}
