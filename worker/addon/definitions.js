/** Les rangées et les listes de Découvrir : définitions, choix de la personne, ordre. */
import DEFS from "../../catalogs.json";
import { PROVIDERS, GENRES } from "../config.js";
import { PAGE } from "./constantes.js";
import { seasonDef } from "./saisons.js";


// ---------- définitions ----------
/** Toutes les rangées possibles : saison, rangées par défaut puis rangées facultatives. */
export function allRows(today, cfg) {
  return [seasonDef(today, cfg), ...DEFS.catalogs.filter((d) => d.home || d.optional || d.defaultHome)];
}

/** Applique les plateformes choisies à une rangée (« Nouveautés sur tes plateformes »). */
function withProviders(def, providers) {
  const uses = (x) => x.discover && x.discover.with_watch_providers;
  if (!(def.mix || [def]).some(uses)) return def;
  if (!providers.length) return null;
  const set = (x) => (uses(x) ? { ...x, discover: { ...x.discover, with_watch_providers: providers.join("|") } } : x);
  return def.mix ? { ...def, mix: def.mix.map(set) } : set(def);
}

/** Une rangée sur mesure → définition TMDB « discover ». */
function customDef(x, i) {
  // Une liste MDBList : ses titres tels quels (voir fetchMdblistPage), films et séries mêlés sous « movie ».
  if (x.md) return { id: `perso-${i}`, name: x.n || "Ma liste MDBList", custom: true, type: x.t === 1 ? "series" : "movie", mdblist: { md: x.md, t: x.t } };
  const kinds = x.t === 2 ? ["movie", "series"] : [x.t === 1 ? "series" : "movie"];
  const sub = (kind) => {
    const col = kind === "series" ? 2 : 1;
    const genres = x.g.map((gi) => GENRES[gi][col]).filter(Boolean);
    if (x.g.length && !genres.length) return null;           // genre qui n'existe pas pour ce type
    const d = {};
    if (genres.length) d.with_genres = [...new Set(genres)].join("|");
    if (x.w.length) {
      d.with_watch_providers = x.w.map((wi) => PROVIDERS[wi].id).join("|");
      d.watch_region = "FR";
      d.with_watch_monetization_types = "flatrate";
    }
    if (x.l) d.with_original_language = x.l;
    if (x.v) d["vote_average.gte"] = x.v;
    const out = { type: kind, discover: d };
    if (x.s === 1) { d.sort_by = "vote_average.desc"; d["vote_count.gte"] = kind === "series" ? 150 : 300; }
    else if (x.s === 2) { d.sort_by = kind === "series" ? "first_air_date.desc" : "primary_release_date.desc"; d["vote_count.gte"] = 20; out.untilToday = true; }
    else if (x.s === 3) { d.sort_by = "popularity.desc"; d["vote_count.gte"] = 100; out.rotateDaily = true; }
    else d.sort_by = "popularity.desc";
    // Téléréalité d'une langue : peu notée sur TMDB (Koh-Lanta, Les Marseillais…), le seuil habituel
    // la viderait. Toutes langues : seuil habituel, sinon des émissions coréennes au titre non traduit.
    if (genres.includes(10764) && x.l) d["vote_count.gte"] = x.s === 1 ? 10 : 1;
    // Téléréalité sans années choisies : émissions encore diffusées ces 5 dernières années, pas les
    // variétés d'antan que TMDB range aussi là (La Chance aux chansons, Midi Première…).
    if (genres.includes(10764) && !x.y[0] && !x.y[1]) out.airedSince = 5 * 365;
    if (x.y[0]) out.fromYear = x.y[0];
    if (x.y[1]) out.toYear = x.y[1];
    return out;
  };
  const subs = kinds.map(sub).filter(Boolean);
  if (!subs.length) return null;
  const base = { id: `perso-${i}`, name: x.n || `Ma rangée ${i + 1}`, custom: true };
  return subs.length > 1 ? { ...base, type: "movie", mix: subs } : { ...base, ...subs[0] };
}

/** Rangées d'accueil de cette config, dans l'ordre choisi, avec les noms choisis. */
export function homeDefs(today, cfg) {
  // Une liste rangée dans une collection n'est pas une rangée d'accueil (voir dossierDefs).
  const all = [...allRows(today, cfg), ...cfg.x.map((x, i) => (x.dc ? null : customDef(x, i)))].filter((d) => d && !d.horsFete);
  return cfg.r
    .map((id) => all.find((d) => d.id === id))
    .filter(Boolean)
    .map((d) => withProviders(d, cfg.p))
    .filter(Boolean)
    .map((d) => (cfg.o[d.id] ? { ...d, name: cfg.o[d.id] } : d));
}

/** Les listes MDBList rangées dans une collection (x[i].dc) : catalogues hors accueil, ouverts par leur tuile. */
export const dossierDefs = (cfg) => cfg.x.map((x, i) => (x.md && x.dc ? { ...customDef(x, i), dc: x.dc, i } : null)).filter(Boolean);

/** Taille d'une page : 20, ou 40 pour une rangée qui mélange films et séries (20 + 20). */
export const pageSizeOf = (def) => (def.mix ? PAGE * def.mix.length : PAGE);

/**
 * Catalogues de Découvrir pour aujourd'hui. « Par année » (yearly) commence toujours à l'année
 * en cours : au 1er janvier, elle s'ajoute d'elle-même sur le modèle de la plus récente de
 * catalogs.json. Films de l'année et de l'an dernier : seulement ceux déjà dispo dans le pays.
 */
let discoverMemo = { year: 0, defs: [] };
export function discoverDefs(today) {
  const year = Number(today.slice(0, 4));
  if (discoverMemo.year === year) return discoverMemo.defs;
  const defs = DEFS.discover.map((d) => {
    if (!d.yearly) return d;
    const key = d.type === "series" ? "first_air_date_year" : "primary_release_year";
    const model = d.options[0].def;
    const added = [];
    for (let y = year; y > model.discover[key]; y--) added.push({ label: String(y), def: { ...model, discover: { ...model.discover, [key]: y } } });
    const options = [...added, ...d.options].filter((o) => o.def.discover[key] <= year).map((o) => {
      const { availableHere, ...def } = o.def;
      return d.type === "movie" && o.def.discover[key] >= year - 1 ? { ...o, def: { ...def, availableHere: true } } : { ...o, def };
    });
    return { ...d, options };
  });
  discoverMemo = { year, defs };
  return defs;
}
