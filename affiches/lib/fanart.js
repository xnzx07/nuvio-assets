/**
 * Les affiches portrait sans texte de fanart.tv, quand TMDB n'en a aucune de propre (Taxi, Loup, Un amour impossible) :
 * mieux que l'image de fond recadrée en portrait. Essai du 21 décembre 2026 : 9 des 37 titres connus sans portrait propre
 * chez TMDB, toutes vraiment sans titre (langue « 00 » de fanart.tv).
 * FANART_API_KEY : sans elle, rien n'est demandé. Un film par son identifiant TMDB, une série par celui de TheTVDB.
 */
const API = "https://webservice.fanart.tv/v3";
export const FANART_IMAGE = /^https:\/\/assets\.fanart\.tv\/fanart\/[\w./-]+\.(?:jpe?g|png)$/i;
const DELAI_MS = 2500, GARDE_MS = 7 * 86400000, GARDE_ECHEC_MS = 3600000, GARDE_MAX = 20000;

let memo = new Map();   // "movie/12" → { promesse, fin }
export function resetFanart() { memo = new Map(); }

async function lire(cle, adresse, fetchImpl) {
  const r = await fetchImpl(`${API}/${adresse}?api_key=${encodeURIComponent(cle)}`, { signal: AbortSignal.timeout(DELAI_MS) });
  if (r.status === 404) return [];   // titre inconnu : une vraie réponse
  if (!r.ok) throw new Error(`fanart.tv ${r.status}`);
  const d = await r.json();
  return ((d && (d.movieposter || d.tvposter)) || [])
    .filter((x) => x && x.lang === "00")
    .sort((a, b) => Number(b.likes || 0) - Number(a.likes || 0))
    .map((x) => String(x.url || "").replace(/^http:/, "https:"))
    .filter((u) => FANART_IMAGE.test(u))
    .slice(0, 3);
}

/** Adresses des affiches sans texte d'un titre, les plus aimées d'abord ; [] sans clé, sans affiche ou en panne. */
export function affichesFanart(env, { type, tmdbId, tvdbId }, fetchImpl = fetch) {
  const id = type === "series" ? tvdbId : tmdbId;
  if (!env.FANART_API_KEY || !Number.isInteger(id)) return Promise.resolve([]);
  const adresse = `${type === "series" ? "tv" : "movies"}/${id}`, now = Date.now(), hit = memo.get(adresse);
  if (hit && hit.fin > now) return hit.promesse;
  const entree = { fin: now + GARDE_MS };
  entree.promesse = lire(env.FANART_API_KEY, adresse, fetchImpl).catch(() => { entree.fin = Date.now() + GARDE_ECHEC_MS; return []; });
  memo.delete(adresse);
  memo.set(adresse, entree);
  while (memo.size > GARDE_MAX) memo.delete(memo.keys().next().value);
  return entree.promesse;
}
