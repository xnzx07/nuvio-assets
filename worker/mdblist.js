/**
 * Les listes MDBList d'un utilisateur, en rangées d'accueil (une rangée sur mesure avec « md », voir config.js).
 *
 * md : « pseudo/nom-de-la-liste » (la fin du lien mdblist.com/lists/…), « id:123 » (liste rendue sans pseudo par
 * MDBList) ou « watchlist ». Une liste publique se lit sans clé ; une liste privée et la liste de suivi demandent la
 * clé MDBList de l'utilisateur (cfg.mk), lue avec son propre quota (1 000 appels par jour en compte gratuit).
 */
import { sha256 } from "./outils-serveur.js";

const SITE = "https://mdblist.com";
const API = "https://api.mdblist.com";
const GARDE_S = 3600;          // une liste lue resert 1 h : un titre ajouté chez MDBList arrive dans les heures qui suivent
export const LISTE_MAX = 500;  // titres lus au plus par liste
// Lettres accentuées comprises : MDBList garde les accents dans ses adresses (« téléfilms-de-noël »).
const PSEUDO_LISTE = /^(?!\.+\/)[\p{L}\p{M}\p{N}._-]{1,60}\/(?!\.+$)[\p{L}\p{M}\p{N}._-]{1,120}$/u;

export const cleMdblist = (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{10,80}$/.test(v.trim()) ? v.trim() : "");

/** « md » tel qu'il peut être gardé dans les réglages, "" sinon. */
export const refListe = (v) => (typeof v === "string" && (v === "watchlist" || /^id:\d{1,10}$/.test(v) || PSEUDO_LISTE.test(v)) ? v : "");

/** Ce qu'on colle (lien d'une liste, ou « pseudo/nom ») → « pseudo/nom », "" si ce n'en est pas un. */
export function adresseListe(texte) {
  const t = String(texte || "").trim().split(/[?#]/)[0];
  const lien = /^(?:https?:\/\/)?(?:www\.)?mdblist\.com\/lists\/([^/]+\/[^/]+)(?:\/json)?\/?$/i.exec(t);
  let ref = lien ? lien[1] : t;
  // Copié depuis la barre d'adresse, « é » arrive en « %C3%A9 ».
  try { ref = decodeURIComponent(ref); } catch { return ""; }
  return PSEUDO_LISTE.test(ref) ? ref : "";
}

export class ErreurMdblist extends Error {
  constructor(status) { super(`MDBList ${status}`); this.status = status; }
}

async function json(url) {
  const r = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "catalogue-fr" }, signal: AbortSignal.timeout(8000) })
    .catch(() => null);
  if (!r) throw new ErreurMdblist(503);
  if (!r.ok) throw new ErreurMdblist(r.status);
  return r.json().catch(() => { throw new ErreurMdblist(502); });
}

const parApi = (chemin, cle, params = {}) => json(`${API}${chemin}?${new URLSearchParams({ ...params, apikey: cle })}`);

/** Les titres d'une réponse de MDBList (tableau, ou { movies, shows }) : [{ tmdb, type }], dans l'ordre de la liste. */
function titres(d) {
  const liste = Array.isArray(d) ? d
    : [...((d && d.movies) || []).map((x) => ({ mediatype: "movie", ...x })), ...((d && d.shows) || []).map((x) => ({ mediatype: "show", ...x }))]
      .sort((a, b) => (a.rank || 0) - (b.rank || 0));
  return liste.map((x) => ({ tmdb: Number((x.ids && x.ids.tmdb) || x.id), type: x.mediatype === "show" ? "series" : x.mediatype === "movie" ? "movie" : "" }))
    .filter((x) => x.type && Number.isInteger(x.tmdb) && x.tmdb > 0)
    .slice(0, LISTE_MAX);
}

async function chercher(md, cle) {
  const params = { limit: LISTE_MAX };
  if (md === "watchlist") {
    if (!cle) throw new ErreurMdblist(401);
    return titres(await parApi("/watchlist/items", cle, { ...params, sort: "added" }));
  }
  const id = /^id:(\d+)$/.exec(md);
  if (!id) {
    // La liste publique d'abord : elle ne compte pas dans le quota de la clé.
    try { return titres(await json(`${SITE}/lists/${md}/json?limit=${LISTE_MAX}`)); }
    catch (e) { if (!cle) throw e; }
  }
  if (!cle) throw new ErreurMdblist(401);
  return titres(await parApi(`/lists/${id ? id[1] : md}/items`, cle, params));
}

/** Les titres de la liste, gardés 1 h (par liste et par clé). Lève ErreurMdblist, jamais gardée. */
export async function lireListe(md, cle = "") {
  const garde = new Request(`https://cache.local/mdblist/${await sha256(`${md}|${cle}`)}`);
  const hit = await caches.default.match(garde).catch(() => null);
  if (hit) return hit.json();
  const lus = await chercher(md, cle);
  await caches.default.put(garde, new Response(JSON.stringify(lus), { headers: { "Cache-Control": `public, max-age=${GARDE_S}` } })).catch(() => {});
  return lus;
}

/** Les listes du compte (privées comprises) et sa liste de suivi. */
async function mesListes(cle) {
  const d = await parApi("/lists/user", cle);
  const listes = (Array.isArray(d) ? d : []).map((l) => ({
    md: l.user_name && l.slug && refListe(`${l.user_name}/${l.slug}`) ? `${l.user_name}/${l.slug}` : refListe(`id:${l.id}`),
    nom: String(l.name || "Liste").slice(0, 40),
    nb: Number(l.items) || 0,
    privee: !!l.private,
  })).filter((l) => l.md);
  return [{ md: "watchlist", nom: "Ma liste de suivi (watchlist)", privee: true }, ...listes];
}

const MESSAGES = {
  401: "Clé MDBList refusée : recopie-la depuis mdblist.com → Preferences → API.",
  403: "MDBList refuse l'accès à cette liste avec cette clé.",
  404: "Liste introuvable. Si elle est privée, mets d'abord ta clé MDBList.",
  429: "Ta clé MDBList a atteint sa limite du jour : réessaie demain.",
};

/**
 * POST /mdblist, pour la page de personnalisation : { cle } → { listes } ; { liste, cle? } → { md, films, series }
 * (la liste collée est lue : on sait tout de suite si elle est lisible).
 */
export async function routeMdblist(request) {
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
  if (request.method !== "POST") return reply({ error: "Méthode non prise en charge." }, 405);
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply({ error: "interdit" }, 403);
  const body = await request.json().catch(() => null);
  if (!body) return reply({ error: "Demande illisible." }, 400);
  const cle = cleMdblist(body.cle);
  try {
    if (body.liste === undefined) {
      if (!cle) return reply({ error: MESSAGES[401] }, 401);
      return reply({ listes: await mesListes(cle) });
    }
    const md = refListe(body.liste) || adresseListe(body.liste);
    if (!md) return reply({ error: "Ce n'est pas un lien de liste MDBList (mdblist.com/lists/pseudo/nom-de-la-liste)." }, 400);
    const lus = await lireListe(md, cle);
    return reply({ md, films: lus.filter((x) => x.type === "movie").length, series: lus.filter((x) => x.type === "series").length });
  } catch (e) {
    if (!(e instanceof ErreurMdblist)) throw e;
    return reply({ error: MESSAGES[e.status] || "MDBList ne répond pas : réessaie dans un instant." }, MESSAGES[e.status] ? e.status : 502);
  }
}
