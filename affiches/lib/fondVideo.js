/**
 * Une image de fond pour un titre que TMDB connaît sans aucune image de fond (Hansel & Gretel's Halloween, novembre
 * 2026 : une affiche, rien d'autre) : une vraie image de sa bande-annonce YouTube, celle que TMDB donne pour le titre.
 * YouTube garde trois images tirées de la vidéo (vers le quart, la moitié et les trois quarts : maxres1 à maxres3),
 * en 1280 × 720 et sans rien par-dessus, au contraire de la miniature (« TRAILER », logo de la chaîne). On garde la
 * plus belle : ni trop sombre, ni unie, sans texte (sous-titres, cartons, titre). Aucune : l'affiche floutée en fond
 * (lib/contenu.js, fondAffiche).
 */
import sharp from "sharp";
import { tmdbGet } from "./tmdb.js";
import { lignesDeTexte } from "./texte.js";

const YT = "https://i.ytimg.com/vi/";
const DELAI_MS = 3000;
const VIDEOS_MAX = 2;                 // bandes-annonces essayées, dans l'ordre de préférence
const LARGEUR_MIN = 1000;             // une image plus petite : pas une vraie image maxres
const LUMIERE_MIN = 28;               // luminosité moyenne (0-255) sous laquelle l'image est trop sombre (bandes-annonces
                                      // d'horreur : 43, 36 et 22 pour Hansel & Gretel's Halloween)
const ECART_MIN = 18;                 // écart-type sous lequel l'image est presque unie (fondu au noir, carton uni)
const GARDE_MS = 6 * 3600 * 1000, GARDE_INCERTAIN_MS = 10 * 60 * 1000, GARDE_MAX = 5000;

let gardes = new Map();               // "type:tmdbId" → { fin, promesse de { url, incertain } }
export function resetFondVideo() { gardes = new Map(); }

/** Les bandes-annonces YouTube d'abord (officielles d'abord), puis les teasers ; jamais un making-of. */
export function videosPreferees(results) {
  const rang = (v) => (v.type === "Trailer" ? 0 : v.type === "Teaser" ? 2 : 4) + (v.official === false ? 1 : 0);
  return (results || [])
    .filter((v) => v.site === "YouTube" && /^[\w-]{6,20}$/.test(v.key || "") && ["Trailer", "Teaser", "Clip"].includes(v.type))
    .sort((a, b) => rang(a) - rang(b))
    .slice(0, VIDEOS_MAX)
    .map((v) => v.key);
}

/**
 * Note d'une image : null si elle ne convient pas (trop petite, trop sombre, presque unie, avec du texte), sinon un
 * nombre (plus haut = mieux : contraste et lumière, sans aller jusqu'au blanc brûlé).
 */
export async function noteImage(image) {
  const img = sharp(image);
  const meta = await img.metadata();
  if (!meta.width || meta.width < LARGEUR_MIN) return null;
  const st = await img.clone().grayscale().stats();
  const { mean, stdev } = st.channels[0];
  if (mean < LUMIERE_MIN || stdev < ECART_MIN) return null;
  if ((await lignesDeTexte(image)) > 0) return null;
  return stdev + Math.min(mean, 130) / 2;
}

/** { note } d'une image YouTube, { note: null } si elle ne convient pas ou n'existe pas, { illisible } en panne. */
async function lireImage(url, fetchImpl) {
  try {
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(DELAI_MS) });
    if (!r.ok) return r.status >= 500 || r.status === 429 ? { illisible: true } : { note: null };
    return { note: await noteImage(Buffer.from(await r.arrayBuffer())) };
  } catch {
    return { illisible: true };
  }
}

async function chercher(env, type, tmdbId, fetchImpl) {
  let incertain = false;
  const d = await tmdbGet(env, `/${type === "series" ? "tv" : "movie"}/${tmdbId}/videos`, { include_video_language: "fr,en,null" }, fetchImpl)
    .catch(() => { incertain = true; return null; });
  for (const cle of videosPreferees(d && d.results)) {
    const urls = [1, 2, 3].map((n) => `${YT}${cle}/maxres${n}.jpg`);
    const notes = await Promise.all(urls.map((u) => lireImage(u, fetchImpl)));
    if (notes.some((n) => n.illisible)) incertain = true;
    let meilleure = -1;
    notes.forEach((n, i) => { if (n.note != null && (meilleure < 0 || n.note > notes[meilleure].note)) meilleure = i; });
    if (meilleure >= 0) return { url: urls[meilleure], incertain };
  }
  return { url: null, incertain };
}

/**
 * { url : l'adresse de la plus belle image de bande-annonce (https://i.ytimg.com/…), ou null ; incertain : une
 * lecture a échoué (le choix peut changer : l'affiche prend alors le cache court) }. Gardé 6 h par titre (10 min si
 * incertain) : trois images à lire, pour les seuls titres sans image de fond.
 */
export function fondVideo(env, type, tmdbId, fetchImpl = fetch) {
  const cle = `${type}:${tmdbId}`, now = Date.now(), g = gardes.get(cle);
  if (g && g.fin > now) return g.promesse;
  const entree = { fin: now + GARDE_MS, promesse: chercher(env, type, tmdbId, fetchImpl) };
  entree.promesse.then((r) => { if (r.incertain) entree.fin = Date.now() + GARDE_INCERTAIN_MS; });
  gardes.set(cle, entree);
  while (gardes.size > GARDE_MAX) gardes.delete(gardes.keys().next().value);
  return entree.promesse;
}
