/** Les saisons de l'année et leurs jours (Paris). */
import { langOf } from "../config.js";
import { tmdb } from "./tmdb.js";
import { discoverParams } from "./rangees.js";


// ---------- saisons ----------
const SEASONS = {
  // Halloween : uniquement de l'horreur (pas d'animation ni de films familiaux).
  halloween: { title: "Spécial Halloween", discover: { with_genres: "27", without_genres: "16|10751", "vote_count.gte": 300 } },
  noel: { title: "Spécial Noël", keywords: "207317|5570|260365" },
  "saint-valentin": { title: "Spécial Saint-Valentin", keywords: "160404" },
  paques: { title: "Spécial Pâques", keywords: "9921|9923" },
  ete: { title: "Spécial été", keywords: "14714" },
  "a-laffiche": { title: "À l'affiche" },
};

/** Date du jour à Paris, au format AAAA-MM-JJ. */
// formateurs construits une fois (en construire un coûte ~0,1 ms, et c'est appelé à chaque demande)
export const JOUR_PARIS = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" });
export const HEURE_PARIS = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "numeric", hourCycle: "h23" });
export function parisToday() {
  return JOUR_PARIS.format(new Date(Date.now()));
}

export function addDays(iso, days) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Date de Pâques (algorithme de Meeus/Jones/Butcher). */
function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function pickSeason(today) {
  const year = Number(today.slice(0, 4)), md = today.slice(5);
  const e = easter(year);
  if (today >= addDays(e, -15) && today <= addDays(e, 8)) return "paques";
  if (md >= "10-01" && md <= "11-02") return "halloween";
  if (md >= "11-20" || md <= "01-06") return "noel";
  if (md >= "01-25" && md <= "02-15") return "saint-valentin";
  if (md >= "06-20" && md <= "08-31") return "ete";
  return "a-laffiche";
}

/** Décor du site : la saison du jour, ou celle demandée avec ?saison=… pour la prévisualiser. */
export function decorSaison(url, today) {
  const voulu = url.searchParams.get("saison");
  return voulu && (voulu in SEASONS) ? voulu : pickSeason(today);
}

export function seasonDef(today, cfg) {
  let key = pickSeason(today);
  if (cfg && key !== "a-laffiche" && !cfg.h.includes(key)) key = "a-laffiche";
  // Horreur masquée ou mode famille : Halloween version « citrouilles », sans horreur.
  if (cfg && key === "halloween" && (cfg.f || cfg.e.includes("Horreur"))) {
    return { id: "accueil-saison", type: "movie", name: SEASONS.halloween.title, home: true,
      discover: { sort_by: "popularity.desc", with_keywords: "3335|9694|232795", without_genres: "27", "vote_count.gte": 100 } };
  }
  const s = SEASONS[key];
  const source = key === "a-laffiche"
    ? { endpoint: "/movie/now_playing", params: { region: "FR" } }
    : { discover: { sort_by: "popularity.desc", ...(s.discover || { with_keywords: s.keywords }) } };
  // Hors fête (ou fête décochée) : pas sur l'accueil (horsFete, voir homeDefs). Choix de la personne le 2026-11-04 :
  // « À l'affiche » entre deux fêtes faisait une rangée de plus qu'elle ne voulait pas.
  return { id: "accueil-saison", type: "movie", name: s.title, home: true, ...source, ...(key === "a-laffiche" ? { horsFete: true } : {}) };
}

/**
 * /saison.json : { saison, ids } — la fête du jour et les films de sa rangée (identifiants TMDB des 3 premières pages,
 * réglages par défaut, plus la version sans horreur d'Halloween), pour l'habillage de saison des affiches maison
 * (affiches/lib/saison.js) : Nuvio ne dit pas au service de quelle rangée vient une affiche. Hors fête : aucun film.
 */
export async function filmsDeSaison(env, today, cfg) {
  const saison = pickSeason(today);
  if (saison === "a-laffiche") return { saison: null, ids: [] };
  const defs = [seasonDef(today, cfg), ...(saison === "halloween" ? [seasonDef(today, { ...cfg, e: [...cfg.e, "Horreur"] })] : [])];
  const opts = { cfg, region: cfg.g };
  const pages = await Promise.all(defs.flatMap((def) => [1, 2, 3].map((page) =>
    tmdb(env, "/discover/movie", { ...discoverParams(def, "movie", today, opts), page }, langOf(cfg)))));
  return { saison, ids: [...new Set(pages.flatMap((d) => (d.results || []).map((it) => it.id)))] };
}
