/**
 * L'année d'une saison à venir quand TMDB n'a pas de date (One Piece, saison 3 : « 2027 ») : le tableau des saisons de
 * l'article anglais de Wikipédia (« released3 », « start3 »), trouvé par l'identifiant IMDb chez Wikidata, sinon celui de
 * la liste de ses épisodes. Les phrases de l'article ne sont pas lues : trop faciles à comprendre de travers (« tournage
 * en 2027 », « 2027 ou 2028 »). Mesuré le 6 décembre 2026 : 14 années sur 14 identiques à TMDB, mais une année pour 3
 * séries seulement sur 43 sans date.
 */
const WIKIDATA = "https://query.wikidata.org/sparql?format=json&query=";
const WIKIPEDIA = "https://en.wikipedia.org/w/api.php?action=parse&prop=wikitext&format=json&formatversion=2&redirects=1&page=";
const ENTETES = { "User-Agent": "catalogue-affiches/1.0", Accept: "application/json" };
const DELAI_MS = 2500;
const MEMO_MS = 24 * 3600e3, MAX_MEMO = 500;
let memo = new Map();
export function resetAnnees() { memo = new Map(); }

/** L'année écrite pour la saison `n` dans un tableau des saisons ; null si absente, « TBA » ou hésitante. */
export function anneeDuTableau(wikitext, n) {
  const texte = wikitext.replace(/<ref[^>]*\/>|<ref[^>]*>[\s\S]*?<\/ref>|<!--[\s\S]*?-->/g, "");
  const annees = new Set();
  for (const m of texte.matchAll(new RegExp(`\\|[ \\t]*(?:start|released)${n}[ \\t]*=[ \\t]*([^\\n]*)`, "g"))) {
    const a = /^(?:\{\{\s*start date(?:\s+and\s+age)?\s*\|\s*(?:df=\w+\s*\|\s*)?)?(20\d\d)\b(?!\s*(?:or|\/|–|-))/i.exec(m[1].trim());
    if (a) annees.add(a[1]);
  }
  return annees.size === 1 ? [...annees][0] : null;
}

async function lire(url, fetchImpl) {
  const r = await fetchImpl(url, { headers: ENTETES, signal: AbortSignal.timeout(DELAI_MS) });
  if (!r.ok) throw new Error(`réponse ${r.status}`);
  return r.json();
}

async function chercher(imdb, n, fetchImpl) {
  const q = `SELECT ?art WHERE { ?f wdt:P345 "${imdb}" . ?art schema:about ?f ; schema:isPartOf <https://en.wikipedia.org/> . }`;
  const wd = await lire(WIKIDATA + encodeURIComponent(q), fetchImpl);
  const url = wd?.results?.bindings?.[0]?.art?.value;
  if (!url) return null;
  const titre = decodeURIComponent(url.split("/wiki/")[1] || "").replace(/_/g, " ");
  const article = await lire(WIKIPEDIA + encodeURIComponent(titre), fetchImpl);
  if (typeof article?.parse?.wikitext !== "string") throw new Error("article illisible");
  const annee = anneeDuTableau(article.parse.wikitext, n);
  if (annee) return annee;
  // le tableau est souvent écrit dans la liste des épisodes ; sans cette page, l'API répond une erreur : pas d'année
  const liste = await lire(WIKIPEDIA + encodeURIComponent(`List of ${titre.replace(/ \([^)]*\)$/, "")} episodes`), fetchImpl);
  return typeof liste?.parse?.wikitext === "string" ? anneeDuTableau(liste.parse.wikitext, n) : null;
}

/** « 2027 » ou null ; gardée un jour en mémoire, une panne ne l'est pas. */
export async function anneeSaison(imdb, n, fetchImpl = fetch) {
  if (!/^tt\d+$/.test(imdb || "")) return null;
  const cle = `${imdb}:${n}`;
  const m = memo.get(cle);
  if (m && Date.now() - m.at < MEMO_MS) return m.annee;
  let annee;
  try {
    annee = await chercher(imdb, n, fetchImpl);
  } catch (e) {
    return null;
  }
  memo.set(cle, { at: Date.now(), annee });
  while (memo.size > MAX_MEMO) memo.delete(memo.keys().next().value);
  return annee;
}
