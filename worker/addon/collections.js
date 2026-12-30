/** Les collections Nuvio et l'ordre de l'accueil. */
import { lireListe, ErreurMdblist } from "../mdblist.js";
import { PROVIDERS, GENRES, langOf, hasGlobalFilters, plateformeAbsente, fournisseursIci } from "../config.js";
import { addonId } from "../hote.js";
import { TOPS } from "../top-plateformes.js";
import { ASSETS } from "./constantes.js";
import { homeDefs, dossierDefs } from "./definitions.js";
import { tmdb } from "./tmdb.js";
import { maxDate } from "./rangees.js";


export async function loadCollections() {
  const res = await fetch(`${ASSETS}/collections/collections.json`, { cf: { cacheTtl: 600, cacheEverything: true } });
  return res.ok ? res.json() : [];
}

/** Applique pays et filtres globaux aux sources TMDB « discover » d'une tuile. */
function filterSource(src, cfg) {
  if (src.provider !== "tmdb" || src.tmdbSourceType !== "DISCOVER") return src;
  const f = { ...(src.filters || {}) };
  const col = src.mediaType === "TV" ? 2 : 1;
  const excluded = new Set(String(f.withoutGenres || "").split(/[|,]/).filter(Boolean));
  for (const name of cfg.e) { const g = GENRES.find(([n]) => n === name); if (g && g[col]) excluded.add(String(g[col])); }
  if (cfg.f) (col === 2 ? ["80", "10768"] : ["27", "53"]).forEach((g) => excluded.add(g));
  if (excluded.size) f.withoutGenres = [...excluded].join("|");
  if (f.watchRegion) f.watchRegion = cfg.g;
  if (f.withWatchProviders) f.withWatchProviders = fournisseursIci(f.withWatchProviders, cfg.g);
  if (cfg.m) f.voteAverageGte = Math.max(Number(f.voteAverageGte) || 0, cfg.m);
  if (cfg.a) f.releaseDateGte = maxDate(f.releaseDateGte, `${cfg.a}-01-01`);
  return { ...src, filters: f };
}

/**
 * Tuiles masquées et ordre choisi sont repérés par leur position dans le fichier : une nouvelle tuile
 * s'ajoute donc en fin de collection, une tuile déplacée demande de traduire les anciens liens (voir
 * oldTiles dans config.js), et l'ordre d'affichage par défaut se règle ici : les tuiles listées
 * d'abord, dans cet ordre, puis les autres dans l'ordre du fichier.
 */
const DEFAULT_ORDER = {
  studios: ["studio-33", "marvel-studios", "warner-bros", "dc-comics"],
};
export function displayOrder(c, folders) {
  const order = DEFAULT_ORDER[c.id];
  if (!order) return folders;
  const rank = (f) => { const i = order.indexOf(f.id); return i < 0 ? order.length : i; };
  return [...folders].sort((a, b) => rank(a) - rank(b));
}
/** Place d'une tuile de la collection Plateformes : celle de sa plateforme dans cfg.p (les autres après). */
function rangPlateforme(f, cfg) {
  const p = PROVIDERS.find((x) => x.folder === f.id);
  const k = p ? cfg.p.indexOf(p.id) : -1;
  return k < 0 ? cfg.p.length : k;
}
/** Ordre choisi sur la page (positions dans le fichier) ; les tuiles absentes gardent l'ordre habituel, après. */
function userOrder(order, folders, pos) {
  if (!order || !order.length) return folders;
  const rank = (f) => { const k = order.indexOf(pos(f)); return k < 0 ? order.length : k; };
  return [...folders].sort((a, b) => rank(a) - rank(b));
}

/** Rangée de l'addon dans une collection : l'identifiant de cet addon-ci (une copie a le sien, « .perso »). */
const notreAddon = (src, id) => (src.provider === "addon" && src.addonId && src.addonId.startsWith("com.xnzx07.catalogue-fr")
  ? { ...src, addonId: id } : src);

/** Collections Nuvio filtrées : collections, plateformes et tuiles choisies, filtres appliqués. */
/**
 * La tuile d'une liste MDBList rangée dans une collection : au bout de la collection, son nom écrit dessus, au format
 * des autres tuiles, et pour image le fond (ou l'affiche) du premier titre de la liste (route /couverture).
 */
function tuileDeListe(d, c, url) {
  const forme = (c.folders[0] && c.folders[0].tileShape) || "POSTER";
  const base = url ? url.origin + url.pathname.replace(/\/collections\.json$/, "") : "";
  return {
    id: `liste-mdblist-${d.i}`, title: d.name, tileShape: forme, hideTitle: false, focusGifEnabled: false,
    sources: [{ provider: "addon", addonId: "com.xnzx07.catalogue-fr", type: d.type, catalogId: d.id }],
    ...(base ? { coverImageUrl: `${base}/couverture/${d.i}.jpg?f=${forme === "POSTER" ? "portrait" : "paysage"}` } : {}),
  };
}

/**
 * /couverture/<i>.jpg, l'image de la tuile de la liste x[i]. En paysage : la tuile dessinée comme celles de Genres par le
 * serveur des affiches (affiches/lib/tuile-liste.js : nom, fond flou du premier titre, éventail des 5 premières
 * affiches), gardée un jour ; sans serveur ou s'il ne répond pas, le fond du premier titre seul. En portrait (f=portrait) :
 * l'affiche du premier titre. { url } pour un renvoi vers TMDB, { jpg } pour la tuile dessinée, null sans image.
 */
export async function couvertureDeListe(env, cfg, i, portrait) {
  const x = cfg.x[i];
  if (!x || !x.md) return null;
  let titres;
  try { titres = await lireListe(x.md, cfg.mk); } catch (e) { if (e instanceof ErreurMdblist) return null; throw e; }
  const voulus = titres.filter((t) => x.t === 2 || t.type === (x.t === 1 ? "series" : "movie")).slice(0, 8);
  const fiches = await Promise.all(voulus.map((t) => tmdb(env, `/${t.type === "series" ? "tv" : "movie"}/${t.tmdb}`, {}, langOf(cfg))));
  const fond = (fiches.find((d) => d.backdrop_path) || {}).backdrop_path;
  if (portrait) { const a = (fiches.find((d) => d.poster_path) || {}).poster_path; return a ? { url: `https://image.tmdb.org/t/p/w500${a}` } : null; }
  if (!fond) return null;
  const secours = { url: `https://image.tmdb.org/t/p/w780${fond}` };
  const affiches = fiches.map((d) => d.poster_path).filter(Boolean).slice(0, 5);
  if (!affiches.length || !/^https:\/\/[^/]+/.test(env.RELAIS_URL || "")) return secours;
  // v : à changer avec le dessin (affiches/lib/tuile-liste.js), pour ne pas ressortir une ancienne tuile gardée ici.
  const q = new URLSearchParams({ t: x.n || "Ma liste", f: fond, p: affiches.join(","), v: "1" });
  const demande = new Request(`${env.RELAIS_URL.replace(/\/+$/, "")}/tuile-liste.jpg?${q}`);
  const garde = await caches.default.match(demande).catch(() => null);
  if (garde) return { jpg: await garde.arrayBuffer() };
  try {
    const r = await fetch(demande, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) return secours;
    const jpg = await r.arrayBuffer();
    // Seulement un vrai JPEG : un serveur pas encore à jour répond « introuvable », parfois avec un code 200.
    const debut = new Uint8Array(jpg, 0, Math.min(2, jpg.byteLength));
    if (debut[0] !== 0xff || debut[1] !== 0xd8) return secours;
    await caches.default.put(demande, new Response(jpg, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" } })).catch(() => {});
    return { jpg };
  } catch (e) {
    return secours;
  }
}

export async function collections(cfg, url) {
  const all = await loadCollections();
  const listes = dossierDefs(cfg);
  const chosenFolders = new Set(PROVIDERS.filter((p) => cfg.p.includes(p.id) && !plateformeAbsente(p.id, cfg.g)).map((p) => p.folder));
  const platformFolders = new Set(PROVIDERS.map((p) => p.folder).filter(Boolean));
  const filtered = hasGlobalFilters(cfg) || cfg.g !== "FR";
  return all
    // Une collection décochée reste montrée si une liste y est rangée : la personne l'a choisie pour sa liste.
    .filter((c) => cfg.c.includes(c.id) || listes.some((d) => d.dc === c.id))
    .map((c) => {
      const hidden = new Set(cfg.t[c.id] || []);
      const folders = userOrder(cfg.to[c.id], displayOrder(c, c.folders), (f) => c.folders.indexOf(f))
        .filter((f) => !hidden.has(c.folders.indexOf(f)))
        .filter((f) => c.id !== "plateformes-streaming" || !platformFolders.has(f.id) || chosenFolders.has(f.id))
        // Plateformes : dans l'ordre choisi sur le site (« Tes plateformes »), les autres tuiles après.
        .sort((a, b) => (c.id === "plateformes-streaming" ? rangPlateforme(a, cfg) - rangPlateforme(b, cfg) || 0 : 0))
        .map((f) => (filtered && f.sources ? { ...f, sources: f.sources.map((src) => filterSource(src, cfg)) } : f))
        // Le top d'une plateforme : le classement de la France, pas pour les autres pays.
        .map((f) => (cfg.g !== "FR" && f.sources ? { ...f, sources: f.sources.filter((src) => !TOPS.some((t) => t.id === src.catalogId)) } : f))
        .concat(listes.filter((d) => d.dc === c.id).map((d) => tuileDeListe(d, c, url)))
        .map((f) => (url && f.sources ? { ...f, sources: f.sources.map((src) => notreAddon(src, addonId(url))) } : f));
      // « Comme l'accueil » : Nuvio TV ouvre la tuile avec la disposition de l'accueil, et ses
      // bandes-annonces au survol si elles y sont activées (les onglets n'en ont pas).
      // Vidéo de fond ou GIF retirés au choix de chacun : l'image fixe de la tuile reste.
      const sans = (f) => {
        if (!cfg.sv && !cfg.sg) return f;
        const g = { ...f };
        if (cfg.sv) delete g.heroVideoUrl;
        // Nuvio sur téléphone ignore focusGifEnabled et joue tout GIF dont il a l'adresse : elle part aussi.
        if (cfg.sg) { delete g.focusGifUrl; g.focusGifEnabled = false; }
        return g;
      };
      return { ...c, ...(cfg.ca ? { viewMode: "FOLLOW_LAYOUT" } : {}), folders: folders.map(sans) };
    })
    .filter((c) => c.folders.length);
}

/**
 * L'ordre de l'accueil : { addon, ordre: [{ collection } | { type, id }] }. Les collections épinglées (Plateformes)
 * en tête, comme Nuvio les montre ; les autres à la place choisie (cfg.ac : après n rangées), sinon après les rangées.
 * Le site l'écrit dans le compte Nuvio (worker/compte-nuvio.js) et son aperçu le suit.
 */
export async function ordreAccueil(today, cfg, url) {
  const colls = await collections(cfg, url);
  const places = new Map(cfg.ac.map((p, i) => [p.id, { ...p, i }]));
  const rangees = homeDefs(today, cfg).map((d) => ({ type: d.type, id: d.id }));
  const libres = colls.filter((c) => !c.pinToTop).map((c) => ({ id: c.id, n: places.has(c.id) ? places.get(c.id).n : Infinity, i: places.has(c.id) ? places.get(c.id).i : Infinity }))
    .sort((a, b) => Math.min(a.n, rangees.length) - Math.min(b.n, rangees.length) || a.i - b.i);
  const ordre = colls.filter((c) => c.pinToTop).map((c) => ({ collection: c.id }));
  let k = 0;
  for (let n = 0; n <= rangees.length; n++) {
    while (k < libres.length && Math.min(libres[k].n, rangees.length) === n) ordre.push({ collection: libres[k++].id });
    if (n < rangees.length) ordre.push(rangees[n]);
  }
  return { addon: addonId(url), ordre };
}
