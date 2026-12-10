/**
 * La date annoncée d'une saison à venir que TMDB ne date pas (Chacal, saison 2 : « 2027-03 »), demandée à l'addon
 * (/suite/tv/<id TMDB>.json, la même réponse que la ligne « suite » de sa fiche : actualités lues par Gemini) :
 * AAAA-MM-JJ, AAAA-MM ou AAAA. Gardée 1 jour en mémoire (6 h quand l'addon n'en sait rien) ; une panne ne l'est pas.
 */
import { ADDON_URL } from "./tendances.js";

const DELAI_MS = 4000;
const MEMO_MS = 24 * 3600e3, MEMO_VIDE_MS = 6 * 3600e3, MAX_MEMO = 2000;
let memo = new Map();
export function resetSuites() { memo = new Map(); }

/** « 2027-03 » ou null, pour la saison `saison` de la série `tmdbId`. */
export async function dateSuite(env, tmdbId, saison, fetchImpl = fetch) {
  if (!Number.isInteger(tmdbId) || !env.RELAIS_KEY) return null;
  const m = memo.get(tmdbId);
  if (m && Date.now() - m.at < (m.date ? MEMO_MS : MEMO_VIDE_MS)) return m.saison === saison ? m.date : null;
  let r;
  try {
    const res = await fetchImpl(`${env.ADDON_URL || ADDON_URL}/suite/tv/${tmdbId}.json`, {
      headers: { "X-Relais-Cle": env.RELAIS_KEY }, signal: AbortSignal.timeout(DELAI_MS),
    });
    if (!res.ok) return null;
    r = await res.json();
  } catch (e) {
    return null;
  }
  if (!r || r.error) return null;
  const date = /^20\d\d(-\d\d(-\d\d)?)?$/.test(r.date || "") ? r.date : null;
  memo.set(tmdbId, { at: Date.now(), saison: r.saison ?? null, date });
  while (memo.size > MAX_MEMO) memo.delete(memo.keys().next().value);
  return r.saison === saison ? date : null;
}
