/** La VF dans les sources : ce que disent les noms de fichiers, et les avis gardés en base. */
import { relaisUrl } from "../reglages.js";
import { trackersRegles, connexion, vfDesTrackers } from "../trackers.js";
import { parisToday, addDays } from "./saisons.js";
import { tmdb } from "./tmdb.js";
import { releaseDates } from "./sorties.js";
import { GARDE_RELECTURES, erreurPlafond, reserver, oublierPlafonds } from "./plafonds.js";
import {
  noterNouvellesVff, TRACKERS_DEMANDE_JOURS, TRACKERS_RENOTE_MS, demanderTrackers, oublierTournees,
} from "./tournees.js";
import { triCle } from "./reponses.js";


/**
 * La VF lue dans les sources (Torrentio, via le service d'affiches : /vf.json, gardé un jour) pour des films :
 * Map tt… → { vf, sources }. Un seul appel pour toute une page (50 appels sortants au plus par requête). Les
 * titres pas lus, ou le service muet : absents de la Map, et les dates décident (enVfChezSoi).
 */
/**
 * L'avis VF de la photo du jour (vfi : tt… → 1 ou 0), StreamFusion qui lit les sites français et écarte la VFQ, sinon
 * Torrentio : il prime sur Torrentio seul, qui met le même drapeau 🇫🇷 sur la VFQ et la VFF (Hope et By Any Means, en VFQ
 * seulement, étaient « Dispo depuis le 13 oct. » sur la fiche et BIENTÔT sur l'affiche, qui suit déjà cet avis).
 * Aucune demande de plus à StreamFusion : l'avis est pris une fois, à 4 h. Photo illisible : rien.
 */
// L'avis lu avec la photo (photoTendances) : pas relu dans la même requête (50 appels sortants au plus par requête).
export const avisLu = new Map(), AVIS_MS = 10 * 60000;
async function avisPhoto(env, kind) {
  const deja = avisLu.get(kind);
  if (deja && Date.now() - deja.t < AVIS_MS) return deja.vfi;
  try {
    const res = await fetch(`${relaisUrl(env)}/tendances/${kind === "series" ? "series.json?v=10" : "movie.json?v=11"}`, { cf: { cacheEverything: true } });
    const d = res.ok ? await res.json() : {};
    const vfi = d && d.vfi && !d.secours ? d.vfi : {};
    avisLu.set(kind, { vfi, t: Date.now() });
    return vfi;
  } catch (e) { return {}; }
}
/**
 * L'avis de Lumio ou StreamFusion peut-il encore changer quelque chose ? Pas pour une VF sûre chez Torrentio (vff). Une
 * VFQ en vue chez Torrentio (quebec), si : Lumio peut avoir la VFF prouvée par ses noms (TRUEFRENCH, VFF, VF2), que
 * Torrentio ne voit pas (Resident Evil, le 11 novembre 2026 : un seul « MULTi.VFQ » chez Torrentio, huit fichiers
 * TRUEFRENCH, VFF ou VF2 chez Lumio, venus des sites français ; la fiche disait « VFQ possible · VFF le 16 janv. »).
 */
export const avisUtile = (lu) => !(lu && lu.vff);
/** L'avis de la photo (0 ou 1, sans preuve de VFF) : pas pour une VF sûre, ni une VFQ en vue (coupée en deux). */
const avisPhotoUtile = (lu) => !(lu && (lu.vff || lu.quebec));
/**
 * Les sources lues, corrigées par l'avis de Lumio ou StreamFusion ({ vf, sources, vff? }). Une VFF prouvée par ses noms
 * (vff) lève tout doute : ni VFQ en vue, ni date de VFF à attendre. Sinon, une VFQ en vue chez Torrentio (quebec) reste
 * telle quelle (Lumio et StreamFusion prennent la VFQ pour de la VF : Hope, By Any Means) ; le reste suit l'avis.
 */
function avecAvis(lu, a) {
  if (a.vff) {
    const { vfqPossible, vffImpossible, vffLe, vffVers, quebec, incruste, pasLu, ...reste } = lu || {};
    return { ...reste, vf: true, vff: true, sources: Math.max(1, a.sources || 0), ...(a.vffDepuis ? { vffDepuis: a.vffDepuis } : {}), ...(a.vffVu ? { vffVu: a.vffVu } : {}), ...(a.franche ? { franche: true } : {}) };
  }
  if (lu && lu.quebec) return lu;
  const { pasLu, ...reste } = lu || {};
  return douteux({ ...reste, vf: a.vf, sources: Math.max(1, a.sources || 0) });
}
/** Un avis appliqué, sans VFF possible d'après les dates (vffImpossible) : « oui » est le doute, « non » le lève. */
export function douteux(lu) {
  if (!lu.vffImpossible) return lu;
  const { vfqPossible, ...reste } = lu;
  return reste.vf ? { ...reste, vfqPossible: true } : reste;
}
/**
 * Les sources lues, corrigées par l'avis de la photo (pas pendant la photo elle-même : lireVfPhoto). Sauf de la VFQ
 * seulement chez Torrentio (quebec) : la photo a pu la prendre pour de la VF.
 */
async function avecAvisPhoto(env, kind, lus, lire) {
  if (lire !== lireVf || !lus.size) return lus;
  const avis = await avisPhoto(env, kind);
  for (const [imdb, lu] of lus) {
    const { pasLu, ...reste } = lu || {};
    if ((avis[imdb] === 0 || avis[imdb] === 1) && avisPhotoUtile(lu)) lus.set(imdb, douteux({ ...reste, vf: avis[imdb] === 1, sources: Math.max(1, lu.sources || 0) }));
  }
  return lus;
}

export async function sourcesVf(env, imdbs, lire = lireVf) {
  const ids = [...new Set((imdbs || []).filter((x) => /^tt\d{1,10}$/.test(x || "")))].slice(0, 40);
  if (!ids.length) return new Map();
  const lus = await lire(env, ids.map((i) => "movie/" + i));
  // Le service a répondu qu'il n'a pas pu lire ce film (Torrentio le refuse) : pas une preuve de VF (pasLu, sansPreuve).
  for (const cle of lus.pasLus || []) if (!lus.has(cle)) lus.set(cle, { vf: false, sources: 0, pasLu: true });
  // tor : les sources de Torrentio elles-mêmes, gardées sous les avis (un « aucun résultat » de Lumio en compte une)
  if (lire === lireVf) for (const [k, x] of lus) if (x && x.sources > 0) lus.set(k, { ...x, tor: x.sources });
  const vus = await avecAvisPhoto(env, "movie", new Map(ids.map((i) => [i, lus.get("movie/" + i)]).filter(([, x]) => x)), lire);
  if (lire !== lireVf) return vus;
  const avecJour = await avecAvisDuJour(env, vus, ids.map((i) => [i, "movie/" + i]));
  // Torrentio sûr (vff) : aucun avis demandé, mais la VFF franche des trackers est dans celui gardé.
  const sures = [...avecJour].filter(([, lu]) => lu && lu.vff && !lu.franche).map(([imdb]) => imdb);
  const gardes = await lireAvisGardes(env, sures.map((i) => "movie/" + i));
  for (const imdb of sures) {
    if (((gardes.get("movie/" + imdb) || {}).avis || {}).franche) avecJour.set(imdb, { ...avecJour.get(imdb), franche: true });
  }
  await arriveesVff(env, avecJour);
  // sans VF dans les sources (rangées, catalogues, fiche) : à vérifier sur les trackers (demanderTrackers), sans attendre
  const sansVfVus = ids.filter((i) => avecJour.has(i) && !avecJour.get(i).vf).map((i) => [i, ""]);
  if (sansVfVus.length) demanderTrackers(env, sansVfVus).catch((e) => console.warn(`demande trackers : ${e && e.message}`));
  return avecJour;
}

/**
 * L'avis du jour (avisDuJour : Lumio, sinon StreamFusion) par-dessus Torrentio et la photo, pour les rangées et les
 * fiches : le même que celui des affiches. Seulement avec Lumio (LUMIO_URL) : StreamFusion seul garde son plafond pour
 * la photo et les affiches. paires : [[imdb, clé]] ; lus : Map imdb → { vf, sources, langue } (complétée ici).
 * Pas pour un titre dont Torrentio est sûr (vff : un fichier TRUEFRENCH, VFF…) : pas une demande de plus au compte
 * AllDebrid de la personne. Une VFQ en vue chez Torrentio (quebec) : seulement une VFF prouvée la change (avecAvis).
 */
export async function avecAvisDuJour(env, lus, paires) {
  if (!env.LUMIO_URL && !env.AIOSOURCES_URL) return lus;
  paires = paires.filter(([imdb]) => avisUtile(lus.get(imdb)));
  if (!paires.length) return lus;
  const avis = await avisEnLots(env, paires.map(([, cle]) => cle));
  for (const [imdb, cle] of paires) {
    const a = avis.get(cle);
    if (a) lus.set(imdb, avecAvis(lus.get(imdb), a));
  }
  return lus;
}

/** avisDuJour par lots de SF_MAX : chaque lot dans un appel de l'addon à lui-même (son budget de 50 appels sortants). */
export const CLE_AVIS = /^(movie\/tt\d{1,10}|series\/tt\d{1,10}:\d{1,3}:1)$/;
async function avisEnLots(env, cles) {
  const lots = [];
  for (let i = 0; i < cles.length; i += SF_MAX) lots.push(cles.slice(i, i + SF_MAX));
  const lus = await Promise.all(lots.map(async (lot) => {
    if (env.SELF) {
      try {
        const res = await env.SELF.fetch("https://self/avis/lot", { method: "POST",
          headers: { "Content-Type": "application/json", "x-tri": await triCle(env) }, body: JSON.stringify({ cles: lot }) });
        if (res.ok) return new Map(Object.entries((await res.json()).avis || {}));
      } catch (e) { /* ici même */ }
    }
    return (await avisDuJour(env, lot, "rangees")).avis;
  }));
  return new Map(lus.flatMap((m) => [...m]));
}

/** La VF des sources pour des séries ([{ imdb, saison }], 1er épisode de la saison) : Map tt… → { vf, sources }. */
export async function sourcesVfSeries(env, series, lire = lireVf) {
  const liste = (series || []).filter((x) => /^tt\d{1,10}$/.test(x.imdb || "") && Number.isInteger(x.saison)).slice(0, 40);
  if (!liste.length) return new Map();
  const cle = (x) => `series/${x.imdb}:${x.saison}:1`;
  const lus = await lire(env, liste.map(cle));
  const vus = await avecAvisPhoto(env, "series", new Map(liste.map((x) => [x.imdb, lus.get(cle(x))]).filter(([, x]) => x)), lire);
  // Une vieille série (saison 1) : les sources seules, sans demander Lumio (plafond de demandes par jour).
  return lire === lireVf ? avecAvisDuJour(env, vus, liste.filter((x) => !x.vieille).map((x) => [x.imdb, cle(x)])) : vus;
}

/**
 * Les sources d'une série (le 1er épisode de sa dernière saison, comme l'affiche) : { vf, sources, langue } ou null.
 * Seulement pour une série récente (moins d'un an) : c'est elle que l'affiche juge aussi.
 */
export async function sourcesSerie(env, imdb, saison) {
  if (!/^tt\d{1,10}$/.test(imdb || "") || !(saison >= 1)) return null;
  const cle = `series/${imdb}:${saison}:1`;
  return (await avecAvisDuJour(env, new Map([[imdb, (await lireVf(env, [cle])).get(cle)]].filter(([, x]) => x)), [[imdb, cle]])).get(imdb) || null;
}

/** /vf.json du service d'affiches pour des clés « movie/tt… » ou « series/tt…:S:1 » : Map clé → { vf, sources, langue }. */
/**
 * La VF d'après StreamFusion (secret STREAMFUSION_URL : un lien d'addon StreamFusion réglé pour écarter l'anglais et le
 * VOSTFR), pour la photo du jour seulement (une quarantaine de titres par jour, pas à chaque affiche). Il lit les
 * sites français que Torrentio ne voit pas : des sources = de la VF (VFF, MULTi…) ; « Aucun résultat » = pas de VF
 * (« N exclus » : des sources, en VO ou VOSTFR). Map clé → { vf, sources } ; un titre qui n'a pas répondu en est
 * absent (Torrentio prend le relais, lireVfPhoto). 18 au plus par photo : la limite de 50 appels sortants.
 */
export const SF_MAX = 18, SF_ATTENTE_MS = 15000;
// La qualité des sources VF (mêmes règles que affiches/lib/qualite.js) : DV, HDR et HDR10+ comptent seulement en 4K.
const SF_UHD = /\b(2160p|4k|uhd)\b/i, SF_DV = /\b(dv|dovi|dolby ?vision)\b/i, SF_HDR = /\bhdr(10\+?)?(?=\W|$)/i;
const SF_HDR10P = /\bhdr10(\+|plus)(?=\W|$)/i, SF_FHD = /\b1080p\b/i, SF_ATMOS = /\batmos\b/i;
/** { u, x, p, f, a } : 4K, « DV » ou « HDR », HDR10+, 1080p, Atmos, d'après les noms des sources. */
function qualiteDesSources(textes) {
  const uhd = textes.filter((t) => SF_UHD.test(t));
  return { u: uhd.length ? 1 : 0, x: uhd.some((t) => SF_DV.test(t)) ? "DV" : uhd.some((t) => SF_HDR.test(t)) ? "HDR" : null,
    p: uhd.some((t) => SF_HDR10P.test(t)) ? 1 : 0, f: textes.some((t) => SF_FHD.test(t)) ? 1 : 0, a: textes.some((t) => SF_ATMOS.test(t)) ? 1 : 0 };
}
// Filmé dans une salle de cinéma (CAM, TS, TC) : la même règle que le service d'affiches (affiches/lib/qualite.js).
// Le mot dans le nom du flux, ou après l'année dans le nom du fichier (le film « Cam » de 2018 reste un vrai flux).
const SALLE_NOM = /\b(CAM|TeleSync|TeleCine)\b/i;
const SALLE_FICHIER = /\b(19|20)\d{2}\b.*\b(HD-?CAM|CAM-?RIP|CAM|HD-?TS|TELESYNC|TS|HD-?TC|TELECINE|TC)\b/i;
const filmeEnSalle = (s) => SALLE_NOM.test(s.name || "") || SALLE_FICHIER.test(`${s.title || ""} ${s.description || ""}`);
/**
 * Un fichier dont le nom ne donne qu'une langue étrangère, après l'année ou l'épisode : pas une VF, même avec un 🇫🇷 posé
 * par StreamFusion, sauf des pistes lues (« ✓ »). « Godzilla.Minus.Zero.2026.JAPANESE.WEBDL-720p…-rothebehap », seul
 * fichier, disait le film « Déjà dispo » (26 décembre 2026). La même règle que Kalyo (web/src/addons/streamInfo.ts).
 */
const NOM_ETRANGER = /(?:(?:19|20)\d{2}|S\d{1,2}(?:E\d{1,4})?)[^\n|]*?[ ._[(-](?:JAPANESE|JAP|KOREAN|CHINESE|MANDARIN|CANTONESE|HINDI|TAMIL|TELUGU|THAI|GERMAN|SPANISH|CASTELLANO|LATINO|ITALIAN|RUSSIAN|PORTUGUESE|TURKISH|POLISH|SWEDISH|DANISH|NORWEGIAN|DUTCH)(?=$|[ ._\])|-])/im;
const NOM_FRANCAIS = /(?:^|[ ._[(+-])(?:MULTI\w*|TRUEFRENCH|FRENCH|VF[FQI2]?|VOF|FR|FRE|FRA)(?=$|[ ._\])+|-])/im;
const autreLangue = (t) => NOM_ETRANGER.test(t) && !NOM_FRANCAIS.test(t) && !t.includes("✓");
/**
 * La VF d'après Lumio (secret LUMIO_URL : un lien de profil Lumio réglé sur le français, sans VFQ, langues vérifiées :
 * il lit la langue dans le fichier, pas dans son nom). Des sources = de la VF ; un message « ⚙️ » qui dit qu'aucune ne
 * passe les filtres = pas de VF (By Any Means, en VFQ seulement, que Torrentio et le nom « FRENCH » donnaient en VF).
 * Map clé → { vf, sources, qualite? } ; un titre sans réponse claire (panne, débrideur expiré…) en est absent.
 */
/**
 * Les fichiers d'un autre film écartés, d'après l'année écrite dans leur nom (plus d'un an d'écart avec la sortie du
 * film chez TMDB). Lumio a renvoyé « Thief.1981.MULTi… » pour The Isolate Thief (2026), seul fichier, compté en VF le
 * 4 novembre 2026. Seulement pour un film à un ou deux fichiers (le cas suspect) : une demande TMDB de plus, gardée
 * en cache. Fichier sans année, ou TMDB pas lu : gardé.
 */
async function duBonFilm(env, cle, fichiers, texte) {
  const imdb = (/^movie\/(tt\d+)$/.exec(cle) || [])[1];
  if (!imdb || !fichiers.length || fichiers.length > 2) return fichiers;
  const d = await tmdb(env, `/find/${imdb}`, { external_source: "imdb_id" });
  const film = (d.movie_results || [])[0] || {};
  const annee = Number((film.release_date || "").slice(0, 4));
  if (!annee) return fichiers;
  const nomDe = (s) => (/🗂️\s*([^\n]+)/u.exec(texte(s)) || [])[1] || texte(s);
  // Un disque (Blu-ray, REMUX) avant tout disque possible : un autre film, renommé (Les Misérables).
  if (fichiers.some((s) => DISQUE.test(nomDe(s))) && await pasEncoreEnDisque(env, film.id)) {
    fichiers = fichiers.filter((s) => !DISQUE.test(nomDe(s)));
  }
  return fichiers.filter((s) => {
    const nom = nomDe(s);
    // Toutes les années du nom : un titre peut en contenir une (« 1917.2019 », « Blade.Runner.2049.2017 »).
    const ans = [...nom.matchAll(/(?:^|[\s._([-])((?:19|20)\d{2})(?=[\s._)\]-]|$)/g)].map((m) => Number(m[1]));
    return !ans.length || ans.some((a) => Math.abs(a - annee) <= 1);
  });
}

const DISQUE = /\b(blu-?ray|bd-?rip|br-?rip|bd-?remux|remux)\b/i;
/**
 * Le film est au cinéma depuis moins de 90 jours (ou pas encore), sans aucune sortie numérique ni en disque passée, nulle
 * part : il ne peut pas exister de Blu-ray. Les Misérables, en salle le 14 octobre 2026 : un « [Bluray-1080p] » à son nom
 * chez Lumio (un autre film, renommé par un logiciel de rangement) le disait « Déjà dispo ». Dates pas lues : false.
 */
async function pasEncoreEnDisque(env, id) {
  if (!id) return false;
  const sorties = (await tmdb(env, `/movie/${id}/release_dates`)).results || [];
  const today = parisToday();
  const salle = releaseDates(sorties, [2, 3])[0];
  const chezSoi = releaseDates(sorties, [4, 5])[0];
  return !!salle && salle > addDays(today, -90) && !(chezSoi && chezSoi <= today);
}

/**
 * La VFF prouvée par le nom d'un fichier : TRUEFRENCH, VFF, VFI, VF2 (les mêmes que affiches/lib/qualite.js). Ni
 * « FRENCH » ni « MULTi » seuls : ils portent souvent la VFQ du fichier américain.
 */
const VFF_NOM = /\b(TRUEFRENCH|VFF|VFI|VF2)\b/i;
/**
 * Trackers torrent vus dans les fichiers de Lumio (« 🔎 C411 | V3X ») : un fichier qu'on y trouve a été publié sur un
 * site suivi. Les sites de téléchargement direct (GenerationFree, Free-Telecharger, Wawacity…, souvent avec « 🔗 ») n'en
 * sont pas : n'importe qui y remet un fichier refait à la main.
 */
const TRACKERS = /\b(C411|V3X|Tr4ker|YggReborn|Ygg\w*|DMM|0xTorrent|Draupnirr|Nostradamus|Torrent9|1337x|Knaben|Sharewood|ABN|Torr9|TorrentGalaxy|Rutracker|Rutor|EXT|UIndex)\b/i;
/** L'équipe d'un fichier (« …-Slay3R.mkv » → slay3r), sinon son nom entier : deux copies du même fichier comptent une fois. */
function equipeDe(t) {
  // le nom du fichier : 🗂️ chez Lumio, sinon le premier nom de sortie (« The.Odyssey.2026.MULTI.VFF…x264-FS », StreamFusion)
  const nom = ((/🗂️\s*([^\n/]+)/u.exec(t) || [])[1] || (/[\w.()[\]+-]*?\.(?:19|20)\d\d\.[\w.()[\]+-]+/.exec(t) || [])[0] || t).trim();
  const g = /-\[?([A-Za-z0-9]+)\]?(?:\.(?:mkv|mp4|avi))?\s*$/i.exec(nom);
  return (g ? g[1] : nom).toLowerCase();
}
/**
 * Une copie refaite, pas un fichier de plateforme : WEBRip (l'image filmée à l'écran puis réencodée), cinéma (CAM, TS,
 * TC…), ou un son de salle (MD, LiNE). Une VF qu'on y colle n'est pas la VFF officielle : L'Odyssée, le 12 novembre 2026,
 * « MULTI.VFF.1080p.WEBRIP.AAC.2.0.x264-FS » sur C411, trois jours avant sa date française ; pas une vraie VFF.
 */
const RIP = /\b(WEB-?RIP|HD-?CAM|CAM-?RIP|CAM|HD-?TS|TELESYNC|TS|HD-?TC|TELECINE|TC|MD|LiNE)\b/i;
/**
 * La VFF prouvée par les noms (jamais par une copie refaite, RIP) : au moins deux équipes différentes la donnent, ou une seule mais trouvée sur un tracker
 * torrent (ou chez StreamFusion, qui ne lit que des torrents : torrent). L'Odyssée, le 11 novembre 2026 : un seul
 * fichier « MULTI.VF2 » d'une petite équipe (CZHD), sur des sites de téléchargement direct seulement, avait suffi à
 * l'annoncer « VFF EN AVANCE ». Resident Evil, lui, en avait huit, de cinq équipes, sur C411 et V3X.
 */
function vffProuvee(fichiers, texte, torrent = false) {
  const vff = fichiers.filter((s) => VFF_NOM.test(texte(s)) && !RIP.test(texte(s)));
  if (!vff.length) return false;
  if (new Set(vff.map((s) => equipeDe(texte(s)))).size >= 2) return true;
  return torrent || vff.some((s) => { const src = (/🔎\s*([^\n•/]+)/u.exec(texte(s)) || [])[1] || ""; return TRACKERS.test(src) && !/🔗/u.test(texte(s)); });
}
/** L'avis « VF » d'après des fichiers en français, et vff si la VFF est prouvée (vffProuvee). torrent : StreamFusion. */
function avisDesFichiers(vraies, texte, torrent = false) {
  return { vf: true, sources: vraies.length, qualite: qualiteDesSources(vraies.map(texte)), ...(vffProuvee(vraies, texte, torrent) ? { vff: true } : {}) };
}

/**
 * Un seul fichier en français, ni en 1080p ni en 4K, pour un film sorti depuis moins d'un an : il ne prouve pas la VF. Un
 * vrai film sorti en VF a plusieurs fichiers, en 1080p au moins (Godzilla Minus Zero, le 26 décembre 2026 : « Déjà dispo »
 * pour un seul « 720p »). L'avis devient mince : gardé et relu comme un « pas de VF », mais jamais rendu (avisDuJour), pour
 * que Torrentio et les dates décident (Onslaught : un seul fichier ici, 30 en français chez Torrentio). Pas pour une VFF
 * écrite dans le nom, un film français (sa VO), un vieux film ou une série (Lassie : un seul petit fichier est normal), ni
 * un film que TMDB ne donne pas.
 */
const RECENT_JOURS = 365;
async function siMince(env, cle, a) {
  const imdb = (/^movie\/(tt\d+)$/.exec(cle) || [])[1];
  if (!imdb || a.sources !== 1 || a.vff || a.qualite.f || a.qualite.u) return a;
  const film = ((await tmdb(env, `/find/${imdb}`, { external_source: "imdb_id" })).movie_results || [])[0];
  if (!film || film.original_language === "fr") return a;
  if (film.release_date && film.release_date < addDays(parisToday(), -RECENT_JOURS)) return a;
  return { vf: false, sources: 1, mince: true };
}

async function lireVfLumio(env, cles) {
  const base = String(env.LUMIO_URL || "").trim().replace(/\/manifest\.json$/, "");
  if (!/^https:\/\//.test(base)) return new Map();
  const lus = await Promise.all(cles.slice(0, SF_MAX).map(async (cle) => {
    try {
      const res = await fetch(`${base}/stream/${cle}.json`, { signal: AbortSignal.timeout(SF_ATTENTE_MS) });
      if (!res.ok) return null;
      const streams = ((await res.json()) || {}).streams || [];
      const texte = (s) => `${s.name || ""} ${s.title || ""} ${s.description || ""}`;
      // Un message (« ⚙️ … aucune ne passe vos filtres », « 🔴 Aucune source trouvée ») n'a pas de lien de lecture.
      const messages = streams.filter((s) => !s.url && !s.infoHash);
      const fichiers = await duBonFilm(env, cle, streams.filter((s) => !messages.includes(s) && !filmeEnSalle(s)), texte);
      // Les langues lues dans le fichier sont écrites en drapeaux : sans 🇫🇷, pas de VF, même si Lumio le garde (The
      // Mongoose, le 4 novembre 2026 : un seul fichier, MULTI, « 🌍 🇬🇧 »). « 💬 » : des sous-titres, pas le son (Scene, film
      // tamoul, le 8 décembre 2026). Ni drapeau ni « 💬 » : on le croit.
      const sansFrancais = (s) => /🌍|💬|[\u{1F1E6}-\u{1F1FF}]{2}/u.test(texte(s)) && !texte(s).includes("🇫🇷");
      const vraies = fichiers.filter((s) => !sansFrancais(s) && !autreLangue(texte(s)));
      if (vraies.length) return [cle, await siMince(env, cle, avisDesFichiers(vraies, texte))];
      if (fichiers.length) return [cle, { vf: false, sources: fichiers.length }];
      // « 68 sources, mais aucune ne passe vos filtres », « Aucune source trouvée » : il a cherché, rien en VF.
      const vide = messages.find((s) => /ne passe|aucun(e)? (r[ée]sultat|source)/i.test(texte(s)));
      if (vide) return [cle, { vf: false, sources: Math.max(1, Number((/(\d+)\s+sources?/i.exec(texte(vide)) || [])[1]) || 0) }];
      return streams.length && !messages.length ? [cle, { vf: false, sources: 0 }] : null;
    } catch (e) { return null; }
  }));
  return new Map(lus.filter(Boolean));
}

const AIO_ATTENTE_MS = 3000;
const VOSTFR_NOM = /\bVOSTFR\b/i;
/**
 * La VF d'après une instance AIOSources (secret AIOSOURCES_URL : accès Stremio sans débrideur, donc aucun plafond
 * AllDebrid). Lit les vrais noms dans behaviorHints (folderName / filename) pour distinguer VFF et VFQ. Si le serveur
 * est éteint (timeout court) ou n'a pas de VF, renvoie null pour laisser Lumio / StreamFusion vérifier en secours.
 */
async function lireVfAioSources(env, cles) {
  const base = String(env.AIOSOURCES_URL || "").trim().replace(/\/manifest\.json$/, "");
  if (!/^https:\/\//.test(base)) return new Map();
  const lus = await Promise.all(cles.slice(0, SF_MAX).map(async (cle) => {
    try {
      const res = await fetch(`${base}/stream/${cle}.json`, { signal: AbortSignal.timeout(AIO_ATTENTE_MS) });
      if (!res.ok) return null;
      return [cle, await avisAioSources(env, cle, ((await res.json()) || {}).streams || [])];
    } catch (e) { return null; }
  }));
  return new Map(lus.filter((l) => l && l[1]));
}

/** L'avis « VF » d'après des fichiers d'AIOSources, ou null : aucun n'est en français. */
async function avisAioSources(env, cle, streams) {
  const nom = (s) => `${(s.behaviorHints && s.behaviorHints.folderName) || ""} ${(s.behaviorHints && s.behaviorHints.filename) || ""}`.trim();
  const texte = (s) => `${nom(s)} ${s.name || ""} ${s.title || ""} ${s.description || ""}`.trim();
  const candidats = streams.filter((s) => (s.url || s.infoHash) && !filmeEnSalle(s) && !SALLE_FICHIER.test(nom(s)));
  if (!candidats.length) return null;
  const fichiers = await duBonFilm(env, cle, candidats, texte);
  const sansFrancais = (s) => !texte(s).includes("🇫🇷") && !NOM_FRANCAIS.test(nom(s) || texte(s));
  const vostfrSeul = (s) => VOSTFR_NOM.test(nom(s)) && !VFF_NOM.test(nom(s)) && !/\b(FRENCH|MULTI|VFQ)\b/i.test(nom(s));
  const vraies = fichiers.filter((s) => !sansFrancais(s) && !autreLangue(texte(s)) && !vostfrSeul(s));
  return vraies.length ? siMince(env, cle, avisDesFichiers(vraies, texte, true)) : null;
}

const AIO_FINAL_MS = 20000;
const XML = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const sansXml = (t) => t.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (tout, d, h, n) => (n ? XML[n] || tout : String.fromCodePoint(d ? Number(d) : parseInt(h, 16))));
/**
 * Les fichiers d'un film dans le catalogue d'AIOSources (secret AIOSOURCES_TORZNAB : l'adresse d'un accès Torznab, sa clé
 * dans ?apikey=), ou null quand il ne répond pas. Pas son accès Stremio : il retient les fichiers des trackers privés tant
 * qu'aucun débrideur n'y est réglé, et répond alors « rien » pour tous les films (10 000 lectures vides le 31 décembre
 * 2026). Ici, seuls les noms comptent. « Multi-Subs » : des sous-titres, pas le son.
 */
async function catalogueAioSources(env, imdb) {
  try {
    const url = new URL(String(env.AIOSOURCES_TORZNAB || "").trim());
    if (url.protocol !== "https:") return null;
    for (const [k, v] of Object.entries({ t: "movie", imdbid: imdb, limit: "200" })) url.searchParams.set(k, v);
    const res = await fetch(url, { signal: AbortSignal.timeout(AIO_FINAL_MS) });
    const xml = res.ok ? await res.text() : "";
    if (!/<rss[\s>]/.test(xml) || !xml.includes("</rss>")) return null;
    return [...xml.matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>/g)].map((m) => sansXml(m[1]))
      .filter((n) => !/\bmulti(?:ple)?[ ._-]*sub/i.test(n)).map((filename) => ({ infoHash: "torznab", behaviorHints: { filename } }));
  } catch (e) { return null; }
}

/**
 * L'avis VF pour des titres récents (clés « movie/tt… », « series/tt…:S:1 ») : Lumio, sinon StreamFusion, chacun dans
 * son plafond du jour (compté pour « origine »). Le même pour les affiches, les rangées, les fiches et la photo des
 * tendances. Les deux passent par le compte AllDebrid de la personne, celui qui sert à regarder : le 27 octobre 2026,
 * Lumio sans plafond (2 000 à 3 000 demandes ce jour-là) a rempli la limite de 1 000 magnets du compte, et plus aucun
 * nouveau fichier ne se lançait. D'où :
 * - une mémoire commune à tous les centres de données (table D1 avis_vf), derrière celle de chacun (Cache API) ;
 * - une VF trouvée gardée 7 jours ; « pas de VF » 3 heures pendant les 7 premiers jours où on la voit (la VF arrive
 *   souvent le jour même de la sortie numérique : The Dog Stars, gris tout le 27 octobre avec l'avis pris à 4 h),
 *   puis un jour ;
 * - un plafond atteint retenu jusqu'au lendemain (reserver).
 * SF_MAX titres au plus lus par appel. { avis: Map clé → { vf, sources, qualite? }, plafond: true si un titre reste
 * sans avis faute de plafond }.
 */
/**
 * Format des avis gardés (l) : 2 = avec vff (la VFF prouvée par les noms) ; 3 = la preuve par deux équipes ou un tracker
 * (vffProuvee) ; 4 = sans les copies refaites (RIP : WEBRip, CAM…). Un avis « VF » plus ancien est relu (avisDuJour).
 */
export const AVIS_FORMAT = 4;
/** L'avis sans son format (l), gardé seulement dans la mémoire. */
const sansFormat = ({ l, ...a }) => a;
const AVIS_VF_SECOURS_MS = 365 * 86400000;   // un avis « VF », en secours quand on ne peut pas le relire (avisDuJour)
const AVIS_OUI_MS = 7 * 86400000, AVIS_NON_MS = 3 * 3600000, AVIS_NON_VIEUX_MS = 6 * 3600000, AVIS_NON_RECENT_MS = 7 * 86400000;
// Avec AIOSources (local, sans plafond AllDebrid) : relecture dès 15 min pour un titre sans VFF prouvée, sans toucher
// au plafond de Lumio ni de StreamFusion (qui restent sur leurs 3 h / 6 h habituelles).
const AVIS_NON_AIO_MS = 15 * 60000;
// /5/ : vidée le 2026-11-04 avec la lecture des drapeaux et de l'année des fichiers de Lumio (The Mongoose, The Isolate
// Thief : VF à tort) ; la mémoire commune reste.
const avisCache = (cle) => new Request(`https://avis.cache/5/${cle}`);
/** Un avis gardé ({ avis, t : lu à, depuis : vu sans VF depuis }) encore bon à l'instant now. */
export function avisFrais(d, now) {
  if (!d || !d.avis || typeof d.avis.vf !== "boolean" || !(d.t > 0)) return false;
  // Un avis « VF » d'avant la lecture de la VFF dans les noms (vff) : relu, et gardé en secours (avisDuJour).
  if (d.avis.vf && d.avis.l !== AVIS_FORMAT) return false;
  if (d.avis.vf) return now - d.t < AVIS_OUI_MS;
  return now - d.t < (now - (d.depuis || d.t) < AVIS_NON_RECENT_MS ? AVIS_NON_MS : AVIS_NON_VIEUX_MS);
}
const garderAvisIci = (cle, d, maxAge = AVIS_ICI_S) => caches.default.put(avisCache(cle),
  new Response(JSON.stringify(d), { headers: { "Cache-Control": `public, max-age=${d && d.avis && !d.avis.vff ? Math.min(maxAge, 900) : maxAge}` } })).catch(() => {});
// La copie d'ici ne vit qu'une heure, puis la mémoire commune (D1) est relue : tous les centres de données, donc tous
// les appareils, ont le même avis et les mêmes dates dans l'Agenda (le 30 novembre 2026, une copie de 7 jours par
// centre de données donnait des jours différents selon l'appareil). Un « pas de VF » vu depuis plus de 7 jours est
// relu toutes les 6 heures, pas une fois par jour : Englouti, VFF sortie le 30 novembre, la veille de sa date
// française, restait « Dispo le 1 déc. » au lieu de « en avance ».
const AVIS_ICI_S = 3600;

let avisPret = null;
export const preparerAvis = (env) => (avisPret = avisPret || env.LIENS.prepare("CREATE TABLE IF NOT EXISTS avis_vf (cle TEXT PRIMARY KEY, avis TEXT NOT NULL, t INTEGER NOT NULL, depuis INTEGER)").run()
  .catch((e) => { avisPret = null; throw e; }));

/**
 * Les lignes d'une table pour des clés, par paquets de 100 : D1 refuse plus de 100 paramètres par requête, et la tournée des
 * trackers, avec 2 438 films d'un coup, n'a plus rien lu du 20 au 27 décembre 2026. debut : « SELECT … FROM table ».
 */
const PARAMETRES_MAX = 100;
export async function lignesParCle(env, debut, cles) {
  const lignes = [];
  for (let i = 0; i < cles.length; i += PARAMETRES_MAX) {
    const lot = cles.slice(i, i + PARAMETRES_MAX);
    const { results } = await env.LIENS.prepare(`${debut} WHERE cle IN (${lot.map((_, j) => `?${j + 1}`).join(", ")})`).bind(...lot).all();
    lignes.push(...(results || []));
  }
  return lignes;
}

/** Les avis de la mémoire commune pour ces clés (lus par la clé, jamais toute la table) : Map clé → { avis, t, depuis }. */
export async function lireAvisGardes(env, cles) {
  const lus = new Map();
  if (!env.LIENS || !cles.length) return lus;
  try {
    await preparerAvis(env);
    for (const r of await lignesParCle(env, "SELECT cle, avis, t, depuis FROM avis_vf", cles)) {
      try { lus.set(r.cle, { avis: JSON.parse(r.avis), t: r.t, depuis: r.depuis || null }); } catch (e) { /* ligne illisible : redemandée */ }
    }
  } catch (e) { console.warn(`avis gardés : ${e && e.message}`); }
  return lus;
}

/**
 * Le jour d'arrivée de la VFF (vffVu, vffDepuis), le même pour tous les centres de données : chacun gardait le sien
 * dans sa copie (7 jours), et l'Agenda d'AppTV montrait Street Fighter au 28 novembre sur le PC, au 29 sur l'iPad
 * (le 29 novembre 2026). La table vff_jours garde le plus ancien jour vu, où qu'il ait été vu. avisVff : [[clé, avis]]
 * avec vff ; leurs dates sont remplacées sur place par les dates communes. Rend les clés dont une date a changé.
 */
/**
 * « Arrivée aujourd'hui » seulement si on avait regardé il y a moins de 3 jours : sinon la VFF est peut-être là depuis
 * longtemps (le 2 janvier 2027, la moitié des avis « pas de VF » avaient plus de 18 jours). Sans ce regard récent, aucun
 * jour : la tournée des trackers donne le vrai, celui du fichier.
 */
const VU_AVANT_MS = 3 * 86400000;
const regardRecent = (t, now = Date.now()) => t > 0 && now - t <= VU_AVANT_MS;
let joursPrets = null;
const preparerJours = (env) => (joursPrets = joursPrets || env.LIENS.prepare("CREATE TABLE IF NOT EXISTS vff_jours (cle TEXT PRIMARY KEY, vu TEXT, depuis TEXT)").run()
  .catch((e) => { joursPrets = null; throw e; }));
export const plusTot = (a, b) => (a && b ? (a < b ? a : b) : a || b || null);
export async function joursVffCommuns(env, avisVff) {
  const changes = new Set();
  if (!env.LIENS || !avisVff.length) return changes;
  try {
    await preparerJours(env);
    const lignes = await lignesParCle(env, "SELECT cle, vu, depuis FROM vff_jours", avisVff.map(([cle]) => cle));
    const base = new Map(lignes.map((r) => [r.cle, r]));
    const ecrire = [];
    const sansJour = lignes.filter((r) => !r.vu && !r.depuis).map((r) => r.cle);
    const regards = await lireAvisGardes(env, sansJour);
    for (const [cle, a] of avisVff) {
      const r = base.get(cle) || {};
      // Une ligne sans aucun jour : film vu sans VFF (arriveesVff). La voici ; arrivée aujourd'hui si on avait regardé récemment.
      const attendue = r.cle && !r.vu && !r.depuis ? parisToday() : null;
      const vu = plusTot(r.vu, a.vffVu) || attendue;
      const depuis = plusTot(r.depuis, a.vffDepuis) || (attendue && regards.has(cle) && !regards.get(cle).avis.vff && regardRecent(regards.get(cle).t) ? attendue : null);
      // la base n'a pas encore ce jour-là (ou un plus tardif) : on l'y met
      if (vu !== (r.vu || null) || depuis !== (r.depuis || null)) ecrire.push(env.LIENS.prepare(
        "INSERT INTO vff_jours (cle, vu, depuis) VALUES (?1, ?2, ?3) ON CONFLICT(cle) DO UPDATE SET vu = ?2, depuis = ?3").bind(cle, vu, depuis));
      if (vu !== (a.vffVu || null) || depuis !== (a.vffDepuis || null)) {
        changes.add(cle);
        if (vu) a.vffVu = vu; else delete a.vffVu;
        if (depuis) a.vffDepuis = depuis; else delete a.vffDepuis;
      }
    }
    if (ecrire.length) await env.LIENS.batch(ecrire);
  } catch (e) { console.warn(`jours de la VFF : ${e && e.message}`); }
  return changes;
}

/**
 * Le jour d'arrivée d'une VFF, seulement quand on l'a vue arriver. Un film vu sans VFF (pas de VF, ou VF du Québec en
 * vue) est noté dans vff_jours, sans jour ; sa VFF, quand elle vient, prend le jour même (joursVffCommuns), qu'elle
 * soit prouvée par Torrentio ou par un avis. Un film déjà en VFF au premier regard n'a pas de date.
 * Un film pas lu (pasLu) n'a pas été vu sans VFF : rien n'est noté. lus : Map imdb → lu, complétée de vffDepuis sur place.
 */
export async function arriveesVff(env, lus) {
  if (!env.LIENS || !lus.size) return;
  const sans = [...lus].filter(([, lu]) => lu && !lu.pasLu && (!lu.vf || lu.quebec || lu.vfqPossible) && !lu.vff);
  const avec = [...lus].filter(([, lu]) => lu && lu.vf && lu.vff && !lu.vffDepuis).map(([imdb]) => [imdb, {}]);
  try {
    await preparerJours(env);
    if (sans.length) await env.LIENS.batch(sans.map(([imdb]) => env.LIENS.prepare("INSERT OR IGNORE INTO vff_jours (cle) VALUES (?1)").bind("movie/" + imdb)));
  } catch (e) { console.warn(`jours de la VFF : ${e && e.message}`); }
  await joursVffCommuns(env, avec.map(([imdb, a]) => ["movie/" + imdb, a]));
  for (const [imdb, a] of avec) if (a.vffDepuis) lus.set(imdb, { ...lus.get(imdb), vffDepuis: a.vffDepuis });
}

/** Garde les avis neufs ([[clé, { avis, t, depuis }]]) ici et dans la mémoire commune. */
export async function garderAvis(env, neufs) {
  await joursVffCommuns(env, neufs.filter(([, d]) => d.avis.vff).map(([cle, d]) => [cle, d.avis]));
  // une VFF perdue : son jour d'arrivée repart de zéro quand elle revient
  const perdues = neufs.filter(([, d]) => !d.avis.vff).map(([cle]) => cle);
  if (env.LIENS && perdues.length) {
    try {
      await preparerJours(env);
      await env.LIENS.batch(perdues.map((cle) => env.LIENS.prepare("DELETE FROM vff_jours WHERE cle = ?1").bind(cle)));
    } catch (e) { console.warn(`jours de la VFF : ${e && e.message}`); }
  }
  for (const [cle, d] of neufs) await garderAvisIci(cle, d);
  if (!env.LIENS || !neufs.length) return;
  try {
    await preparerAvis(env);
    const sql = "INSERT INTO avis_vf (cle, avis, t, depuis) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(cle) DO UPDATE SET avis = ?2, t = ?3, depuis = ?4";
    await env.LIENS.batch(neufs.map(([cle, d]) => env.LIENS.prepare(sql).bind(cle, JSON.stringify(d.avis), d.t, d.depuis)));
  } catch (e) { console.warn(`garder les avis : ${e && e.message}`); }
}

/**
 * opts.budget : le plafond de Lumio à prendre (« lumio » ; « vfq » pour la tournée de nuit, tourneeVfq) ; opts.relire :
 * un avis « VF » gardé sans VFF prouvée est relu quand même (tournée de nuit : la VFF arrive souvent après la VFQ), et
 * StreamFusion n'est pas demandé.
 */
export async function avisDuJour(env, cles, origine = "affiches", opts = {}) {
  const now = Date.now(), avis = new Map(), vieux = new Map();
  const manque = [];
  // opts.forcer : tout ce qui n'est pas une VFF est relu (tournée de la veille, tourneeVeille).
  const bonNormal = (d) => avisFrais(d, now) && !(opts.relire && d.avis.vf && !d.avis.vff) && !(opts.forcer && !d.avis.vff);
  // Avec AIOSources : un avis sans VFF prouvée vieux de plus de 15 min est revérifié sur AIOSources seul.
  const bon = (d) => bonNormal(d) && !(env.AIOSOURCES_URL && !d.avis.vff && now - d.t >= AVIS_NON_AIO_MS);
  // toutes les clés lues en même temps, puis traitées dans l'ordre (même résultat, sans 18 attentes à la suite)
  const enCache = await Promise.all(cles.map((cle) => caches.default.match(avisCache(cle))
    .then((hit) => (hit ? hit.json().catch(() => null) : null)).catch(() => null)));
  // Une copie d'ici « VF sans VFF prouvée » (gardée 7 jours) : vérifiée dans la mémoire commune, où la tournée a pu
  // écrire la VFF depuis un autre centre de données (L'Odyssée, le 14 novembre 2026 : VFF en base depuis la veille
  // à 19 h, fiche encore « VFQ possible », l'avis gardé près du serveur Oracle). Une VFF ou un « non » : pris tel quel.
  const aVerifier = new Map();
  cles.forEach((cle, i) => {
    const d = enCache[i];
    if (bon(d) && (d.avis.franche || !d.avis.vf)) avis.set(cle, sansFormat(d.avis));
    else { manque.push(cle); if (d) vieux.set(cle, d); if (bon(d)) aVerifier.set(cle, d); }
  });
  // La mémoire commune : un titre déjà demandé ailleurs (un autre centre de données) n'est pas redemandé.
  for (const [cle, d] of await lireAvisGardes(env, manque)) {
    const ici = aVerifier.get(cle);
    if (ici && !(d.t > ici.t && bon(d))) continue;
    vieux.set(cle, d);
    if (bon(d)) { avis.set(cle, sansFormat(d.avis)); await garderAvisIci(cle, d); }
  }
  for (const [cle, d] of aVerifier) if (!avis.has(cle)) avis.set(cle, sansFormat(d.avis));
  // Une VFF vue ces 3 derniers jours, prise dans la copie d'ici : son jour d'arrivée est celui de la table commune
  // (un autre centre de données a pu la voir un jour plus tôt). Plus tard, la copie l'a déjà pris.
  const recentes = cles.map((cle, i) => [cle, enCache[i]])
    .filter(([cle, d]) => avis.has(cle) && d && d.avis && d.avis.vff && d.avis.vffVu >= addDays(parisToday(), -3));
  for (const cle of await joursVffCommuns(env, recentes.map(([cle, d]) => [cle, d.avis]))) {
    const d = recentes.find(([c]) => c === cle)[1];
    avis.set(cle, sansFormat(d.avis));
    await garderAvisIci(cle, d);
  }
  // Un titre déjà vu sans VF passe avant les titres jamais lus (le plus ancien d'abord), avec sa part du plafond du jour :
  // un film peut sortir en VF plus tôt que prévu (The Social Reckoning, le 24 novembre 2026 : avis « non » du 20, jamais
  // relu, les rangées prenaient tout le plafond chaque jour).
  const dejaNon = (c) => { const v = vieux.get(c); return !!(v && v.avis && v.avis.vf === false); };
  const aRelire = manque.filter((c) => !avis.has(c) && dejaNon(c)).sort((a, b) => (vieux.get(a).t || 0) - (vieux.get(b).t || 0));
  const jamaisLus = manque.filter((c) => !avis.has(c) && !dejaNon(c));
  const aLire = [...aRelire, ...jamaisLus].slice(0, SF_MAX);
  // La part gardée ne vaut que pour les rangées, fiches et affiches : ni la photo du jour (sa propre part), ni la tournée
  // de nuit (son propre plafond, et elle relit des avis « VF »).
  const garde = origine === "photo" || opts.relire || opts.forcer || opts.sansSf ? 0 : GARDE_RELECTURES;
  const prise = async (source, liste) => {
    const rel = liste.filter(dejaNon), neufsLus = liste.filter((c) => !dejaNon(c));
    const a = await reserver(env, source, rel.length, origine);
    const b = await reserver(env, source, neufsLus.length, origine, garde);
    return [...rel.slice(0, a), ...neufsLus.slice(0, b)];
  };
  // AIOSources d'abord (base locale sans débrideur ni plafond, repli immédiat si éteint), puis Lumio dans son plafond,
  // puis StreamFusion pour le reste. SF_MAX titres au plus par appel (dans la limite de 50 appels sortants).
  const lus = new Map();
  let nAio = 0;
  if (env.AIOSOURCES_URL && aLire.length) {
    const lusAio = await lireVfAioSources(env, aLire);
    lusAio.forEach((v, k) => lus.set(k, v));
    nAio = lusAio.size;
  }
  // Si un avis était seulement relu en avance par AIOSources (< 3 h, encore bonNormal) et qu'AIOSources n'a rien trouvé
  // de neuf, on garde cet avis sans dépenser le plafond de Lumio ni de StreamFusion.
  const apresAio = aLire.filter((c) => {
    if (lus.has(c)) return false;
    const v = vieux.get(c);
    if (v && bonNormal(v)) { avis.set(c, sansFormat(v.avis)); return false; }
    return true;
  });
  const choisisLumio = env.LUMIO_URL && apresAio.length ? await prise(opts.budget || "lumio", apresAio) : [];
  if (choisisLumio.length) (await lireVfLumio(env, choisisLumio)).forEach((v, k) => lus.set(k, v));
  const reste = opts.relire || opts.sansSf ? [] : aLire.filter((c) => !lus.has(c)).slice(0, Math.max(0, SF_MAX - choisisLumio.length));
  const choisisSf = reste.length && env.STREAMFUSION_URL ? await prise("sf", reste) : [];
  if (choisisSf.length) (await lireVfStreamFusion(env, choisisSf)).forEach((v, k) => lus.set(k, v));
  const nSf = choisisSf.length;
  // « Vu sans VF depuis » : gardé d'un avis à l'autre tant que la VF n'est pas là.
  const neufs = [...lus].map(([cle, lu]) => {
    const v = vieux.get(cle);
    const avant = v && v.avis;
    // Une VF déjà bien vue ne disparaît pas parce qu'il ne reste qu'un petit fichier ce jour-là (siMince).
    const q = (avant && avant.qualite) || {}, vffSure = !!(avant && avant.vff && avant.l === AVIS_FORMAT);
    const a = lu.mince && avant && avant.vf && (vffSure || avant.sources > 1 || q.f || q.u)
      ? { vf: true, sources: avant.sources, ...(avant.qualite ? { qualite: avant.qualite } : {}), ...(vffSure ? { vff: true } : {}) } : lu;
    // Le jour où la VFF prouvée est arrivée (vffDepuis, jour de Paris) : vu seulement si l'avis d'avant disait autre
    // chose (pas de VF, ou une VF sans preuve lue au format 2). Un premier avis, ou un ancien format : on ne sait pas
    // depuis quand (au premier passage, toutes les VFF déjà là auraient été « nouvelles »).
    const vffDepuis = !a.vff ? null : (avant && avant.vffDepuis)
      || (avant && regardRecent(v.t, now) && (avant.vf === false || ((avant.l || 0) >= 2 && !avant.vff)) ? parisToday() : null);
    // Le premier jour où cette VFF a été vue (vffVu), même au premier avis : la date d'une VFF en avance sur sa date
    // française, pour l'Agenda d'AppTV (releaseNote). Une VFF perdue puis revenue repart de ce jour-là.
    const vffVu = !a.vff ? null : (avant && avant.vff && avant.vffVu) || vffDepuis || parisToday();
    // Le jour où les sources sont devenues regardables (vfDepuis : la VF lue ; torDepuis : une vraie sortie chez Torrentio,
    // la VF d'un film français), seulement quand on l'a vu arriver : « Dispo depuis le … » dans l'Agenda, le même pour tous
    // (l'avis est dans la base commune). Un film français « Déjà dispo » sans date n'entrait jamais dans l'Agenda.
    const arrive = (ok, okAvant, garde) => (!ok ? null : (avant && garde) || (avant && !okAvant && regardRecent(v.t, now) ? parisToday() : null));
    const vfDepuis = arrive(a.vf, avant && avant.vf, avant && avant.vfDepuis);
    const torDepuis = arrive(a.tor > 0, avant && avant.tor > 0, avant && avant.torDepuis);
    return [cle, { avis: { ...a, l: AVIS_FORMAT, ...(vffDepuis ? { vffDepuis } : {}), ...(vfDepuis ? { vfDepuis } : {}), ...(torDepuis ? { torDepuis } : {}), ...(vffVu ? { vffVu } : {}), ...(a.vff && avant && avant.franche ? { franche: true } : {}) }, t: now, depuis: a.vf ? null : (v && v.avis && v.avis.vf === false && v.depuis) || now }];
  });
  await garderAvis(env, neufs);
  for (const [cle, d] of neufs) avis.set(cle, sansFormat(d.avis));
  // Devenus regardables aujourd'hui (VFQ ou VFF, vu arriver) : le serveur des affiches les redessine tout de suite
  // (nouvelles.json), sans attendre la nuit (Paper Tiger, I Play Rocky, le 15 décembre 2026 : « Au cinéma » sur l'affiche,
  // « Sortie en VFQ » dans l'Agenda).
  const jourPris = parisToday();
  await noterNouvellesVff(env, neufs.filter(([, d]) => d.avis.vf && d.avis.vfDepuis === jourPris).map(([c]) => c)).catch((e) => console.warn(`nouvelles VFF : ${e && e.message}`));
  // Pas relu (plafond, panne) : un avis « VF » d'un ancien format, encore dans ses 7 jours, plutôt que rien ; sans sa
  // VFF, prouvée par une règle plus lâche (L'Odyssée : un seul fichier d'une petite équipe) : le doute plutôt que l'erreur.
  // Un avis « VF » au format du jour (VFF prouvée ou non) : gardé bien au-delà (AVIS_VF_SECOURS_MS), une VF publiée ne
  // disparaît pas, et Torrentio en sait moins que Lumio (I Want Your Sex, le 27 novembre 2026 : avis VFF périmé, plafond
  // pris à minuit, retombée sur Torrentio, « Dispo vers le 29 nov. » sur la fiche et au 29 dans l'Agenda d'AppTV).
  for (const [cle, d] of vieux) {
    if (avis.has(cle) || !d || !d.avis || d.avis.vf !== true || !(d.t > 0)) continue;
    if (now - d.t >= (d.avis.l === AVIS_FORMAT ? AVIS_VF_SECOURS_MS : AVIS_OUI_MS)) continue;
    const { vff, vffDepuis, vffVu, ...sans } = sansFormat(d.avis);
    avis.set(cle, d.avis.l === AVIS_FORMAT ? sansFormat(d.avis) : sans);
  }
  const plafond = reste.length > nSf && cles.some((c) => !avis.has(c));
  // Un avis mince (siMince) ne dit rien : comme s'il n'y en avait pas.
  for (const [cle, a] of [...avis]) if (a.mince) avis.delete(cle);
  // trace : ce qui a été lu, pour les tournées (à lire dans leur réponse)
  return { avis, plafond, trace: { erreurPlafond, aioUrl: !!env.AIOSOURCES_URL, aio: nAio, lumioUrl: !!env.LUMIO_URL, aLire: aLire.length, lumio: choisisLumio.length, sf: nSf, lus: Object.fromEntries(lus) } };
}

/**
 * L'avis pour « SANS VF » (data/sans-vf.json) : { etat: "non" } seulement si Torrentio, Lumio et StreamFusion ont vu des
 * sources et les ont toutes écartées pour leur langue (Bad Genius). « vf » si l'un d'eux a la VF (Chocolate : rien chez
 * Torrentio, MULTi.VFF chez les deux autres). « doute » sinon : une réponse qui ne dit pas ça clairement ne marque rien
 * (Locataires : « 2 sources trouvées, aucune prête chez AllDebrid » ; « Aucune source trouvée » : le site cherché était
 * peut-être en panne). { plafond: true } : son plafond du jour atteint (voir PLAFONDS), à part de celui des rangées.
 * Films, quand les trackers français sont réglés : Torrentio puis eux (vfDesTrackers), sans débrideur ni plafond. Entre
 * le 8 novembre et le 23 décembre 2026, Lumio et StreamFusion n'avaient plus dit un seul « non » net : la liste restait à
 * 8 films. Il faut SANSVF_SOURCES sources : un film qui ne circule pas ne prouve rien. « panne » : une source n'a pas
 * répondu, le film est à relire. Le dernier mot, avant de marquer un film : avisSansVfFinal. lu : { vf, sources }, Torrentio déjà lu par le script (machine GitHub). lent : les trackers ont été lus, le script attend avant le suivant (sinon ils se ferment).
 */
const SANSVF_SOURCES = 5;
export async function avisSansVf(env, imdb, serie = false, lu = null) {
  // Série : son premier épisode (S1 É1), comme les affiches jugent une série.
  const cle = serie ? `series/${imdb}:1:1` : `movie/${imdb}`;
  const torrentio = lu || (await lireVf(env, [cle])).get(cle);
  const parTrackers = !serie && trackersRegles(env);
  if (!torrentio && parTrackers) return { etat: "panne" };
  if (!torrentio || !(torrentio.sources > 0)) return { etat: "doute" };
  if (torrentio.vf) return { etat: "vf" };
  if (parTrackers) {
    if (torrentio.sources < SANSVF_SOURCES) return { etat: "doute" };
    return { etat: (await avisTrackers(env, imdb)) || "panne", lent: true };
  }
  if (!env.LIENS || !(await reserver(env, "sansvf", 1, "sansvf"))) return { plafond: true };
  const lumio = await refusLumio(env, cle);
  if (lumio !== "non") return { etat: lumio || "doute" };
  const sf = await refusStreamFusion(env, cle);
  return { etat: sf || "doute" };
}

/**
 * Dernier regard avant de marquer un film « SANS VF », demandé par une tâche à part (build_sans_vf.py --final) parce
 * qu'AIOSources ne tourne pas toute la journée : « absent » quand il ne répond pas, et le film attend la fois suivante.
 * Avant le 1er janvier 2027, la tournée de nuit prenait son silence pour un « pas de VF ». AIOSources (sans débrideur)
 * d'abord ; toutes : s'il n'a pas de VF, Lumio, puis StreamFusion si Lumio ne dit rien de clair, dans le plafond du jour
 * (sansvf, par le compte AllDebrid) ; une panne de ces deux-là ne change rien. « seul » : l'un d'eux annonce une VF que
 * personne d'autre n'a (Unstoppable, 2018 : deux fichiers, en VOSTFR) ; le film n'est pas marqué, et il est relu chaque mois.
 */
export async function avisSansVfFinal(env, imdb, toutes = false) {
  const cle = `movie/${imdb}`;
  const fichiers = await catalogueAioSources(env, imdb);
  if (!fichiers) return { etat: "absent" };
  const aio = await avisAioSources(env, cle, fichiers);
  if (aio) return { etat: aio.vf ? "vf" : "doute" };
  if (!toutes || (!env.LUMIO_URL && !env.STREAMFUSION_URL)) return { etat: "non" };
  if (!env.LIENS || !(await reserver(env, "sansvf", 1, "sansvf"))) return { plafond: true };
  return { etat: ((await refusLumio(env, cle)) || (await refusStreamFusion(env, cle))) === "vf" ? "seul" : "non" };
}

/** « vf », « non », « doute » ou null (en panne) d'après les trackers. Une session sert 20 minutes. */
const SESSION_TRACKERS_MS = 20 * 60000;
let sessionTrackers = null;   // { cookie, until }
async function avisTrackers(env, imdb) {
  const d = await tmdb(env, `/find/${imdb}`, { external_source: "imdb_id" }).catch(() => null);
  const film = d && (d.movie_results || [])[0];
  if (!film) return null;
  if (!sessionTrackers || Date.now() > sessionTrackers.until) {
    const { cookie } = await connexion(env);
    if (!cookie) return null;
    sessionTrackers = { cookie, until: Date.now() + SESSION_TRACKERS_MS };
  }
  const avis = await vfDesTrackers(env, sessionTrackers.cookie, film);
  if (!avis) sessionTrackers = null;   // session peut-être fermée : une neuve au prochain film
  return avis;
}

/**
 * Les vieux films que quelqu'un a ouverts et qui n'ont aucune plateforme en France : examinés en premier la nuit
 * (scripts/build_sans_vf.py), qui ne lisait que les plus connus (Take My Hand, 2024, n'y serait jamais passé). Table
 * sansvf_demandes ; chaque film est écrit une fois, renoté au plus une fois par semaine et par instance.
 */
let sansVfPret = null;
const preparerSansVf = (env) => (sansVfPret = sansVfPret || env.LIENS.prepare(
  "CREATE TABLE IF NOT EXISTS sansvf_demandes (imdb TEXT PRIMARY KEY, tmdb INTEGER NOT NULL, t INTEGER NOT NULL)").run()
  .catch((e) => { sansVfPret = null; throw e; }));
const sansVfNotes = new Map();
export async function demanderSansVf(env, imdb, tmdbId, now = Date.now()) {
  if (!env.LIENS || !/^tt\d{1,10}$/.test(imdb || "") || !(Number(tmdbId) > 0) || now - (sansVfNotes.get(imdb) || 0) < TRACKERS_RENOTE_MS) return;
  if (sansVfNotes.size > 20000) sansVfNotes.clear();
  sansVfNotes.set(imdb, now);
  await preparerSansVf(env);
  await env.LIENS.prepare("INSERT INTO sansvf_demandes (imdb, tmdb, t) VALUES (?1, ?2, ?3) ON CONFLICT(imdb) DO UPDATE SET t = ?3").bind(imdb, Number(tmdbId), now).run();
}
/** Les films demandés depuis 60 jours, les derniers ouverts d'abord : [{ imdb, tmdb }]. */
export async function sansVfDemandes(env, now = Date.now()) {
  if (!env.LIENS) return [];
  await preparerSansVf(env);
  const { results } = await env.LIENS.prepare("SELECT imdb, tmdb FROM sansvf_demandes WHERE t >= ?1 ORDER BY t DESC LIMIT 2000").bind(now - TRACKERS_DEMANDE_JOURS * 86400000).all();
  return results || [];
}

/**
 * Les films dont l'arrivée VFF a été observée (vff_jours.depuis ou vff_trackers.jour) : [{ imdb, jour }], jour le plus
 * ancien retenu par film. Sert au script nocturne (scripts/build_fenetres_vff.py) pour apprendre les délais réels par studio.
 */
export async function historiqueVff(env) {
  if (!env.LIENS) return [];
  const parImdb = new Map();
  const noter = (cle, jour) => {
    const imdb = (/^movie\/(tt\d{1,10})$/.exec(cle || "") || [])[1];
    if (!imdb || !/^\d{4}-\d{2}-\d{2}$/.test(jour || "")) return;
    const avant = parImdb.get(imdb);
    if (!avant || jour < avant) parImdb.set(imdb, jour);
  };
  try {
    await preparerJours(env);
    const { results } = await env.LIENS.prepare("SELECT cle, depuis FROM vff_jours WHERE cle LIKE 'movie/tt%' AND depuis IS NOT NULL LIMIT 5000").all();
    for (const r of results || []) noter(r.cle, r.depuis);
  } catch (e) { /* table pas encore prête */ }
  try {
    const { results } = await env.LIENS.prepare("SELECT cle, jour FROM vff_trackers WHERE cle LIKE 'movie/tt%' AND jour IS NOT NULL AND jour != '' LIMIT 5000").all();
    for (const r of results || []) noter(r.cle, r.jour);
  } catch (e) { /* table pas encore créée */ }
  return [...parImdb].map(([imdb, jour]) => ({ imdb, jour })).sort((a, b) => b.jour.localeCompare(a.jour));
}

/** Les flux d'un addon de sources pour cette clé, ou null (panne, pas de lien). */
async function fluxDe(url, cle) {
  const base = String(url || "").trim().replace(/\/manifest\.json$/, "");
  if (!/^https:\/\//.test(base)) return null;
  try {
    const res = await fetch(`${base}/stream/${cle}.json`, { signal: AbortSignal.timeout(SF_ATTENTE_MS) });
    return res.ok ? ((await res.json()) || {}).streams || [] : null;
  } catch (e) { return null; }
}
const texteFlux = (s) => `${s.name || ""} ${s.title || ""} ${s.description || ""}`;

/** Lumio : « vf » (des sources), « non » (« 5 sources, mais aucune ne passe vos filtres », « Langues »), ou null. */
async function refusLumio(env, cle) {
  const streams = await fluxDe(env.LUMIO_URL, cle);
  if (!streams) return null;
  if (streams.some((s) => s.url || s.infoHash)) return "vf";
  return streams.some((s) => /[1-9]\d*\s+sources?\b[\s\S]*ne passe/i.test(texteFlux(s)) && /langues?/i.test(texteFlux(s))) ? "non" : null;
}

/** StreamFusion : « non » (« Aucun résultat trouvé, 9 exclus… exclusion langue »), « vf » (des sources), ou null. */
async function refusStreamFusion(env, cle) {
  const streams = await fluxDe(env.STREAMFUSION_URL, cle);
  if (!streams) return null;
  const vide = streams.find((s) => /aucun r[ée]sultat/i.test(texteFlux(s)));
  if (vide) return /[1-9]\d*\s+exclus\b/i.test(texteFlux(vide)) && /langu/i.test(texteFlux(vide)) ? "non" : null;
  return streams.some((s) => !autreLangue(texteFlux(s))) ? "vf" : null;
}

async function lireVfStreamFusion(env, cles) {
  const base = String(env.STREAMFUSION_URL || "").trim().replace(/\/manifest\.json$/, "");
  if (!/^https:\/\//.test(base)) return new Map();
  const lus = await Promise.all(cles.slice(0, SF_MAX).map(async (cle) => {
    try {
      const res = await fetch(`${base}/stream/${cle}.json`, { signal: AbortSignal.timeout(SF_ATTENTE_MS) });
      if (!res.ok) return null;
      const streams = ((await res.json()) || {}).streams || [];
      const texte = (s) => `${s.name || ""} ${s.title || ""} ${s.description || ""}`;
      const vides = streams.filter((s) => /aucun r[ée]sultat/i.test(texte(s)));
      if (vides.length) {
        // « Aucun résultat » : StreamFusion a cherché et n'a trouvé aucune source en français. Sans VF, même sans source
        // écartée (le fichier pas encore sorti, ou pas encore trouvé) : compté comme au moins une source en VO, pour
        // que la date ne décide pas à sa place. Avant, 空枪 (film chinois sorti en numérique en Chine la veille) était
        // N°1 des Tendances, « Dispo depuis le 23 oct. » : rien chez StreamFusion, donc la date seule.
        const exclus = Number((/(\d+)\s+exclus/i.exec(texte(vides[0])) || [])[1]) || 0;
        return [cle, { vf: false, sources: Math.max(1, exclus) }];
      }
      // Des sources VF (celles qu'on peut lire, en cache chez le débrideur) : leur qualité aussi (« 4K DV » en VF).
      // Sans celles filmées dans une salle de cinéma (CAM, TS, TC) : pas une sortie (voir filmeEnSalle).
      const vraies = await duBonFilm(env, cle, streams.filter((s) => !filmeEnSalle(s)), texte);
      // Un nom qui dit une autre langue (autreLangue) : une source, pas une VF.
      const fr = vraies.filter((s) => !autreLangue(texte(s)));
      return [cle, fr.length ? await siMince(env, cle, avisDesFichiers(fr, texte, true)) : { vf: false, sources: vraies.length }];
    } catch (e) { return null; }
  }));
  return new Map(lus.filter(Boolean));
}

/** Pour les tests : oublie les plafonds atteints et la table des avis déjà préparée. */
export const oublierAvis = () => { oublierPlafonds(); oublierTournees(); avisPret = null; joursPrets = null; sansVfPret = null; sansVfNotes.clear(); sessionTrackers = null; };

export async function lireVf(env, cles) {
  try {
    const url = `${relaisUrl(env)}/vf.json?v=${cles.join(",")}`;
    // RELAIS_KEY (secret facultatif, la même valeur que la variable du service d'affiches) : sans elle, le service
    // ne lit pour nous une liste pas encore dans son cache que s'il n'a pas de clé lui-même (affiches/lib/relais.js).
    const res = await fetch(url, { signal: AbortSignal.timeout(4000), cf: { cacheTtl: 3600, cacheEverything: true },
      headers: env.RELAIS_KEY ? { "X-Relais-Cle": env.RELAIS_KEY } : {} });
    if (!res.ok) return new Map();
    const d = await res.json();
    const lus = new Map(cles.map((c) => [c, d && d[c]]).filter(([, x]) => x && typeof x.vf === "boolean"));
    // null : le service a essayé, Torrentio n'a pas répondu. Sans la clé du relais (copie de l'addon), il n'essaie pas.
    lus.pasLus = env.RELAIS_KEY ? cles.filter((c) => d && d[c] === null) : [];
    return lus;
  } catch { return new Map(); }
}
