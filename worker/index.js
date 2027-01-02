/**
 * « Catalogue FR » — addon Nuvio/Stremio en direct (Cloudflare Workers).
 *
 * Répond aux requêtes de Nuvio en interrogeant TMDB à la volée : pas de fichiers
 * précalculés, défilement sans limite (pagination TMDB), contenu toujours à jour.
 *
 *   /                           le hall : on choisit sa salle
 *   /guide                      guide de A à Z (salle 1)
 *   /configure                  page de personnalisation (salle 2)
 *   /lien#u=…                   page « Sur ton téléphone » ouverte par les QR codes du guide
 *   /manifest.json              réglages par défaut
 *   /<config>/manifest.json     réglages personnalisés (config encodée dans l'adresse)
 *   /f<id>/manifest.json        lien fixe : les mêmes réglages, gardés dans la base (voir fixe.js)
 *   /lien-fixe[/<id>]           création et modification d'un lien fixe (POST, page de personnalisation)
 *   /<config>/collections.json  collections Nuvio filtrées selon la config
 *   /<config>/accueil.json      l'ordre de l'accueil (collections et rangées), écrit dans le compte Nuvio par le site
 *   /catalog/<type>/<id>.json
 *   /catalog/<type>/<id>/<genre=…&skip=…>.json
 *   /seance/<code>              le guide demande si « séance <code> » a été tapé dans Nuvio (voir seance.js)
 *   /diagnostic                 photo de l'écran lue par Gemini, rangée parmi les pannes du guide (POST, diagnostic.js)
 *
 * Définitions des rangées et de Découvrir : ../catalogs.json (le même fichier qu'avant).
 * Secret requis : TMDB_API_KEY (clé API TMDB v3). L'IA (voir ai.js) tourne avec la clé Gemini que chacun
 * colle dans la salle 2. Facultatif : GEMINI_API_KEY, clé de l'instance pour /debug et, avec la
 * variable GEMINI_PUBLIC=on, pour tous les liens sans clé.
 *   /meta/<type>/<id>.json      fiche détaillée (résumé, casting, saisons, épisodes) en français
 *   /cinemeta/<type>/<id>.json  rangées de Nuvio tel qu'installé (Cinemeta), pour l'avant / après des aperçus
 *   /jeu                        le film du jour à deviner (image, indices et essais sur /jeu/<date>/…)
 *   /etat, /etat.json           la salle des machines : l'état du site (TMDB, addon, recherche, affiches…)
 *
 * Ce fichier garde la version, le manifest et les adresses (l'appli, en bas). Le reste est dans addon/ :
 *   constantes.js     Réglages communs : tailles de page, durées de cache, adresses.
 *   saisons.js        Les saisons de l'année et leurs jours (Paris).
 *   definitions.js    Les rangées et les listes de Découvrir : définitions, choix de la personne, ordre.
 *   tmdb.js           L'appel à TMDB, avec son cache.
 *   infos.js          Ce que l'addon garde de chaque titre (dates, saisons, plateformes), en mémoire et en cache.
 *   notes-series.js   La note d'une série : prochain épisode, saison finie, pause.
 *   vod.js            Fichiers du dépôt sur les sorties : fenêtres salle → numérique, séries en VF, films sans VF.
 *   sorties.js        Les dates de sortie : chez soi, au cinéma, en VF ou pas.
 *   avis.js           La VF dans les sources : ce que disent les noms de fichiers, et les avis gardés en base.
 *   plafonds.js       Les plafonds du jour : combien de lectures de sources sont encore permises.
 *   tournees.js       Les tournées qui relisent la VF : films à venir, trackers.
 *   notes-films.js    La note d'un film sur sa carte et sa fiche (dispo, VFF, VFQ, cinéma).
 *   depot.js          Lire un fichier de données du dépôt, gardé en mémoire.
 *   cartes.js         Des titres TMDB aux cartes de Nuvio ; âges, épisodes de remplissage, scènes après générique.
 *   rangees.js        Lire une page de rangée : filtres, tendances, films vraiment regardables.
 *   rangees-vf.js     Les rangées « en VF » : candidats, tri, arrivées récentes.
 *   recherche.js      La recherche : mots, secours, idées de l'IA, Wikidata.
 *   catalogue.js      Une page de catalogue complète, de la demande à la réponse.
 *   images-videos.js  Images et bandes-annonces des fiches.
 *   fiche-textes.js   Les phrases de la fiche : saga, saison suivante, durée, sources, « pour qui ».
 *   fiche.js          La fiche d'un titre.
 *   collections.js    Les collections Nuvio et l'ordre de l'accueil.
 *   reponses.js       Réponses HTTP : en-têtes, JSON, pages, sécurité.
 */
import DEFS from "../catalogs.json";
import { routeMdblist } from "./mdblist.js";
import {
  PROVIDERS, COLLECTIONS, REGIONS, GENRES, LANGUAGES, SORTS, SEASON_KEYS, MAX_CUSTOM, decodeConfig, defaults, langOf,
  contentKey, AGES_FAMILLE, genresMasques,
} from "./config.js";
import { configurePage } from "./page.js";
import { guidePage, NUVIO_TV_APK } from "./guide.js";
import { AFFICHES_STATIQUES, APERCU_V, LOGO_V, apercusDe } from "./reglages.js";
import { surveiller, CRON_SURVEILLANCE } from "./surveillance.js";
import { ACTIF, SERVEUR_ADDON } from "./construire/redirections.mjs";
import { lireReglages, ecrireReglages } from "./lien-affiches.js";
import { lienPage } from "./lien.js";
import { compteNuvioPage } from "./compte-nuvio.js";
import { copiePage } from "./copie.js";
import { nouveautesPage } from "./nouveautes.js";
import { hallPage } from "./hall.js";
import { routeCinemeta } from "./cinemeta.js";
import { trackersRegles } from "./trackers.js";
import { routeJeu } from "./jeu.js";
import { routeEtat } from "./etat.js";
import { statique } from "./statique.js";
import { sansObscurs } from "./search.js";
import { notesImdb } from "./ratings.js";
import { facultativeCatalogs, sagaCatalog } from "./facultatives.js";
import { transfertPage } from "./transfert.js";
import {
  isCopy, addonId, hostRoute, hasAlerts, pendingUpdate, updateInfo, updateCard, same, UPDATE_CATALOG, images,
  imagesTexte, COURTE, ADRESSE_CATALOG, adresseCard, annonceAdresse, titreAdresse,
} from "./hote.js";
import { SEANCE_ID, carteSeance, rechercheSeance, routeSeance } from "./seance.js";
import { routeDiagnostic } from "./diagnostic.js";
import { isFixedId, readFixed, fixedRoute, fixedAvailable, noteLecture } from "./fixe.js";
import { sha256 } from "./outils-serveur.js";
import { programmationPublique } from "./soiree.js";
import { galerieRoute } from "./galerie.js";
import { jourTendances, routeTendances, prendrePhotos } from "./tendances.js";
import { topCatalogs, prendreTops, listesPubliees } from "./top-plateformes.js";
import { routeCpu } from "./cpu.js";
import { routeReserve, nettoyerReserve } from "./reserve.js";
import { aiProfiles, aiEnv } from "./ai.js";
import {
  CACHE_V, PAGE, ASSETS, CACHE_CATALOG_S, dureeCatalogue, CACHE_CLIENT_S, CACHE_CLIENT_LONG_S, CACHE_CLIENT_FIXE_S,
  CACHE_CLIENT_SEARCH_S, CACHE_DEGRADE_S,
} from "./addon/constantes.js";
import { parisToday, decorSaison, filmsDeSaison } from "./addon/saisons.js";
import { allRows, homeDefs, dossierDefs, pageSizeOf, discoverDefs } from "./addon/definitions.js";
import { tmdb } from "./addon/tmdb.js";
import { dossierSource } from "./addon/infos.js";
import { CLE_AVIS, SF_MAX, avisDuJour, avisSansVf, avisSansVfFinal, sansVfDemandes, historiqueVff } from "./addon/avis.js";
import { routeStreamFusion, tourneeVfq, tourneeVeille, nouvellesVff, tourneeTrackers } from "./addon/tournees.js";
import { toMetas } from "./addon/cartes.js";
import {
  dossierApercu, MAX_VF, classerTendances, TRI_LOT, trierIci, TRI_LOT_SERIES, trierSeriesIci, corrigerTendances,
} from "./addon/rangees.js";
import { decode, parseExtra, SEARCH, runSearch } from "./addon/recherche.js";
import { catalog, catalogPage } from "./addon/catalogue.js";
import { trailer } from "./addon/images-videos.js";
import { seriesFollow, wikiNews, renewalOf, seasonWhen, renewalNote, profileText } from "./addon/fiche-textes.js";
import { dureeFiche, CACHE_META_CLIENT_S, meta } from "./addon/fiche.js";
import { loadCollections, displayOrder, couvertureDeListe, collections, ordreAccueil } from "./addon/collections.js";
import { triCle, HEADERS, json, RESERVED, sha, html, withSecurity, SAFE_HOST } from "./addon/reponses.js";

// Pour les tests et les autres fichiers : ils passent toujours par index.js.
export { pickSeason, seasonDef } from "./addon/saisons.js";
export { oublierInfos } from "./addon/infos.js";
export { dispoChezSoi, vffApresVo } from "./addon/sorties.js";
export { avecAvisDuJour, joursVffCommuns, arriveesVff, demanderSansVf, oublierAvis } from "./addon/avis.js";
export {
  lireVfPhoto, tourneeVfq, lecturesPermises, choixTournee, tourneeVeille, nouvellesVff, demanderTrackers,
  tourneeTrackers,
} from "./addon/tournees.js";
export { releaseNote } from "./addon/notes-films.js";
export { ageDuTitre, ageFinal, oublierAgesCnc, oublierFillers, oublierScenes } from "./addon/cartes.js";
export { candidatsVf } from "./addon/rangees-vf.js";
export {
  afficheDeFrance, ytExiste, trailersDispo, oublierBandesAnnonces, oublierEdits,
} from "./addon/images-videos.js";
export { episodeEnAvance, seasonWhen, creditsScene } from "./addon/fiche-textes.js";


const VERSION = "5.73.5";

function manifest(today, cfg, url, alerts, annonce = false) {
  const paging = { name: "skip" };
  const discover = discoverDefs(today).filter((d) => cfg.d.includes(d.id)).map((d) => {
    const labels = d.options.map((o) => o.label);
    return {
      type: d.type, id: d.id, name: d.name, showInHome: false, pageSize: PAGE,
      // Filtre obligatoire : l'appli choisit d'office le 1er filtre (pas de liste vide « Tous les genres »).
      extra: [{ name: "genre", isRequired: true, options: labels }, paging],
      extraRequired: ["genre"], extraSupported: ["genre", "skip"], genres: labels,
    };
  });
  const home = homeDefs(today, cfg).map((d) => ({
    type: d.type, id: d.id, name: d.name, showInHome: true,
    pageSize: pageSizeOf(d), extra: [paging], extraSupported: ["skip"],
  }));
  if (annonce) home.slice(0, 2).forEach((r) => { r.name = titreAdresse(r.name); });   // deux : la saison passe
  return {
    id: addonId(url),
    version: VERSION,
    name: cfg.n,
    description: "Rangées d'accueil, Découvrir et saison en cours, en français, en direct depuis TMDB.",
    logo: images(`${ASSETS}/logo/addon.png?v=${LOGO_V}`, url),
    resources: ["catalog", { name: "meta", types: ["movie", "series"], idPrefixes: ["tt", "tmdb:", "catfr-", ...(alerts ? ["maj:"] : []), ...(annonce ? ["adresse:"] : [])] }],
    types: ["movie", "series"],
    idPrefixes: ["tt", "tmdb:"],
    // Recherche : deux catalogues « Films » et « Séries » (titres en français), à la place
    // des « TMDB Search » de Discover Plus dont le nom ne se change pas.
    // Lien de l'hébergeur d'une copie : la rangée « Mise à jour » en tête (vide, donc masquée, sans mise à jour).
    catalogs: [...(annonce ? [ADRESSE_CATALOG] : []), ...(alerts ? [UPDATE_CATALOG] : []), ...discover, ...home, ...sagaCatalog(cfg, PAGE), ...facultativeCatalogs(cfg, PAGE), ...topCatalogs(cfg, PAGE), ...dossierDefs(cfg).map((d) => ({
      type: d.type, id: d.id, name: d.name, showInHome: false, pageSize: PAGE, extra: [paging], extraSupported: ["skip"],
    })), ...SEARCH.map((c) => ({
      type: c.type, id: c.id, name: c.name, showInHome: false,
      extra: [{ name: "search", isRequired: true }, paging], extraRequired: ["search"], extraSupported: ["search", "skip"],
    }))],
    behaviorHints: { configurable: true, configurationRequired: false },
    // Genres masqués (ids TMDB) : Nuvio ignore ce champ, Kalyo l'applique à son Explorer, qui interroge TMDB sans l'addon.
    genresMasques: genresMasques(cfg),
  };
}

export default {
  async fetch(request, env, ctx) {
    if (!SAFE_HOST.test(new URL(request.url).host)) return withSecurity(new Response("Adresse invalide", { status: 400 }));
    try {
      const res = await app.fetch(request, env, ctx);
      // Adresse courte : les pages du site aussi montrent les images par elle (hote.js, images).
      const url = new URL(request.url);
      if (url.hostname !== COURTE || !(res.headers.get("Content-Type") || "").startsWith("text/html")) return withSecurity(res);
      return withSecurity(new Response(imagesTexte(await res.text(), url), res));
    } catch (e) {
      // Erreur imprévue : une réponse propre (pas la page 1101 de Cloudflare), jamais gardée, sans le détail.
      // Dans le journal, le message sans ce qui suit un « ? » (une adresse peut contenir une clé).
      console.warn("erreur :", String((e && e.message) || e).replace(/\?\S*/g, "?…").slice(0, 300));
      return withSecurity(new Response(JSON.stringify({ error: "Erreur inattendue : réessaie dans un instant." }),
        { status: 500, headers: { ...HEADERS, "Cache-Control": "no-store" } }));
    }
  },
  // Tâche planifiée de 4 h UTC (wrangler.toml) : la photo du jour des tendances.
  async scheduled(event, env, ctx) {
    // Copie Docker (docker/planifie.js) : seulement la lecture des listes Top, sans le reste de la tâche de 4 h.
    if (event.cron === CRON_TOPS) { ctx.waitUntil(prendreTops(env, event.scheduledTime).catch((e) => console.warn(`tops : ${e && e.message}`))); return; }
    if (event.cron === CRON_SURVEILLANCE) {
      ctx.waitUntil(surveiller(env).catch((e) => console.warn(`surveillance : ${e && e.message}`)));
      // La tournée des films « VFQ possible » aussi en journée, toutes les 3 heures (TOURNEES_JOUR_UTC) : une VFF sortie
      // l'après-midi (L'Odyssée, le 13 novembre 2026, vers 18 h) n'attend plus la nuit.
      const t = new Date(event.scheduledTime || Date.now());
      if (t.getUTCMinutes() < 5 && TOURNEES_JOUR_UTC.includes(t.getUTCHours())) lancerTourneeVfq(env, ctx);
      // Toutes les heures, à la demie : les films qui sortent demain (tourneeVeille).
      if (t.getUTCMinutes() >= 30 && t.getUTCMinutes() < 35) lancerTourneeVfq(env, ctx, true);
      // Toutes les 5 minutes, doucement (TRACKERS_MAX films, une pause entre deux) : la VFF lue sur les trackers
      // (tourneeTrackers), pour les rangées et pour tout film récent montré sans VF (vff_demandes).
      if (trackersRegles(env)) lancerTournee(env, ctx, "/vfq/tournee?trackers=1");
      return;
    }
    // Une demande à soi-même par photo (liaison SELF : chacune son budget de 50 appels sortants), sinon ici.
    ctx.waitUntil(env.SELF
      ? Promise.all(["movie", "series"].map((k) => env.SELF.fetch(`https://self/tendances/${k}.json`).catch(() => null)))
      : prendrePhotos(env, event.scheduledTime, classerTendances));
    ctx.waitUntil(nettoyerReserve(env, event.scheduledTime));
    ctx.waitUntil(prendreTops(env, event.scheduledTime).catch((e) => console.warn(`tops : ${e && e.message}`)));
    lancerTourneeVfq(env, ctx);
  },
};

const CRON_TOPS = "tops";

/** Heures (UTC) des tournées « VFQ possible » de la journée, en plus de celle de 4 h : de 7 h à 22 h à Paris. */
const TOURNEES_JOUR_UTC = [6, 9, 12, 15, 18, 21];
/** Les films « VFQ possible » : une VFF sortie depuis (tourneeVfq). Par SELF : son propre budget d'appels. */
function lancerTourneeVfq(env, ctx, veille = false) {
  lancerTournee(env, ctx, `/vfq/tournee${veille ? "?veille=1" : ""}`);
}
function lancerTournee(env, ctx, chemin) {
  if (!env.SELF) return;
  ctx.waitUntil(triCle(env).then((cle) => env.SELF.fetch(new Request(`https://self${chemin}`, { method: "POST", headers: { "x-tri": cle } })))
    .catch((e) => console.warn(`tournée VFQ : ${e && e.message}`)));
}

// Le site et l'addon (sans les en-têtes de sécurité, ajoutés ci-dessus).
const app = {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") return new Response(null, { headers: HEADERS });
    const url = new URL(request.url);
    // Chemin brut (encodé) : on découpe « genre=…&skip=… » AVANT de décoder,
    // sinon un filtre comme « Action & Aventure » serait coupé en deux.
    let path = url.pathname.replace(/\/+$/, "");
    // Galerie des styles d'affiches de la régie (salle 2) : jamais derrière une config (voir galerie.js).
    if (path.startsWith("/galerie/")) return galerieRoute(request, env, url, path);
    // Notes IMDb de plusieurs titres (Explorer de Kalyo) : le fichier embarqué, aucun appel réseau ; avec ou sans config.
    if (path === "/notes.json" || path.endsWith("/notes.json")) return json(notesImdb(url.searchParams.get("ids")), 21600);
    // Compteur de calcul du service d'affiches (offre Hobby de Vercel : 4 h de CPU par mois, voir cpu.js).
    if (path === "/cpu") return routeCpu(request, env, url);
    // Réserve des affiches déjà dessinées, lue par le service d'affiches avant de dessiner (voir reserve.js).
    const rv = /^\/reserve\/([^/]+)$/.exec(path);
    if (rv) return routeReserve(request, env, rv[1], Date.now(), ctx);
    const today = parisToday();
    const rows = allRows(today, null);
    // Nuvio « de base » de l'avant / après des aperçus : les rangées de Cinemeta, relayées (voir cinemeta.js).
    if (path.startsWith("/cinemeta/")) return routeCinemeta(path, HEADERS, ctx);
    // Le film du jour à deviner : la page, son image, ses indices et ses essais (voir jeu.js).
    if (path === "/jeu" || path.startsWith("/jeu/")) return routeJeu(request, env, ctx, url, path, today, HEADERS, decorSaison(url, today));
    // La salle des machines : l'état du site, testé par le worker lui-même (voir etat.js). L'addon est appelé par la
    // liaison SELF quand elle existe (son propre budget d'appels), sinon ici même.
    if (path === "/etat" || path === "/etat.json") {
      const appel = async (p) => {
        if (env.SELF) {
          try { const r = await env.SELF.fetch(new Request(url.origin + p)); if (r.status < 500) return r; } catch (e) { /* ici même */ }
        }
        return app.fetch(new Request(url.origin + p), env, ctx);
      };
      // Rangées et recherche : par le serveur Oracle, qui les sert (worker/construire/redirections.mjs). Calculées ici, sans
      // leur cache, elles dépassent les 50 appels sortants, et le reste du bilan échoue avec elles (rouge à tort, le 2 novembre 2026).
      const appelCatalogue = ACTIF && !isCopy(url) ? (p) => fetch(SERVEUR_ADDON + p) : appel;
      return routeEtat(request, env, ctx, url, path, { version: VERSION, assets: ASSETS, affiches: AFFICHES_STATIQUES + "/maison", appel, appelCatalogue, today, saison: decorSaison(url, today) }, HEADERS);
    }

    // Premier segment = config personnalisée, s'il n'est pas un mot réservé.
    let cfgSeg = "", fixedId = "";
    const first = path.split("/")[1] || "";
    if (first && !RESERVED.has(first)) { cfgSeg = first; path = path.slice(first.length + 1); }
    // Lien fixe : ses réglages sont dans la base ; la suite ne voit pas la différence.
    if (isFixedId(cfgSeg)) {
      fixedId = cfgSeg;
      try {
        cfgSeg = await readFixed(env, fixedId);
      } catch (e) {
        // Base injoignable (et pas de copie de secours ici) : « réessaie », jamais « introuvable », et rien de gardé.
        console.warn("lien fixe :", String((e && e.message) || e).slice(0, 300));
        const error = "Base des liens fixes injoignable pour le moment : réessaie dans quelques minutes, ton lien n'a rien perdu.";
        const page = path === "" || path === "/configure";
        return new Response(page ? error : JSON.stringify({ error }), { status: 503, headers: {
          ...(page ? { "Content-Type": "text/plain; charset=utf-8" } : HEADERS), "Cache-Control": "no-store", "Retry-After": "60" } });
      }
      if (cfgSeg === null) {
        if (path === "" || path === "/configure") return Response.redirect(url.origin + "/configure", 302);
        return json({ error: "Lien fixe introuvable : refais ton lien sur la page de personnalisation." }, 60);
      }
    }
    const cfg = decodeConfig(cfgSeg, rows, DEFS.discover);
    if (!cfg) return json({ error: "Configuration illisible : refais ton lien sur la page de personnalisation." }, 60);
    // Espace hébergeur des copies (/hote/…) : n'existe pas sur l'instance principale.
    if (path === "/hote" || path.startsWith("/hote/")) {
      if (isCopy(url)) return hostRoute(request, env, url, path, VERSION);
      return new Response(JSON.stringify({ error: "introuvable" }), { status: 404, headers: { ...HEADERS, "Cache-Control": "no-store" } });
    }

    if (path === "/mdblist") return routeMdblist(request);
    if (path === "/lien-fixe" || path.startsWith("/lien-fixe/")) {
      return fixedRoute(request, env, path, (seg) => !!decodeConfig(seg, rows, DEFS.discover),
        (seg) => { const c = decodeConfig(seg, rows, DEFS.discover); return c && { k: c.k, mk: c.mk, al: c.al, pf: c.pf, n: c.n }; });
    }

    // La racine ouvre la salle 1 (le guide) ; la programmation (salle 2) est sur /configure,
    // et aussi sur /<config>/ pour les anciens liens personnalisés.
    if (path === "/configure" || (path === "" && (cfgSeg || fixedId))) {
      const files = await loadCollections().catch(() => []);
      // Même ordre de référence que config.js (positions dans les liens), avec la position
      // réelle dans le fichier pour l'affichage.
      const cols = COLLECTIONS.map((c) => ({
        ...c, pos: files.findIndex((f) => f.id === c.id),
        folders: displayOrder(c, ((files.find((f) => f.id === c.id) || {}).folders || []).map((f, i) => ({ id: f.id, title: f.title, cover: f.coverImageUrl || "", i }))),
      }));
      const page = html(configurePage({
        // Lien fixe : ni la clé Gemini, ni le jeton d'alerte, ni les profils (leurs clés de modification) dans la page, que voit quiconque a le lien. La page
        // qui a la clé de modification les redemande (POST /lien-fixe/<id>/lire, voir fixe.js).
        origin: url.origin, cfg: fixedId ? { ...cfg, k: "", mk: "", al: "", pf: [] } : cfg, rows, discover: DEFS.discover, providers: PROVIDERS, collections: cols,
        defaults: defaults(rows, DEFS.discover), regions: REGIONS, genres: GENRES, languages: LANGUAGES,
        sorts: SORTS, seasons: SEASON_KEYS, ages: AGES_FAMILLE.map(([age, nom]) => [age, nom]),
        maxCustom: MAX_CUSTOM, season: decorSaison(url, today), copy: isCopy(url),
        fixed: fixedId, fixedOk: fixedAvailable(env), apercus: apercusDe(env, url.origin),
      }));
      // Lien fixe : ses réglages changent sans que l'adresse change, la page n'est jamais resservie d'un cache.
      if (fixedId) page.headers.set("Cache-Control", "no-store");
      return page;
    }
    if (path === "") return html(hallPage({ origin: url.origin, season: decorSaison(url, today), copy: isCopy(url), apercus: apercusDe(env, url.origin) }));   // le hall : choisir sa salle
    if (path === "/guide") return html(guidePage({ origin: url.origin, season: decorSaison(url, today), apercus: apercusDe(env, url.origin) }));
    if (path === "/lien") return html(lienPage({ origin: url.origin }));   // ouvert par les QR codes du guide
    if (path === "/transfert") return html(transfertPage());   // réglages du navigateur : ancienne adresse → nouvelle
    if (path === "/compte-nuvio") return html(compteNuvioPage({ origin: url.origin }));   // collections envoyées au compte Nuvio (essai)
    if (path === "/copie") return html(copiePage({ origin: url.origin }));   // « Monte ta propre salle » : héberger sa copie
    if (path === "/nouveautes") return html(nouveautesPage({ origin: url.origin, version: VERSION }));   // ce qui a changé, pour qui n'a pas Discord
    if (path === "/tv") return Response.redirect(NUVIO_TV_APK, 302);   // adresse courte pour Downloader : télécharge l'APK
    // Styles et scripts communs aux pages du site, gardés en cache par le navigateur (voir statique.js).
    if (path.startsWith("/statique/")) return statique(path.slice(10), url.searchParams.get("v")) || new Response("introuvable", { status: 404 });
    if (path === "/manifest.json") {
      const res = json(manifest(today, cfg, url, await hasAlerts(env, url, cfg), annonceAdresse(request, url)), CACHE_CLIENT_S);
      // Lien fixe : même adresse, nouveaux réglages. « Actualiser les addons » dans Nuvio doit relire le manifest
      // à chaque fois, jamais le ressortir d'un cache. Un lien habituel change d'adresse avec ses réglages : 5 min.
      if (fixedId) res.headers.set("Cache-Control", "no-cache, max-age=0, must-revalidate");
      // « Ta TV l'a reçu » (billet du lien fixe) : l'heure de cette lecture, notée sans retarder la réponse.
      if (fixedId) ctx.waitUntil(noteLecture(env, fixedId, request));
      return res;
    }
    if (path === "/collections.json") return json(images(await collections(cfg, url), url), CACHE_CLIENT_S);
    if (path === "/accueil.json") return json(await ordreAccueil(today, cfg, url), CACHE_CLIENT_S);
    // Soirée à deux (salle 2) : les rangées d'un lien, sans clé Gemini ni jeton d'alerte (voir soiree.js).
    if (path === "/programmation.json") return json(programmationPublique(cfg), fixedId ? 60 : 86400);
    // La photo du jour des tendances, lue par le service d'affiches (worker/tendances.js).
    const tend = !cfgSeg && /^\/tendances\/([a-z]+)\.json$/.exec(path);
    if (tend) return routeTendances(env, tend[1], HEADERS, classerTendances, corrigerTendances);
    // L'avis de StreamFusion pour un titre récent, demandé par le service d'affiches (voir routeStreamFusion).
    const sfDemande = !cfgSeg && /^\/sf\/(movie\/tt\d{1,10}|series\/tt\d{1,10}:\d{1,3}:1)\.json$/.exec(path);
    if (sfDemande) return routeStreamFusion(request, env, sfDemande[1]);
    // Guide : le mot de passe de la séance (seance.js) et le diagnostic par photo (diagnostic.js).
    const sc = /^\/seance\/([^/]+)$/.exec(path);
    if (sc) return routeSeance(request, env, sc[1]);
    if (path === "/diagnostic") return routeDiagnostic(request, env);
    if (path === "/logo.png") {   // le logo servi par le site, sans l'adresse du dépôt dans les pages
      const r = await fetch(`${ASSETS}/logo/addon.png`, { cf: { cacheTtl: 86400, cacheEverything: true } });
      return new Response(r.body, { status: r.status, headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } });
    }
    if (!env.TMDB_API_KEY) return json({ error: "Secret TMDB_API_KEY manquant" }, 0);
    // Les films de la rangée de saison, lus par le service d'affiches (habillage de la saison).
    // Gardés 3 h, comme les pages TMDB ; une liste vide en pleine fête (TMDB injoignable) : 5 min.
    if (!cfgSeg && path === "/saison.json") {
      const s = await filmsDeSaison(env, today, cfg);
      return json(s, s.saison && !s.ids.length ? CACHE_DEGRADE_S : CACHE_CATALOG_S);
    }
    // Diagnostics (/debug) : ils dépensent la clé Gemini de l'instance, donc réservés à l'hébergeur,
    // depuis son propre lien (celui qui contient cette clé) : /<config>/debug/…
    if (path.startsWith("/debug/") && !(env.GEMINI_API_KEY && cfg.k && same(cfg.k, env.GEMINI_API_KEY))) {
      return new Response(JSON.stringify({ error: "Réservé à l'hébergeur : ouvre /debug depuis ton lien d'addon (celui qui contient la clé Gemini de l'instance)." }),
        { status: 403, headers: { ...HEADERS, "Cache-Control": "no-store" } });
    }
    // Détail d'une recherche (formes essayées, correction, classement) : /debug/search/<movie|series>/<requête>
    // ?model=gemini-… pour essayer un autre modèle, ?thinking=low… pour un autre niveau de réflexion,
    // ?fresh=1 pour reposer la question à Gemini.
    const dbg = path.match(/^\/debug\/search\/(movie|series)\/(.+)$/);
    if (dbg) {
      const trace = {};
      const q = decode(dbg[2]);
      if (q === null) return json({ error: "requête mal encodée" }, 0);
      const out = await runSearch(env, dbg[1], q, 1, {
        ctx, lang: langOf(cfg), region: cfg.g, aiModel: url.searchParams.get("model") || undefined, aiFresh: url.searchParams.has("fresh"),
        aiThinking: url.searchParams.get("thinking") || undefined,
      }, trace);
      trace.final = sansObscurs(out, q, parisToday()).map((it) => `${it.title || it.name} (${(it.release_date || it.first_air_date || "").slice(0, 4)})`);
      return json(trace, 0);
    }
    // Saison suivante d'une série d'après les actualités (réponse de Gemini, erreurs) : /debug/renewal/<id TMDB>
    const dr = path.match(/^\/debug\/renewal\/(\d+)$/);
    if (dr && env.GEMINI_API_KEY) {
      const d = await tmdb(env, `/tv/${dr[1]}`, {}, langOf(cfg));
      const follow = d && d.id ? seriesFollow(d, today) : null;
      if (!follow || !follow.unsure) return json({ tmdb: follow && follow.text }, 0);
      d.external_ids = await tmdb(env, `/tv/${dr[1]}/external_ids`);
      const r = await renewalOf(env, ctx, d, follow.season, today);
      return json({ wikipedia: await wikiNews(d.external_ids.wikidata_id), ...r, note: r.status ? renewalNote(r, follow.season, follow, today) : follow.text }, 0);
    }
    // Affiche maison des aperçus du site (et du Plan B Stremio), gardée un jour dans le cache. Le serveur des affiches
    // (RELAIS_URL ; AFFICHES_URL, un service lancé à côté pour essayer en local) la dessine avec tous les réglages de la
    // salle 2 ; sans lui, c'est l'affiche toute faite du style de ces réglages (fichiers statiques), « maison » pour un
    // réglage perso, comme le lien qu'on copie (Vercel ne dessine plus).
    // /affiche/<type>/<poster|landscape>/<id>?imdb=tt…&s=1.…
    const af = path.match(/^\/affiche\/(movie|series)\/(poster|landscape)\/(tt\d{1,10}|tmdb%3A\d{1,10}|tmdb:\d{1,10})$/);
    if (af) {
      const id = decodeURIComponent(af[3]), imdb = url.searchParams.get("imdb") || "";
      // Réglages de la régie remis dans leur forme canonique (même lien, même cache chez Vercel).
      const s = ecrireReglages(lireReglages(url.searchParams));
      const q = new URLSearchParams();
      if (/^tt\d{1,10}$/.test(imdb)) q.set("imdb", imdb);
      if (s) q.set("s", "1." + s);
      const serveur = env.RELAIS_URL || env.AFFICHES_URL;
      // Fichiers statiques : rangés sous l'identifiant que Nuvio donne (tt… pour la plupart des titres), la régie en
      // demande souvent un tmdb:… avec son tt… à côté ; les deux sont essayés, le tt… d'abord.
      const sources = serveur ? [`${serveur}/${af[1]}/${af[2]}/${id}.jpg${q.size ? "?" + q : ""}`]
        : [...new Set([q.get("imdb"), id].filter(Boolean))].map((x) => `${AFFICHES_STATIQUES}/${dossierApercu(af[2], s)}/${af[1]}/${af[2]}/${encodeURIComponent(x)}.jpg`);
      const key = new Request(`https://cache.local/affiche-v${APERCU_V}/${af[1]}/${af[2]}/${id}?${q}&t=${jourTendances()}`);
      const hitA = await caches.default.match(key);
      if (hitA) return hitA;
      // X-Apercu : le service attend la qualité plus longtemps (une affiche de régie sans son badge 4K faisait croire
      // que cocher une case en retirait une autre).
      let r = null;
      for (const src of sources) {
        r = await fetch(src, { headers: { "X-Apercu": "1" } }).catch(() => null);
        if (r && r.ok) break;
      }
      // Pas encore dessinée en fichier statique (elle l'est au prochain passage) : pas gardée, la régie la redemandera.
      if (!r || !r.ok || !/^image\//.test(r.headers.get("Content-Type") || "")) return new Response(null, { status: 404, headers: { ...HEADERS, "Cache-Control": serveur ? "public, max-age=3600" : "no-store" } });
      // Gardée aussi longtemps que le service le demande, un jour au plus : une affiche partie sans son badge
      // (qualité en retard) n'est gardée qu'une heure, puis redemandée.
      const cc = r.headers.get("Cache-Control") || "", ma = /max-age=(\d+)/.exec(cc);
      // Partie « en retard » (X-Affiche-Etat, une donnée manquait) : jamais gardée, ni ici ni par le navigateur ; la
      // régie la redemande quelques secondes plus tard.
      const etat = r.headers.get("X-Affiche-Etat") === "retard" ? "retard" : "complete";
      const garde = etat === "retard" || /no-store|no-cache/.test(cc) ? 0 : Math.min(86400, ma ? Number(ma[1]) : 3600);
      const out = new Response(r.body, { headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "X-Affiche-Etat", "X-Affiche-Etat": etat,
        "Content-Type": r.headers.get("Content-Type"), "Cache-Control": garde ? `public, max-age=${garde}` : "no-store" } });
      if (garde) ctx.waitUntil(caches.default.put(key, out.clone()));
      return out;
    }
    // Un lot de films des tendances à trier pour la photo du jour (appel de l'addon à lui-même, voir trierLot). Clé
    // tirée de la clé TMDB de l'instance : un appel venu d'ailleurs ne peut pas dépenser StreamFusion.
    // L'avis VF du jour d'un lot de titres (appel de l'addon à lui-même, voir avisEnLots).
    if (path === "/avis/lot" && request.method === "POST") {
      if (!same(request.headers.get("x-tri") || "", await triCle(env))) return json({ error: "interdit" }, 0);
      const body = await request.json().catch(() => ({}));
      const cles = (Array.isArray(body.cles) ? body.cles : []).filter((c) => typeof c === "string" && CLE_AVIS.test(c)).slice(0, SF_MAX);
      return json({ avis: Object.fromEntries((await avisDuJour(env, cles, "rangees")).avis) }, 0);
    }
    // Un lot de fiches d'une rangée « Dispo depuis peu » ou « Bientôt dispo » (appel de l'addon à lui-même, voir fichesEnLots).
    if (path === "/rangee/lot" && request.method === "POST") {
      if (!same(request.headers.get("x-tri") || "", await triCle(env))) return json({ error: "interdit" }, 0);
      const body = await request.json().catch(() => ({}));
      const items = (Array.isArray(body.items) ? body.items : []).filter((it) => it && Number.isInteger(it.id) && it.id > 0).slice(0, MAX_VF);
      const bilan = { vus: 0, rates: 0 };
      const metas = await toMetas(env, ctx, items, "movie", { region: body.region, bilan, lireSources: true }, /^\d{4}-\d{2}-\d{2}$/.test(body.today || "") ? body.today : parisToday());
      return json({ metas, ...bilan }, 0);
    }
    // L'avis pour la liste des films sans VF (scripts/build_sans_vf.py). Clé tirée de la clé TMDB de l'instance, comme les
    // appels internes : la machine GitHub l'a déjà, et un appel venu d'ailleurs ne peut pas dépenser le compte AllDebrid.
    if (path === "/sans-vf/demandes" && request.method === "POST") {
      const entete = { ...HEADERS, "Cache-Control": "no-store" };
      if (!same(request.headers.get("x-tri") || "", await triCle(env))) return new Response(JSON.stringify({ error: "refusé" }), { status: 403, headers: entete });
      return new Response(JSON.stringify({ films: await sansVfDemandes(env) }), { headers: entete });
    }
    if (path === "/vff/historique" && request.method === "POST") {
      const entete = { ...HEADERS, "Cache-Control": "no-store" };
      if (!same(request.headers.get("x-tri") || "", await triCle(env))) return new Response(JSON.stringify({ error: "refusé" }), { status: 403, headers: entete });
      return new Response(JSON.stringify({ films: await historiqueVff(env) }), { headers: entete });
    }
    if (path === "/sans-vf/avis" && request.method === "POST") {
      const entete = { ...HEADERS, "Cache-Control": "no-store" };
      if (!same(request.headers.get("x-tri") || "", await triCle(env))) {
        return new Response(JSON.stringify({ error: "refusé" }), { status: 403, headers: entete });
      }
      const body = await request.json().catch(() => ({}));
      if (!/^tt\d{1,10}$/.test(body.imdb || "")) return new Response(JSON.stringify({ etat: "doute" }), { headers: entete });
      if (body.final) return new Response(JSON.stringify(await avisSansVfFinal(env, body.imdb, body.final === "toutes")), { headers: entete });
      // type « series » renvoyé tel quel : le script sait que cette version de l'addon juge bien les séries.
      const serie = body.type === "series";
      const t = body.torrentio;
      const lu = !serie && t && typeof t.vf === "boolean" && Number.isInteger(t.sources) ? { vf: t.vf, sources: t.sources } : null;
      return new Response(JSON.stringify({ ...(await avisSansVf(env, body.imdb, serie, lu)), type: serie ? "series" : "movie" }), { headers: entete });
    }
    // La tournée de nuit des films « VFQ possible » (tourneeVfq), lancée par la tâche de 4 h : appel de l'addon à
    // lui-même (son propre budget d'appels sortants). La rangée vient du serveur qui la sert (Oracle quand il est actif).
    if (path === "/vfq/tournee" && request.method === "POST") {
      if (!same(request.headers.get("x-tri") || "", await triCle(env))) return json({ error: "interdit" }, 0);
      const lire = async (p) => {
        const res = ACTIF ? await fetch(SERVEUR_ADDON + p) : await app.fetch(new Request(url.origin + p), env, ctx);
        return res.ok ? res.json() : null;
      };
      if (url.searchParams.get("trackers")) {
        const r = await tourneeTrackers(env, lire);
        console.log(`trackers : ${r.relus} lus sur ${r.vus}, ${r.vff.length} VFF${r.erreur ? `, ${r.erreur}` : ""}`);
        return json(r, 0);
      }
      return json(await (url.searchParams.get("veille") ? tourneeVeille : tourneeVfq)(env, lire), 0);
    }
    // Les listes Top du jour, lues une fois par jour par les copies sans clé TOP_10_KEY (prendreTops) : les mêmes que
    // celles des rangées, rien de personnel.
    if (path === "/tops.json") return json({ tops: await listesPubliees(env) }, 3600);
    // Les films passés en VFF à une tournée, pour le serveur des affiches (avec la clé du relais).
    if (path === "/vff/nouvelles.json") {
      if (!env.RELAIS_KEY || !same(await sha256(request.headers.get("X-Relais-Cle") || ""), await sha256(env.RELAIS_KEY))) return json({ error: "refusé" }, 0);
      return json({ nouvelles: await nouvellesVff(env) }, 0);
    }
    // La saison suivante d'une série et sa date annoncée (actualités lues par Gemini, la même réponse que la fiche),
    // pour le serveur des affiches (avec la clé du relais) : /suite/tv/<id TMDB>.json → { saison, date } (date vide si
    // aucune). { saison: null } : rien à venir (série terminée, saison en cours ou déjà datée chez TMDB).
    const su = path.match(/^\/suite\/tv\/(\d{1,9})\.json$/);
    if (su) {
      if (!env.RELAIS_KEY || !same(await sha256(request.headers.get("X-Relais-Cle") || ""), await sha256(env.RELAIS_KEY))) return json({ error: "refusé" }, 0);
      const jour = parisToday();
      const d = await tmdb(env, `/tv/${su[1]}`, { append_to_response: "external_ids" });
      const follow = d && d.id ? seriesFollow(d, jour) : null;
      if (!follow || !follow.unsure) return json({ saison: null }, 3600);
      const r = env.GEMINI_API_KEY ? await renewalOf(env, ctx, d, follow.season, jour) : null;
      // Pas de réponse cette fois (Gemini occupé) : vite redemandé.
      if (!r || !r.status) return json({ saison: follow.season, date: "" }, 60);
      const stopped = r.status === "ANNULEE" || r.status === "TERMINEE";
      return json({ saison: follow.season, date: !stopped && seasonWhen(r.date, jour) ? r.date : "" }, 3600);
    }
    if (path === "/tendances/tri-series" && request.method === "POST") {
      if (!same(request.headers.get("x-tri") || "", await triCle(env))) return json({ error: "interdit" }, 0);
      const body = await request.json().catch(() => ({}));
      const items = (Array.isArray(body.items) ? body.items : []).slice(0, TRI_LOT_SERIES)
        .filter((it) => it && Number.isInteger(it.id) && it.id > 0)
        .map((it) => ({ id: it.id, original_language: /^[a-z]{2,3}$/.test(it.original_language || "") ? it.original_language : "" }));
      return json(await trierSeriesIci(env, items, parisToday()), 0);
    }
    if (path === "/tendances/tri" && request.method === "POST") {
      if (!same(request.headers.get("x-tri") || "", await triCle(env))) return json({ error: "interdit" }, 0);
      const body = await request.json().catch(() => ({}));
      const items = (Array.isArray(body.items) ? body.items : []).slice(0, TRI_LOT)
        .filter((it) => it && Number.isInteger(it.id) && it.id > 0 && /^\d{4}-\d{2}-\d{2}$/.test(it.release_date || ""))
        .map((it) => ({ id: it.id, release_date: it.release_date, original_language: /^[a-z]{2,3}$/.test(it.original_language || "") ? it.original_language : "" }));
      return json(await trierIci(env, items, parisToday()), 0);
    }
    // Préparation des « pour qui » d'une page (appel de l'addon à lui-même, voir prefetchProfiles).
    // La clé Gemini (celle du lien de l'utilisateur) arrive avec l'appel, son empreinte en en-tête :
    // un appel venu d'ailleurs ne peut dépenser que le quota d'une clé qu'il possède déjà.
    if (path === "/prefetch/profiles" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const key = typeof body.key === "string" ? body.key : "";
      if (!key || !same(request.headers.get("x-prefetch") || "", await sha(key))) return json({ error: "interdit" }, 0);
      // Le texte de chaque titre vient de TMDB, jamais de la requête (lu seulement s'il manque au cache).
      const items = (Array.isArray(body.items) ? body.items : [])
        .filter((it) => it && Number.isInteger(it.id) && it.id > 0 && it.key === `${String(it.key).startsWith("tv-") ? "tv" : "movie"}-${it.id}`)
        .slice(0, 20)
        .map((it) => {
          const series = it.key.startsWith("tv-");
          return { key: it.key, id: it.id, text: async () => { const d = await tmdb(env, `/${series ? "tv" : "movie"}/${it.id}`); return d && d.id === it.id ? profileText(series, d) : ""; } };
        });
      return json(await aiProfiles({ ...env, GEMINI_API_KEY: key }, items), 0);
    }
    // IA : clé du lien de l'utilisateur (les /debug au-dessus gardent celle de l'instance).
    env = aiEnv(env, cfg);
    // L'image de la tuile d'une liste MDBList rangée dans une collection (voir tuileDeListe) : gardée un jour.
    const cv = /^\/couverture\/(\d{1,2})\.jpg$/.exec(path);
    if (cv) {
      const img = await couvertureDeListe(env, cfg, Number(cv[1]), url.searchParams.get("f") === "portrait");
      if (!img) return new Response("introuvable", { status: 404, headers: { "Cache-Control": "public, max-age=600" } });
      if (img.jpg) return new Response(img.jpg, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" } });
      // Le secours (fond seul) : gardé une heure, pour que la vraie tuile arrive vite quand le serveur revient.
      return new Response(null, { status: 302, headers: { Location: img.url, "Cache-Control": "public, max-age=3600" } });
    }
    // Une tuile de collection ouverte dans l'aperçu du site : /dossier/<collection>/<tuile>/<n° de source>.json?page=1
    // (mêmes filtres que le collections.json de ce lien : pays, genres exclus, note…).
    const dm = path.match(/^\/dossier\/([\w-]{1,60})\/([\w-]{1,60})\/(\d{1,2})\.json$/);
    if (dm) {
      const page = Math.min(Math.max(parseInt(url.searchParams.get("page"), 10) || 1, 1), 20);
      const col = (await collections(cfg)).find((c) => c.id === dm[1]);
      const folder = col && col.folders.find((f) => f.id === dm[2]);
      const src = folder && (folder.sources || [])[Number(dm[3])];
      if (src && src.provider === "addon") {
        // Rangée de l'addon (collections facultatives : lauréats, durée, mini-séries) : la même que Nuvio lira.
        const metas = await catalogPage(env, ctx, src.type, src.catalogId, { skip: (page - 1) * PAGE, ...(src.genre ? { genre: src.genre } : {}) }, today, cfg, null, "");
        return json({ metas, hasMore: metas.length === PAGE }, 6 * 3600);
      }
      if (!src || src.provider !== "tmdb") return json({ metas: [], hasMore: false, error: "introuvable" }, 600);
      return json(await dossierSource(env, src, langOf(cfg), page), 6 * 3600);
    }
    const tm = path.match(/^\/trailer\/(movie|series)\/([^/]+)\.json$/);
    if (tm) return json(decode(tm[2]) === null ? { key: null } : await trailer(env, tm[1], decode(tm[2])), 7 * 86400);

    const mm = path.match(/^\/meta\/(movie|series)\/([^/]+)\.json$/);
    // Fiche « Version X disponible » de la rangée « Mise à jour » (lien de l'hébergeur d'une copie).
    if (mm && /^maj(:|%3A)/i.test(mm[2])) {
      const info = (await hasAlerts(env, url, cfg)) ? await updateInfo(VERSION) : null;
      return new Response(JSON.stringify({ meta: info ? updateCard(info, env, url.origin) : null }), { headers: { ...HEADERS, "Cache-Control": "no-store" } });
    }
    if (mm && /^adresse(:|%3A)/i.test(mm[2])) return json({ meta: adresseCard() }, 3600);   // fiche « Nouvelle adresse »
    if (mm && mm[2] === SEANCE_ID) return json({ meta: carteSeance(url.origin, mm[1]) }, 3600);   // carte du mot de passe de la séance
    if (mm && decode(mm[2]) === null) return json({ meta: null }, 600);
    if (mm) {
      const fullKey = `https://cache.local/c${CACHE_V}/${today}/meta/${mm[1]}/${mm[2]}?l=${langOf(cfg)}&g=${cfg.g}&ai=${env.GEMINI_API_KEY ? 1 : 0}`;
      // ?leger=1 : l'aperçu du site au survol. La fiche complète si elle est déjà prête, sinon une fiche sans IA.
      const leger = url.searchParams.get("leger") === "1";
      const metaKey = new Request(leger ? `${fullKey}&leger=1` : fullKey);
      const hitMeta = (leger && await caches.default.match(new Request(fullKey))) || await caches.default.match(metaKey);
      if (hitMeta) return new Response(hitMeta.body, { headers: { ...HEADERS, "Cache-Control": `public, max-age=${CACHE_META_CLIENT_S}` } });
      let found = null;
      try { found = await meta(env, mm[1], decode(mm[2]), cfg, today, ctx, { leger }); } catch (e) { return json({ meta: null, error: String(e) }, 60); }
      if (!found) return json({ meta: null }, 600);
      // Rappel encore en préparation : fiche pas gardée, pour l'avoir à la prochaine ouverture.
      const { _partial, ...metaOut } = found;
      if (_partial) return json({ meta: metaOut }, 60);
      ctx.waitUntil(caches.default.put(metaKey, json({ meta: metaOut }, dureeFiche(metaOut))));
      return json({ meta: metaOut }, CACHE_META_CLIENT_S);
    }

    const m = path.match(/^\/catalog\/(movie|series)\/([^/]+?)(?:\/(.+))?\.json$/);
    if (!m) return json({ error: "introuvable" }, 60);
    const [, type, rawId, extraSeg] = m;
    const id = decode(rawId);
    if (id === null) return json({ metas: [] }, 600);
    // Rangée « Mise à jour » : jamais en cache (« Plus tard » doit la vider tout de suite).
    if (type === "movie" && id === "mise-a-jour") {
      const info = (await hasAlerts(env, url, cfg)) ? await pendingUpdate(env, VERSION) : null;
      return new Response(JSON.stringify({ metas: info ? [updateCard(info, env, url.origin)] : [] }), { headers: { ...HEADERS, "Cache-Control": "no-store" } });
    }

    if (type === "movie" && id === ADRESSE_CATALOG.id) return json({ metas: [adresseCard()] }, 3600);

    // Cache de la réponse complète (une page de catalogue) pendant quelques heures.
    // La clé ne dépend que de ce qui change le contenu (pas du nom ni de l'ordre choisis).
    // Une recherche faite sans clé Gemini (sans IA) n'est pas resservie à qui en a une, et inversement.
    const extra = parseExtra(extraSeg);
    // « séance 4821 » tapé dans la recherche : la carte du guide, jamais en cache (voir seance.js).
    if (extra.search && SEARCH.some((c) => c.id === id && c.type === type)) {
      const seance = await rechercheSeance(request, env, type, extra.search);
      if (seance) return seance;
    }
    const aiTag = extra.search ? `&ai=${env.GEMINI_API_KEY ? 1 : 0}` : "";
    // La clé change aussi avec la photo des tendances (4 h UTC) : les rangées suivent les « N° » du jour.
    // Une recherche, elle, suit la version de l'addon : une mise en ligne qui corrige la recherche se voit tout de suite
    // (peu d'appels à refaire : TMDB reste en cache par adresse, Gemini dans le sien). Et Nuvio ne la garde qu'une
    // minute (Nuvio TV : cache disque OkHttp, qui suit max-age) : « bleach » y restait 5 min l'ancienne réponse.
    const cacheKey = new Request(`https://cache.local/${extra.search ? `s${VERSION}` : `c${CACHE_V}`}/${today}${path}?k=${await sha(contentKey(cfg))}${aiTag}&t=${jourTendances()}`);
    const hit = await caches.default.match(cacheKey);
    const clientCc = extra.search ? `public, max-age=${CACHE_CLIENT_SEARCH_S}`
      : fixedId ? `public, max-age=${CACHE_CLIENT_FIXE_S}` : `public, max-age=${CACHE_CLIENT_LONG_S}, stale-while-revalidate=${CACHE_CLIENT_LONG_S}`;
    // Page gardée incomplète (X-Partiel) : Nuvio ne la garde qu'une minute.
    if (hit) {
      const partiel = hit.headers.get("X-Partiel") ? { "X-Partiel": "1" } : {};
      return new Response(hit.body, { headers: { ...HEADERS, ...partiel, "Cache-Control": partiel["X-Partiel"] ? "public, max-age=60" : clientCc } });
    }

    let metas = [];
    try {
      metas = await catalog(env, ctx, type, id, extra, today, cfg, cfgSeg ? `/${cfgSeg}` : "");
    } catch (e) {
      return json({ metas: [], error: String(e) }, 60);
    }
    // Copie gardée côté Cloudflare quelques heures ; Nuvio, lui, ne garde la réponse que 30 minutes ou 1 heure
    // (son cache disque respecte max-age, voir CACHE_CLIENT_LONG_S), pour voir vite les changements.
    // Page incomplète (TMDB a refusé des fiches) : gardée 5 minutes, pas 3 heures, pour vite retrouver la page entière.
    if (metas.length && !metas.partial) {
      const garde = json({ metas }, metas.degrade ? CACHE_DEGRADE_S : dureeCatalogue(metas));
      if (metas.degrade) garde.headers.set("X-Partiel", "1");
      ctx.waitUntil(caches.default.put(cacheKey, garde));
    }
    const out = json({ metas }, metas.partial ? 0 : 60);
    if (!metas.partial && !metas.degrade) out.headers.set("Cache-Control", clientCc);
    if (metas.degrade) out.headers.set("X-Partiel", "1");   // lu aussi par moitieParSelf
    return out;
  },
};
