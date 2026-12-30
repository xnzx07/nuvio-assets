/** Une page de catalogue complète, de la demande à la réponse. */
import { langOf, hasGlobalFilters } from "../config.js";
import { sansObscurs } from "../search.js";
import { ROWS as FAC_ROWS, laureats, SAGA_IDS, SAGA_CATALOGS, inReleaseOrder } from "../facultatives.js";
import { TOPS, listeDuTop } from "../top-plateformes.js";
import { PAGE, ASSETS } from "./constantes.js";
import { homeDefs, dossierDefs, pageSizeOf, discoverDefs } from "./definitions.js";
import { tmdb } from "./tmdb.js";
import { sansVfListe } from "./vod.js";
import { toMetas, sansInternes } from "./cartes.js";
import { passeLesFiltres, fetchPage, moitieParSelf, filmsRegardables, seriesRegardables } from "./rangees.js";
import { SEARCH, runSearch } from "./recherche.js";


/**
 * Page demandée par Nuvio, qui envoie skip = titres déjà reçus. Les rangées triées après coup (« Dispo depuis peu »,
 * « Bientôt dispo », rangées mélangées dont une moitié s'épuise) renvoient parfois moins d'une page : arrondi au-dessus,
 * skip = 12 demande la page 2 (avant : la page 1 de nouveau, recalculée pour rien, et la rangée s'arrêtait là). Une
 * page n'a donc jamais plus de titres que sa taille ; et si Nuvio écarte un doublon, skip = 39 donne bien la page 3.
 */
const pageOf = (skip, size) => Math.ceil(Math.max(0, skip) / size) + 1;

export async function catalog(env, ctx, type, id, extra, today, cfg, prefixe = "") {
  // Fiches TMDB de la page (extraInfo) et celles restées sans réponse (limite d'appels de TMDB, panne).
  const bilan = { vus: 0, rates: 0 };
  const lues = await catalogPage(env, ctx, type, id, extra, today, cfg, bilan, prefixe);
  // Les vieux films et séries sans VF (sansVfListe) : hors des rangées, trouvables par la recherche seulement.
  // Sauf de « Sorties en VOSTFR », faite pour eux, et de « Combats » : un direct se regarde dans sa langue.
  // Ni d'une liste MDBList : l'utilisateur a choisi ses titres.
  const perso = /^perso-(\d+)$/.exec(id);
  const sansVfConnus = !extra.search && id !== "accueil-vostfr" && id !== "accueil-combats" && !(perso && cfg.x[perso[1]] && cfg.x[perso[1]].md) ? await sansVfListe() : new Set();
  const metas = sansVfConnus.size ? lues.filter((m) => !sansVfConnus.has(m.imdb_id || m.id)) : lues;
  metas.partial = lues.partial;
  // Plus d'une sur dix sans ses infos (IMDb, dates, logo, bande-annonce) : page incomplète, gardée 5 min seulement.
  if (metas.length && bilan.rates > bilan.vus / 10) metas.degrade = true;
  return metas;
}

export async function catalogPage(env, ctx, type, id, extra, today, cfg, bilan, prefixe) {
  const skip = Number(extra.skip || 0);
  const opts = { cfg, ctx, lang: langOf(cfg), region: cfg.g, filtered: hasGlobalFilters(cfg), bilan };
  const search = SEARCH.find((c) => c.id === id && c.type === type);
  if (search) {
    const query = (extra.search || "").trim();
    if (!query) return [];
    const page = Math.floor(skip / PAGE) + 1;
    // sans les titres obscurs homonymes d'un titre connu (search.js, sansObscurs)
    const results = sansObscurs(await runSearch(env, type, query, page, opts), query, today);
    opts.search = true;
    const metas = results.length ? (await toMetas(env, ctx, results, type, opts, today)).map(sansInternes) : [];
    // Recherche faite sans l'IA (Gemini trop lent ou en panne) : à ne pas garder en cache.
    if (opts.partial) metas.partial = true;
    return metas;
  }
  // « accueil-en-ce-moment » : ancien identifiant de la rangée de saison, encore demandé
  // par les Nuvio qui ont gardé l'ancien manifeste en mémoire.
  const wanted = id === "accueil-en-ce-moment" ? "accueil-saison" : id;
  const home = [...homeDefs(today, cfg), ...dossierDefs(cfg)].find((d) => d.id === wanted && d.type === type);
  if (home) {
    // Une moitié d'une rangée mélangée, demandée par l'addon lui-même (voir moitieParSelf) : sa page N telle quelle.
    if (extra.partie !== undefined) {
      const sub = home.mix && /^[1-9]$/.test(extra.partie) ? home.mix[Number(extra.partie)] : null;
      const p = Number(extra.page);
      return sub && Number.isInteger(p) && p >= 1 && p <= 500 ? fetchPage(env, ctx, sub, sub.type, p, today, opts) : [];
    }
    const page = pageOf(skip, pageSizeOf(home));
    return fetchPage(env, ctx, home, type, page, today, { ...opts, moitie: home.mix ? moitieParSelf(env, prefixe, type, home.id) : null });
  }
  // Une saga dans l'ordre de sortie (collections Sagas, Grands univers) : « saga-<id TMDB> », ou l'ancien « saga »
  // avec la saga dans « genre ».
  if ((id === "saga" || SAGA_CATALOGS.has(id)) && type === "movie") {
    const tmdbId = id === "saga" ? SAGA_IDS.get(extra.genre || "") : SAGA_CATALOGS.get(id);
    if (!tmdbId) return [];
    const d = await tmdb(env, `/collection/${tmdbId}`, {}, opts.lang);
    const parts = inReleaseOrder(d.parts || []).filter((it) => !opts.filtered || passeLesFiltres(it, type, cfg)).slice(skip, skip + PAGE);
    return parts.length ? (await toMetas(env, ctx, parts, type, opts, today)).map(sansInternes) : [];
  }
  // Le top d'une plateforme : l'ordre de la liste du jour, sans trous (ce que la rangée ne montre pas : pas de VF, filtres
  // du lien) et sans rien pour compléter. Une fiche TMDB pas lue : la page n'est pas gardée en cache.
  const top = TOPS.find((t) => t.id === id && t.type === type);
  if (top) {
    if (cfg.g !== "FR" || skip) return [];
    const ids = await listeDuTop(env, id);
    const fiches = await Promise.all(ids.map((n) => tmdb(env, `/${type === "series" ? "tv" : "movie"}/${n}`, {}, opts.lang)));
    const lus = fiches.filter((d) => d && d.id).map((d) => ({ ...d, genre_ids: (d.genres || []).map((g) => g.id) }));
    const sortis = lus.filter((it) => { const date = it.release_date || it.first_air_date; return date && date <= today && (!opts.filtered || passeLesFiltres(it, type, cfg)); });
    const garde = await (type === "series" ? seriesRegardables : filmsRegardables)(env, sortis, today, ids.length);
    const metas = garde.picked.length ? (await toMetas(env, ctx, garde.picked, type, { ...opts, infos: garde.infos, sources: garde.sources }, today)).map(sansInternes) : [];
    if (lus.length < ids.length) metas.partial = true;
    return metas;
  }
  // Rangées des collections facultatives (lauréats, durée, mini-séries) : servies même décochées (sans danger).
  const fac = FAC_ROWS.find((r) => r.id === id && r.type === type);
  if (fac) {
    if (fac.list) {
      // Filtres généraux (mode famille, genres masqués, note…) appliqués à la liste, comme aux Tendances.
      const results = await laureats(ASSETS, fac.list, skip, PAGE, (it) => !opts.filtered || passeLesFiltres(it, type, cfg));
      return results.length ? (await toMetas(env, ctx, results, type, opts, today)).map(sansInternes) : [];
    }
    return fetchPage(env, ctx, fac, type, pageOf(skip, PAGE), today, opts);
  }
  const disc = discoverDefs(today).find((d) => d.id === id && d.type === type);
  if (disc) {
    // Sans filtre (Nuvio ouvre Découvrir sur « Par défaut ») : le 1er filtre (« Tout »…).
    const opt = extra.genre ? disc.options.find((o) => o.label === extra.genre) : disc.options[0];
    if (!opt) return [];
    const page = pageOf(skip, PAGE);
    return fetchPage(env, ctx, opt.def, type, page, today, opts);
  }
  return [];
}
