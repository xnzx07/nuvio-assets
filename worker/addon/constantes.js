/** Réglages communs : tailles de page, durées de cache, adresses. */

// Format des réponses gardées dans le cache Cloudflare (pages de rangées, fiches) : à augmenter seulement quand
// ce qu'elles contiennent change (champ ajouté, règle d'affichage…). Avec VERSION dans les clés, chaque mise à jour
// vidait tous les caches d'un coup : pic d'appels TMDB et Gemini. Les réponses de Gemini ont leurs propres clés (ai.js).
export const CACHE_V = 18;
export const PAGE = 20;                    // taille d'une page TMDB = taille d'une page de l'addon
export const AI_MAX = 20;                  // 1re page d'une recherche par IA (sagas entières comprises)
export const OBSCUR_VOTES = 100;           // recherche : en dessous, un titre trouvé mot à mot ne suffit pas, Gemini est consulté
// Cloudflare (offre gratuite) : 50 appels sortants au plus par requête, sinon tout échoue. Une
// recherche en garde 20 pour les fiches (un appel par titre affiché), quelques-uns pour le cache et
// Gemini, et SEARCH_BUDGET pour chercher dans TMDB : au-delà, ses appels renvoient vide.
export const SEARCH_BUDGET = 22;
export const ASSETS = "https://raw.githubusercontent.com/xnzx07/nuvio-assets/main";
export const NOISE_TV = ["10763", "10764", "10766", "10767"]; // actualité, téléréalité, soap, talk-show

export const CACHE_CATALOG_S = 3 * 3600;  // une page de catalogue reste 3 h dans le cache Cloudflare
// Une page qui montre un film sorti aujourd'hui, VF pas encore confirmée : 15 min. Sa VF arrive souvent dans la journée, et
// l'affiche le disait déjà quand l'Agenda de Kalyo disait encore le contraire (Lilo & Scratch, le 1er janvier 2027).
const CACHE_JOUR_J_S = 900;
export const dureeCatalogue = (metas) => ((metas || []).some((m) => /^📅 Dispo le [^\n]* · VF pas encore confirmée/u.test(m.description || "")) ? CACHE_JOUR_J_S : CACHE_CATALOG_S);
export const CACHE_CLIENT_S = 300;        // et 5 min seulement dans le cache de Nuvio (manifest, collections)
// Rangées d'un lien habituel : 1 h dans Nuvio (qui les relit à chaque expiration). Leur adresse change avec les
// réglages, rien à attendre pour voir un changement. Celles d'un lien fixe gardent leur adresse quand les réglages
// changent : 30 min, le temps que le nouveau contenu d'une rangée se voie après « Actualiser les addons » (une rangée
// ajoutée a une nouvelle adresse : tout de suite). À 5 et 15 min, Nuvio redemandait sans cesse les mêmes rangées :
// 74 000 appels le 24 octobre 2026, pour 100 000 permis par jour par l'offre gratuite de Cloudflare.
export const CACHE_CLIENT_LONG_S = 3600;
export const CACHE_CLIENT_FIXE_S = 1800;
export const CACHE_CLIENT_SEARCH_S = 60;   // une recherche : 1 min dans Nuvio (lettres tapées puis effacées), voir la route des rangées
export const CACHE_DEGRADE_S = 300;       // page incomplète (fiches refusées par TMDB) : 5 min seulement
const CACHE_IMDB_S = 30 * 86400;    // correspondance TMDB → IMDb : 30 jours

export const IMG = "https://image.tmdb.org/t/p/";
