/**
 * Le serveur des affiches (Oracle Cloud, offre gratuite), derrière Caddy (https) : le même service que sur Vercel, sans
 * quota de calcul. Installé par serveur/installer.sh, lancé par systemd (serveur/affiches.service).
 *   GET /statique/<style>/{type}/{shape}/{id}.jpg  pour le Worker « affiches » (clé X-Relais-Cle) : une affiche absente
 *       de ses fichiers statiques, dessinée tout de suite, puis publiée avec les autres (toutes les 3 minutes)
 *   GET /{type}/{shape}/{id}.jpg?s=…               comme sur Vercel
 *   GET /affiche/{type}/{shape}/{id}?imdb=…&s=…     les aperçus des pages du site (comme /affiche/… de l'addon, sans lui)
 *   GET /qualite/… /tendances/… /notes/… /vf.json /anilist.json   les relais de l'addon, comme sur Vercel
 *   GET /kalyo/note/{type}/{id}.json?imdb=…&s=…   la note que l'affiche de ce lien écrit, pour les fiches de Kalyo
 *   GET /guide/index.json  /guide/<id>.json         le guide TV public (XML-TV-Fr) pour la page TV de Kalyo (lib/guide-tv.js)
 *   GET /img/<branche>/<tuile>.gif                  le GIF d'une tuile : celui de la télé, ou le léger de l'iPhone (lib/tuiles-iphone.js)
 *   GET /etat                                      le bilan du serveur
 *   GET /passage?tout=1                            (clé X-Relais-Cle) tout redessiner maintenant, après une nuit ratée
 * Il prend aussi la file des affiches demandées pendant son absence (toutes les 5 minutes) et redessine tout chaque
 * nuit après la photo des tendances (4 h 17 UTC), et se signale chaque minute : la machine GitHub ne le fait qu'en
 * secours (scripts/affiches-statiques.mjs).
 * Environnement (/etc/affiches.env) : TMDB_API_KEY, RELAIS_KEY ; CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID,
 * D1_AFFICHES (publication) ; SERVEUR_URL (son adresse https, donnée au Worker) ; MDBLIST_API_KEY, PORT facultatifs.
 */
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { resolve, join, dirname } from "node:path";
import { homedir } from "node:os";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { timingSafeEqual, createHash } from "node:crypto";
import { makeHandler } from "./api/affiche.js";
import { makeTendances } from "./api/tendances.js";
import { makeNotes } from "./api/notes.js";
import { makeVf } from "./api/vf.js";
import { makeQualite } from "./api/qualite.js";
import { makeAnilist } from "./api/anilist.js";
import { makeNote } from "./api/note.js";
import { creerNotesDisque } from "./lib/notes-disque.js";
import { creerVues } from "./lib/vues.js";
import { creerConnus } from "./lib/connus.js";
import { notesEpuisees } from "./lib/notes-plus.js";
import { creerReserveDisque, estCalme } from "./lib/reserve-disque.js";
import { oublierAvisDuJour } from "./lib/qualite.js";
import { ADDON_URL, resetMemo as resetTendances } from "./lib/tendances.js";
import { tmdbGet } from "./lib/tmdb.js";
import { creerCloudflare, dessinerStatique, dessinerTout, publierEtEnregistrer, lireEtat, empreinte, contenuListe, lireListe, ADRESSE, cheminValable, PREFIXE } from "./lib/statiques.js";
import { definirSecours, menagerTorrentio, avecDatesVff } from "./lib/qualite.js";
import { creerTorrentioDisque } from "./lib/torrentio-disque.js";
import { lireReglages, ecrireReglages } from "./lib/lien-affiches.js";
import { secondesAvantBascule } from "./lib/tendances.js";
import { creerGuide } from "./lib/guide-tv.js";
import { makeTuileListe } from "./lib/tuile-liste.js";
import { creerTuiles, TUILE } from "./lib/tuiles-iphone.js";

// Aperçus gardés en mémoire (les mêmes pour tous les visiteurs du site : les rangées du hall, la galerie) ; ~100 Ko chacun.
const APERCUS_MAX = 400;
// Attente la plus longue d'un dessin de fond derrière ceux qu'une appli attend (voir aSonTour).
const PRIORITE_MAX_MS = 30000;
/**
 * Dessins à la demande des applis sans page web (Nuvio) menés en même temps, au plus : le reste attend son tour. Une
 * page web (Kalyo, le site) n'attend pas. Un dessin attend surtout TMDB (0,7 s en tout pour ~0,15 s de calcul) : 24
 * suffisent aux minutes les plus chargées (818 dessins le 2026-12-21 à 19 h 08 UTC) et retiennent une rafale
 * (300 d'un coup à 19 h 23 : 268 délais dépassés, TMDB en 429).
 */
const DESSINS_EN_MEME_TEMPS = 24;
// Au-delà de cette attente, un dessin pas commencé répond 503 (l'appli le redemande plus tard) au lieu de traîner.
const TOUR_MAX_MS = 20000;
// Affiches de Kalyo à préparer derrière les autres styles (prevoirKalyo), au plus.
const PREVUS_MAX = 10000, PREVOIR_PAUSE_MS = 600;
/**
 * Le style que Kalyo demande vraiment (réglage Catalogue de son admin) : préparé avant « signature » pour les titres connus.
 * Le 27 décembre 2026, 8 000 affiches avaient été préparées au style signature, que l'appli ne demandait pas. À changer ici, ou
 * STYLE_PREPARE, si ce réglage change. Il montre les notes de MDBList (1 000 lectures par jour) : NOTES_PREPAREES titres nouveaux par jour.
 */
const STYLE_PREPARE = "/perso/R1M1b1coD1faild1Wc0a10b02do3b13c13e11he1ia3f23h13i13j13l13m13n1/";
const NOTES_PREPAREES = 500;

/**
 * Demande venue d'une page web (Kalyo, le site) : elle porte l'adresse de sa page, ou au moins « Sec-Fetch-Dest », que
 * tout navigateur ajoute (Kalyo tait son adresse : Referrer-Policy no-referrer). Les applis natives n'envoient ni l'un ni l'autre.
 */
export function demandeDePage(headers = {}) {
  return !!headers["sec-fetch-dest"] || /^https?:\/\//i.test(headers.referer || headers.origin || "");
}

/**
 * Le service des passages du serveur (la nuit, la file) : sans le plafond du disjoncteur, qui protège l'adresse
 * publique. Le 27 octobre 2026, la nuit l'a déclenché après ~1 400 affiches (300 par minute) : les autres ont gardé
 * les N° de la veille toute la journée.
 */
/**
 * Le service : sans réserve, sans le compteur de Vercel (rien à protéger ici), sans demander StreamFusion par le relais
 * /qualite ; l'avis VF du jour vient de l'addon (/sf : Lumio, sinon StreamFusion), un appel par titre récent et par
 * demi-heure au plus (lib/qualite.js avisDuJour). Le disjoncteur reste, plus haut : l'adresse publique pourrait être
 * appelée par n'importe qui.
 */
export const envDuService = (env) => ({ ...env, RESERVE: "off", STREAMFUSION: "off", AVIS_DU_JOUR: "on", CPU_BUDGET_MIN: "1000000", TMDB_GARDE: "on",
  RENDUS_MINUTE: env.RENDUS_MINUTE || "300", RENDUS_HEURE: env.RENDUS_HEURE || "6000" });
export const envDesPassages = (env) => ({ ...env, RENDUS_MINUTE: "1000000000", RENDUS_HEURE: "1000000000" });
/**
 * Les affiches demandées par le Worker (avec la clé) : un plafond à part, plus haut que l'adresse publique. Partagé avec
 * elle, il sautait le soir (34 fois le 1er novembre 2026, ~6 000 par heure) : affiche d'origine, redemandée ensuite.
 */
export const envDuWorker = (env) => ({ ...env, RENDUS_MINUTE: "600", RENDUS_HEURE: "20000" });
/**
 * Les affiches de Nuvio servies par ce serveur, pas par le Worker (lib/statiques.js, PREFIXE) : AFFICHES_PAR_SERVEUR=on
 * ou off pour forcer l'un ou l'autre. Une affiche en ligne est lue à son fichier statique, puis servie d'ici (servirEnLigne).
 */
export const AFFICHES_PAR_LE_SERVEUR = true;
const STATIQUES = "https://affiches.xnzxflix.workers.dev";
// Une affiche de chaque Worker, pour savoir s'il renvoie au serveur (302) ou s'il sert lui-même.
const TEMOIN = "/maison/movie/poster/tt0133093.jpg";

/**
 * La qualité lue par la machine GitHub (table sources), quand Torrentio ne répond pas. Elle garde le doute brut (vfqDoute) :
 * les dates le tranchent ici, comme au relais. Sans cela, la VFQ en vue se perdait, et l'avis de Lumio, qui écarte la VFQ,
 * disait le film sans VF (I Play Rocky, le 28 décembre 2026 : plus « dispo », ni sur l'affiche ni dans Kalyo).
 */
export async function qualiteDeSecours(cf, env, video, fetchImpl) {
  const r = await cf.sql("SELECT q FROM sources WHERE video = ?", [video]);
  const q = r[0] ? JSON.parse(r[0].q) : null, film = /^movie\/(tt\d+)$/.exec(video);
  return q && { ...await avecDatesVff(env, film ? film[1] : null, q, fetchImpl), ancien: true };
}

export function creerServeur({ env = process.env, fetchImpl = fetch, horloge = Date.now, guide = null } = {}) {
  const PORT = Number(env.PORT) || 8080, BASE = `http://127.0.0.1:${PORT}`;
  // le guide TV public : lu une fois par jour, en mémoire et sur le disque (GUIDE_DISQUE)
  const guideTv = guide || creerGuide({ fetch: fetchImpl, horloge, disque: env.GUIDE_DISQUE || join(homedir(), "guide-tv.json") });
  const tuiles = creerTuiles({ fetch: fetchImpl, horloge });
  const envService = envDuService(env);
  const sansCompteur = (url, init) => (/\/cpu\?/.test(String(url)) ? Promise.resolve(Response.json({ ms: 0 })) : fetchImpl(url, init));
  const affiche = makeHandler({ env: envService, fetchImpl: sansCompteur });
  const afficheDesPassages = makeHandler({ env: envDesPassages(envService), fetchImpl: sansCompteur });
  const afficheDuWorker = makeHandler({ env: envDuWorker(envService), fetchImpl: sansCompteur });
  const parServeur = (env.AFFICHES_PAR_SERVEUR ? env.AFFICHES_PAR_SERVEUR === "on" : AFFICHES_PAR_LE_SERVEUR) && /^https:\/\/[^/]+$/.test(env.SERVEUR_URL || "")
    ? env.SERVEUR_URL : null;
  const statiques = env.AFFICHES_STATIQUES || STATIQUES;
  const notesDisque = creerNotesDisque({ chemin: env.NOTES_DISQUE || join(homedir(), "notes-mdblist.json"), horloge });
  // Les affiches demandées, comptées à côté de la liste en ligne (lib/vues.js).
  const vues = creerVues({ chemin: env.VUES_DISQUE || join(dirname(env.LISTE_DISQUE || join(homedir(), "x")), "vues-affiches.json"), horloge });
  // Les affiches dessinées, gardées sur le disque (lib/reserve-disque.js) : seulement où le serveur a son dossier.
  const dossierDessins = env.DESSINS_DISQUE || (env.LISTE_DISQUE ? join(dirname(env.LISTE_DISQUE), "dessins") : null);
  const stylePrepare = env.STYLE_PREPARE ?? STYLE_PREPARE, notesPreparees = Number(env.NOTES_PREPAREES ?? NOTES_PREPAREES);
  const surDisque = creerReserveDisque({ dossier: dossierDessins, horloge, longs: ["/signature/", stylePrepare].filter(Boolean) });
  const connus = creerConnus({ env: envService, fetchImpl, horloge, chemin: env.CONNUS_DISQUE || join(dirname(env.LISTE_DISQUE || join(homedir(), "x")), "titres-connus.json") });
  const dessinerEtGarder = async (service, chemin) => {
    const r = await dessinerStatique(service, BASE, chemin, fetchImpl);
    if (r.jpg) {
      calmes.set(chemin, estCalme(r));
      surDisque.garder(chemin, r, secondesAvantBascule(horloge()));
      prevoirKalyo(chemin);
    }
    return r;
  };
  const tuileListe = makeTuileListe({ fetchImpl, horloge });
  const relais = { tendances: makeTendances({ env: envService, fetchImpl }), notes: makeNotes({ env: envService, fetchImpl, garde: notesDisque }), vf: makeVf({ env: envService, fetchImpl }),
    qualite: makeQualite({ env: envService, fetchImpl }), anilist: makeAnilist({ env: envService, fetchImpl }),
    note: makeNote({ env: envService, fetchImpl, horloge }) };
  const cf = env.CLOUDFLARE_API_TOKEN && env.D1_AFFICHES
    ? creerCloudflare({ jeton: env.CLOUDFLARE_API_TOKEN, compte: env.CLOUDFLARE_ACCOUNT_ID, base: env.D1_AFFICHES, worker: env.AFFICHES_WORKER || "affiches", fetchImpl, parServeur })
    : null;
  // Le relais de Vercel ne répond pas (en pause, en panne) : la qualité de la nuit, lue par la machine GitHub (une ligne).
  if (cf) definirSecours((video) => qualiteDeSecours(cf, envService, video, fetchImpl));
  const cleOk = (req) => {
    if (!env.RELAIS_KEY) return false;
    const h = (x) => createHash("sha256").update(String(x || "")).digest();
    return timingSafeEqual(h(req.headers["x-relais-cle"]), h(env.RELAIS_KEY));
  };

  // Aperçu d'une page du site : mêmes règles que /affiche/… de l'addon (worker/index.js), qui le relayait et comptait
  // ainsi une requête de plus dans les 100 000 par jour du compte. Réglages remis dans leur forme canonique, attente de
  // la régie (X-Apercu), gardé un jour au plus et jamais après la photo des tendances ; « en retard » : jamais gardé.
  const apercus = new Map();   // clé → { jpg, type, fin }
  const CORS_APERCU = { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "X-Affiche-Etat" };
  async function apercu(type, shape, id, params) {
    const q = new URLSearchParams(), imdb = params.get("imdb") || "", s = ecrireReglages(lireReglages(params));
    if (/^tt\d{1,10}$/.test(imdb)) q.set("imdb", imdb);
    if (s) q.set("s", "1." + s);
    const cle = `${type}/${shape}/${id}?${q}`, now = horloge(), hit = apercus.get(cle);
    const sortie = (jpg, ct, etat, garde) => new Response(jpg, { headers: { ...CORS_APERCU, "X-Affiche-Etat": etat, "Content-Type": ct,
      "Cache-Control": garde ? `public, max-age=${garde}` : "no-store" } });
    if (hit && hit.fin > now) return sortie(hit.jpg, hit.type, "complete", Math.ceil((hit.fin - now) / 1000));
    let r = null, p = q;
    // Le service renvoie (308) vers l'adresse canonique de ces réglages : on la suit, deux fois au plus.
    for (let i = 0; i < 3; i++) {
      p.set("type", type); p.set("shape", shape); p.set("id", id);
      r = await affiche(new Request(`${BASE}/api/affiche?${p}`, { headers: { "X-Apercu": "1" } }));
      if (r.status !== 308) break;
      p = new URLSearchParams((r.headers.get("Location") || "").split("?")[1] || "");
    }
    const ct = (r && r.headers.get("Content-Type")) || "";
    if (!r || !r.ok || !ct.startsWith("image/")) return new Response(null, { status: 404, headers: { ...CORS_APERCU, "Cache-Control": "public, max-age=3600" } });
    const cc = r.headers.get("Cache-Control") || "", ma = /max-age=(\d+)/.exec(cc), jpg = Buffer.from(await r.arrayBuffer());
    const etat = r.headers.get("X-Affiche-Etat") === "retard" ? "retard" : "complete";
    const garde = etat === "retard" || /no-store|no-cache/.test(cc) ? 0 : Math.min(86400, ma ? Number(ma[1]) : 3600, secondesAvantBascule(now));
    if (garde) {
      if (apercus.size >= APERCUS_MAX) apercus.delete(apercus.keys().next().value);
      apercus.set(cle, { jpg, type: ct, fin: now + garde * 1000 });
    }
    return sortie(jpg, ct, etat, garde);
  }

  // Affiches dessinées pour le Worker, en attente de publication (chemin → { jpg, hash }).
  const enAttente = new Map(), enCours = new Map();
  const etat = { depuis: new Date(horloge()).toISOString(), dessinees: 0, relues: 0, prevues: 0, connues: 0, publiees: 0, dernierePublication: null, erreur: null, liaisonsPosees: false };

  const CORS_AFFICHE = { "Access-Control-Allow-Origin": "*" };
  // Gardée peu de temps dans Nuvio : la version publiée (avec le badge, si Torrentio était en retard) la remplace.
  // Une affiche déjà vue s'affiche tout de suite (SWR), même passé son délai : l'appareil la redemande ensuite en fond
  // et prend la nouvelle (VF arrivée, saison) au passage suivant. Chrome, la télé et Android le font ; Safari revalide.
  const GARDE_VUE = ", stale-while-revalidate=604800";
  // Seulement si rien dessus ne suit le jour : « DÈS LE 23 DÉC. », en gris, ressortait le 27 alors que le film était là
  // (Cliff Booth, Ghost Soldier, 2026). Une affiche avec une date, un statut ou une VF attendue est revérifiée (304 si
  // elle n'a pas changé), comme une affiche dont on ne sait rien.
  const calmes = new Map();   // chemin → rien dessus ne suit le jour
  async function estCalmeIci(chemin) {
    if (!calmes.has(chemin)) calmes.set(chemin, !!(await surDisque.lire(chemin))?.calme);
    return calmes.get(chemin);
  }
  const gardeDe = (chemin, secondes, calme) => (classee(chemin) || !calme ? GARDE_CLASSEE : `public, max-age=${secondes}${GARDE_VUE}`);
  // Pas les titres des tendances : leur N° change dans la journée, et l'appareil ressortait d'abord l'ancienne (Spider-Man
  // « N°2 » à côté du grand 3 de sa rangée, le 22 décembre 2026). Revérifiés après 5 minutes, par leur ETag (304 si rien
  // n'a changé). Les 60 premiers : un titre qui entre dans le top 20 en vient presque toujours.
  const GARDE_CLASSEE = "public, max-age=300", CLASSES = 60;
  const classes = { movie: new Set(), series: new Set() };   // tt… et tmdb:…, voir noterClasses
  const classee = (chemin) => { const a = cheminValable(chemin); return !!a && classes[a.type].has(a.id); };
  function jpgDuServeur(jpg, retard, chemin, connue) {
    const tetes = { ...CORS_AFFICHE, "Content-Type": "image/jpeg", "Cache-Control": retard ? "public, max-age=120" : gardeDe(chemin, 600, calmes.get(chemin)) };
    if (retard) return new Response(jpg, { headers: tetes });
    // L'empreinte pour toutes : sans elle, un iPhone retéléchargeait l'image entière toutes les 10 minutes.
    const etag = `"${empreinte(jpg)}"`, entieres = { ...tetes, ETag: etag };
    return String(connue || "").includes(etag) ? new Response(null, { status: 304, headers: entieres }) : new Response(jpg, { headers: entieres });
  }
  // File des dessins à la demande : les pages web passent devant (voir DESSINS_EN_MEME_TEMPS).
  const tours = { actifs: 0, file: [] };
  const libererTour = () => {
    tours.actifs--;
    while (tours.file.length && tours.actifs < DESSINS_EN_MEME_TEMPS) {
      const t = tours.file.shift();
      if (t.parti) continue;
      t.parti = true; tours.actifs++; t.ok(true);
    }
  };
  function attendreTour(page) {
    const t = { parti: false, page, ok: () => undefined };
    if (page) { t.parti = true; t.attente = Promise.resolve(true); return t; }
    if (tours.actifs < DESSINS_EN_MEME_TEMPS) { t.parti = true; tours.actifs++; t.attente = Promise.resolve(true); return t; }
    t.attente = new Promise((ok) => {
      t.ok = ok;
      tours.file.push(t);
      const m = setTimeout(() => { if (!t.parti) { t.parti = true; ok(false); } }, TOUR_MAX_MS);
      m.unref?.();
    });
    return t;
  }
  async function dessinerPourNuvio(chemin, page = false, connue = null) {
    let p = enCours.get(chemin);
    // déjà dans la file pour une appli : une page qui le demande aussi le fait partir tout de suite, hors du compte
    if (p && page && p.tour && !p.tour.parti) { p.tour.parti = true; p.tour.page = true; p.tour.ok(true); }
    if (!p) {
      const tour = attendreTour(page);
      p = tour.attente.then((go) => {
        if (!go) return { statut: 503 };
        const compte = !tour.page;
        return dessinerEtGarder(afficheDuWorker, chemin).finally(() => { if (compte) libererTour(); });
      }).then((r) => {
        if (r.jpg) {
          etat.dessinees++;
          enAttente.set(chemin, { jpg: r.jpg, hash: empreinte(r.jpg), retard: r.retard });
        }
        return r;
      }).finally(() => { enCours.delete(chemin); });
      p.tour = tour;
      enCours.set(chemin, p);
    }
    const r = await p;
    if (!r.jpg) return new Response(null, { status: r.statut === 404 ? 404 : 503, headers: { ...CORS_AFFICHE, "Cache-Control": "no-store" } });
    return jpgDuServeur(r.jpg, r.retard, chemin, connue);
  }
  /** Le Worker renvoie-t-il au serveur ? true, false, ou null (pas de réponse claire). */
  // Une affiche en ligne : lue à son fichier (gratuit, sans lancer le Worker), puis servie d'ici. Renvoyer l'appli au
  // fichier lui coûtait un aller-retour de plus par affiche. Gardée en mémoire sous son empreinte : une affiche
  // redessinée a une autre empreinte, rien à vider. 1,2 Go (le stock plein en pèse 0,94), les moins demandées partent.
  const gardees = new Map(), lectures = new Map();   // empreinte → jpg ; chemin → lecture en cours
  const GARDEES_MAX = (Number(env.AFFICHES_MEMOIRE_MO) || 1200) * 1e6;
  let octets = 0;
  async function lireEnLigne(adresse, hash) {
    try {
      const r = await fetchImpl(adresse, { redirect: "manual", signal: AbortSignal.timeout(5000) });
      if (r.status !== 200 || !(r.headers.get("Content-Type") || "").startsWith("image/")) return null;
      const jpg = Buffer.from(await r.arrayBuffer());
      // Publication en cours : la liste annonce déjà la nouvelle, le fichier est encore l'ancien. Jamais gardé sous elle.
      const sure = empreinte(jpg) === hash;
      if (sure && !gardees.has(hash)) {
        gardees.set(hash, jpg);
        octets += jpg.length;
        for (const [k, v] of gardees) {
          if (octets <= GARDEES_MAX) break;
          gardees.delete(k);
          octets -= v.length;
        }
      }
      return { jpg, sure };
    } catch { return null; }
  }
  const renvoiAuFichier = (p) => new Response(null, { status: 302, headers: { ...CORS_AFFICHE, Location: `${statiques}${PREFIXE}${p}`, "Cache-Control": "public, max-age=300" } });
  async function servirEnLigne(p, chemin, hash, connue) {
    const etag = `"${hash}"`, tetes = { ...CORS_AFFICHE, "Content-Type": "image/jpeg" };
    const entieres = { ...tetes, "Cache-Control": gardeDe(chemin, 3600, await estCalmeIci(chemin)), ETag: etag };
    if (String(connue || "").includes(etag)) return new Response(null, { status: 304, headers: entieres });
    const jpg = gardees.get(hash);
    if (jpg) {
      gardees.delete(hash);
      gardees.set(hash, jpg);
      return new Response(jpg, { headers: entieres });
    }
    if (!lectures.has(p)) lectures.set(p, lireEnLigne(`${statiques}${PREFIXE}${p}`, hash).finally(() => lectures.delete(p)));
    const lu = await lectures.get(p);
    if (!lu) return renvoiAuFichier(p);
    return new Response(lu.jpg, { headers: lu.sure ? entieres : { ...tetes, "Cache-Control": "public, max-age=300" } });
  }
  async function renvoieAuServeur() {
    try {
      const r = await fetchImpl(statiques + TEMOIN, { redirect: "manual", signal: AbortSignal.timeout(10000) });
      if (r.status === 302) return (r.headers.get("Location") || "").startsWith(parServeur || "\u0000");
      return r.status === 200 ? false : null;
    } catch { return null; }
  }

  // lu par la page de Kalyo, sur un autre site : CORS ouvert, lecture seule, gardé 30 minutes
  const guideReponse = (corps) => Response.json(corps, { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=1800" } });

  async function route(req) {
    const url = new URL(req.url, BASE);
    const p = url.pathname;
    const st = /^\/statique(\/(?:[a-z]+|perso\/[0-9A-Za-z-]{1,1300})\/(?:movie|series)\/(?:poster|landscape)\/[^/]+\.jpg)$/.exec(p);
    if (st) {
      if (!cleOk(req)) return new Response(null, { status: 403 });
      let chemin;
      try { chemin = decodeURIComponent(st[1]); } catch { return new Response(null, { status: 404 }); }
      vues.noter(chemin);
      return dessinerPourNuvio(chemin, demandeDePage(req.headers));
    }
    // Une affiche de Nuvio, renvoyée ici par le Worker (parServeur) : en ligne (ou liste pas encore lue), renvoyée à son
    // fichier statique ; en attente de publication, servie d'ici ; sinon dessinée ici.
    if (ADRESSE.test(p.replace(/%3A/gi, ":"))) {
      let chemin;
      try { chemin = decodeURIComponent(p); } catch { return new Response(null, { status: 404 }); }
      if (!cheminValable(chemin)) return new Response("introuvable", { status: 404, headers: { ...CORS_AFFICHE, "Cache-Control": "public, max-age=3600" } });
      vues.noter(chemin);
      const att = enAttente.get(chemin);
      if (att) return jpgDuServeur(att.jpg, att.retard, chemin, req.headers["if-none-match"]);
      if (!enLigne.connu) return renvoiAuFichier(p);   // liste pas encore lue : on ne sait pas
      const x = enLigne.connu.get(chemin);
      if (x) return servirEnLigne(p, chemin, x.hash, req.headers["if-none-match"]);
      const d = await surDisque.lire(chemin);
      if (d) {
        etat.relues++;
        calmes.set(chemin, d.calme);
        // Encore montrable mais à revoir (la VF a pu arriver) : montrée, et redessinée derrière.
        if (!d.fraiche) dessinerPourNuvio(chemin).catch(() => {});
        return jpgDuServeur(d.jpg, !d.fraiche, chemin, req.headers["if-none-match"]);
      }
      return dessinerPourNuvio(chemin, demandeDePage(req.headers), req.headers["if-none-match"]);
    }
    const a = /^\/(movie|series)\/(poster|landscape)\/([^/]+)\.jpg$/.exec(p);
    if (a) {
      const q = new URLSearchParams(url.search);
      q.set("type", a[1]); q.set("shape", a[2]); q.set("id", decodeURIComponent(a[3]));
      const entetes = {};
      for (const k of ["if-none-match", "x-apercu"]) if (req.headers[k]) entetes[k] = req.headers[k];
      return affiche(new Request(`${BASE}/api/affiche?${q}`, { headers: entetes }));
    }
    const ap = /^\/affiche\/(movie|series)\/(poster|landscape)\/(tt\d{1,10}|tmdb%3A\d{1,10}|tmdb:\d{1,10})$/.exec(p);
    if (ap) return apercu(ap[1], ap[2], decodeURIComponent(ap[3]), url.searchParams);
    const enTetes = Object.fromEntries(Object.entries(req.headers).filter(([k]) => k === "x-relais-cle"));
    const t = /^\/tendances\/(movie|series)\.json$/.exec(p);
    if (t) return relais.tendances(new Request(`${BASE}/api/tendances?type=${t[1]}`, { headers: enTetes }));
    const qa = /^\/qualite\/(movie|series)\/([^/]+)\.json$/.exec(p);
    if (qa) return relais.qualite(new Request(`${BASE}/api/qualite?type=${qa[1]}&video=${encodeURIComponent(decodeURIComponent(qa[2]))}${url.search ? "&" + url.search.slice(1) : ""}`, { headers: enTetes }));
    if (/^\/notes\/tt\d{1,10}\.json$/.test(p)) return relais.notes(new Request(`${BASE}/api/notes?imdb=${p.slice(7, -5)}${url.searchParams.get("type") === "series" ? "&type=series" : ""}`, { headers: enTetes }));
    // La note de l'affiche maison d'un lien, pour les fiches de Kalyo (api/note.js) : CORS ouvert, lecture seule.
    const nk = /^\/kalyo\/note\/(movie|series)\/(tt\d{1,10}|tmdb%3A\d{1,10}|tmdb:\d{1,10})\.json$/.exec(p);
    if (nk) {
      const q = new URLSearchParams(url.search);
      q.set("type", nk[1]); q.set("id", decodeURIComponent(nk[2]));
      return relais.note(new Request(`${BASE}/api/note?${q}`));
    }
    if (p === "/vf.json") return relais.vf(new Request(`${BASE}/api/vf${url.search}`, { headers: enTetes }));
    if (p === "/anilist.json") return relais.anilist(new Request(`${BASE}/api/anilist${url.search}`, { headers: enTetes }));
    // Une nuit ratée : tout redessiner à la main, avec la clé ; la réponse part sans attendre la fin.
    if (p === "/passage") {
      if (!cleOk(req)) return new Response(null, { status: 403 });
      passage({ tout: url.searchParams.get("tout") === "1" });
      return new Response(null, { status: 202 });
    }
    // La tuile d'une liste MDBList rangée dans une collection, demandée par l'addon (worker : route /couverture).
    if (p === "/tuile-liste.jpg") return tuileListe(url);
    const tuile = TUILE.exec(p);
    if (tuile) return tuiles.repondre(tuile[1], url.search, req.headers);
    if (p === "/guide/index.json") return guideReponse(guideTv.index());
    const gm = /^\/guide\/([^/]{1,120})\.json$/.exec(p);
    if (gm) {
      let id;
      try { id = decodeURIComponent(gm[1]); } catch { return new Response(null, { status: 404 }); }
      const liste = guideTv.chaine(id);
      return liste ? guideReponse(liste) : new Response("introuvable", { status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
    }
    if (p === "/etat") return Response.json({ ...etat, vues: enLigne.connu ? vues.bilan(enLigne.connu) : null, enAttente: enAttente.size, tuiles: tuiles.compte, memoire: Math.round(process.memoryUsage().rss / 1e6) }, { headers: { "Cache-Control": "no-store" } });
    return new Response("introuvable", { status: 404 });
  }

  const serveur = createServer(async (req, res) => {
    let r;
    try { r = await route(req); } catch (e) { console.error(`${req.url} : ${e && e.message}`); r = new Response(null, { status: 500 }); }
    const entetes = Object.fromEntries([...r.headers].filter(([k]) => !["content-encoding", "content-length", "transfer-encoding"].includes(k)));
    // La taille est annoncée : une image coupée en route se reconnaît (elle est redemandée au lieu de rester à moitié).
    const corps = Buffer.from(await r.arrayBuffer());
    if (corps.length) entetes["content-length"] = corps.length;
    res.writeHead(r.status, entetes);
    res.end(corps);
  });

  /** Publie ce qui attend, et prend la file (tout : redessine aussi tout ce qui est en ligne). */
  // premiere : la première publication après un démarrage est forcée (les fichiers rangés comme le veut ce mode).
  let occupe = false, prete = false, premiere = true;
  // Ce qui est en ligne (Map chemin → fichier) : lu au premier passage, puis tenu à jour ici.
  const enLigne = { connu: null };
  // Les nouveaux essais à moins d'un jour (affiche en retard : 10 min ; titre récent sans VF : 1 h ; ratée) : gardés ici,
  // pas dans la file D1. Réécrits à chaque passage, ils faisaient 113 000 lignes écrites par jour (le 30 novembre
  // 2026), plus que le quota gratuit de D1 : l'addon ne pouvait plus rien écrire. Perdus à un redémarrage : la file D1
  // et la nuit les reprennent. chemin → { essais, apres (ms) }
  const plusTard = new Map();
  // La liste de ce qui est en ligne, sur le disque (LISTE_DISQUE) après chaque publication : relue au démarrage, sans
  // la base (lib/statiques.js, LISTE). liste : la dernière publiée avec les affiches.
  const disque = env.LISTE_DISQUE || join(homedir(), "liste-affiches.json"), liste = { entree: null, t: 0 };
  const lireDisque = () => lireListe(readFileSync(disque));
  const ecrireDisque = (parChemin) => {
    try { writeFileSync(disque + ".tmp", contenuListe([...parChemin.values()], new Date(horloge()).toISOString())); renameSync(disque + ".tmp", disque); }
    catch (e) { console.warn(`liste sur le disque : ${e.message}`); }
  };
  // Tables et index : au démarrage, et redemandés au passage suivant tant que la base les refuse (bloquée pour la journée).
  const preparer = () => (prete ? Promise.resolve() : cf.preparer().then(() => { prete = true; }));
  // Les dessins de fond (passages) laissent passer ceux qu'une appli attend : sans ça, une grille d'affiches neuves
  // tombait sur 4 dessins de fond et le processeur saturé faisait échouer des affiches (le 2026-12-20). Attente bornée :
  // le fond n'est jamais arrêté pour de bon.
  async function aSonTour(seuil = 0) {
    const fin = Date.now() + PRIORITE_MAX_MS;
    while (enCours.size > seuil && Date.now() < fin) await new Promise((ok) => setTimeout(ok, 250));
  }
  async function passage({ tout = false } = {}) {
    if (!cf || occupe) return;
    occupe = true;
    try {
      await preparer();
      // La liste des fichiers en ligne : lue une fois (disque, sinon celle publiée), puis tenue à jour ici.
      const { parChemin, aFaire } = await lireEtat(cf, { tout, connu: enLigne.connu, disque: lireDisque });
      enLigne.connu = parChemin;
      for (const [c, x] of plusTard) if (x.apres <= horloge() && !aFaire.has(c)) { aFaire.set(c, x.essais); plusTard.delete(c); }
      for (const c of enAttente.keys()) aFaire.delete(c);
      const fait = await dessinerTout([...aFaire], (c) => aSonTour().then(() => dessinerEtGarder(afficheDesPassages, c)), parChemin, { enMemeTemps: Number(env.EN_MEME_TEMPS) || 4 });
      const pris = [...enAttente];
      for (const [chemin, x] of pris) {
        const avant = parChemin.get(chemin);
        if (avant && avant.hash === x.hash) continue;
        fait.nouveaux.set(x.hash, x.jpg);
        parChemin.set(chemin, { chemin, hash: x.hash, taille: x.jpg.length, cree: avant ? avant.cree : new Date().toISOString(), change: true });
        if (x.retard) fait.reessais.push([chemin, 1, 10]);
        else fait.faits.push(chemin);
      }
      // Première publication : l'adresse du serveur et la clé pour le Worker (gardées ensuite d'une publication à l'autre).
      const liaisons = etat.liaisonsPosees || !env.SERVEUR_URL ? [] : [
        { type: "plain_text", name: "SERVEUR", text: env.SERVEUR_URL }, { type: "secret_text", name: "RELAIS_KEY", text: env.RELAIS_KEY }];
      // Le Worker ne renvoie pas comme il faudrait (premier passage après un changement, machine GitHub passée par là) :
      // republié, même sans rien de nouveau.
      const renvoi = await renvoieAuServeur();
      const forcer = premiere || (renvoi !== null && renvoi !== !!parServeur);
      if (forcer) console.log(`affiches ${parServeur ? "renvoyées au serveur" : "servies par le Worker"} : republiées`);
      const enBase = [];
      for (const [chemin, essais, minutes] of fait.reessais) {
        if (minutes >= 24 * 60) { enBase.push([chemin, essais, minutes]); continue; }
        plusTard.set(chemin, { essais, apres: horloge() + minutes * 60000 });
        fait.faits.push(chemin);
      }
      fait.reessais = enBase;
      const pub = await publierEtEnregistrer(cf, parChemin, fait.nouveaux, { ...fait, liaisons, liste, forcer });
      if (pub.publie) {
        premiere = false;
        ecrireDisque(parChemin);
        etat.liaisonsPosees = true;
        etat.publiees += pub.envoyes;
        etat.dernierePublication = new Date(horloge()).toISOString();
        for (const [chemin, x] of pris) if (enAttente.get(chemin) === x) enAttente.delete(chemin);
      }
      etat.erreur = null;
    } catch (e) {
      etat.erreur = e && e.message;
      console.error(`passage : ${etat.erreur}`);
    } finally {
      occupe = false;
    }
  }

  /**
   * Les films passés en VFF dans la journée (tournées « VFQ possible » de l'addon, /vff/nouvelles.json) : toutes leurs
   * affiches en ligne redessinées tout de suite, publiées au passage suivant, sans attendre la nuit (L'Odyssée, en VFF
   * vers 18 h le 13 novembre 2026). Chacun une fois (faitesVff, oublié au bout de 3 jours par l'addon).
   */
  const faitesVff = new Set();
  async function nouvellesVff() {
    if (!env.RELAIS_KEY || !enLigne.connu) return 0;
    let nouvelles = [];
    try {
      const r = await fetchImpl(`${env.ADDON_URL || ADDON_URL}/vff/nouvelles.json`, { headers: { "X-Relais-Cle": env.RELAIS_KEY }, signal: AbortSignal.timeout(10000) });
      nouvelles = r.ok ? ((await r.json()) || {}).nouvelles || [] : [];
    } catch { return 0; }
    let n = 0;
    for (const { cle, t } of nouvelles) {
      const m = /^movie\/(tt\d{1,10})$/.exec(cle || "");
      if (!m || faitesVff.has(`${cle}@${t}`)) continue;
      faitesVff.add(`${cle}@${t}`);
      oublierAvisDuJour(cle);
      await surDisque.oublier("movie", m[1]);
      const fin = `/movie/poster/${m[1]}.jpg`, finPaysage = `/movie/landscape/${m[1]}.jpg`;
      for (const chemin of [...enLigne.connu.keys()].filter((c) => c.endsWith(fin) || c.endsWith(finPaysage))) {
        const r = await dessinerEtGarder(afficheDesPassages, chemin).catch(() => ({}));
        if (!r.jpg) continue;
        enAttente.set(chemin, { jpg: r.jpg, hash: empreinte(r.jpg), retard: r.retard });
        etat.dessinees++; n++;
      }
    }
    if (n) console.log(`nouvelles VFF : ${n} affiches redessinées`);
    return n;
  }

  /**
   * Les titres du top 20 Tendances dont le N° a changé dans la journée (corrigerTendances de l'addon, chaque heure) :
   * toutes leurs affiches en ligne redessinées tout de suite, publiées au passage suivant, sans attendre la nuit.
   */
  const dernierTop = { movie: null, series: null };
  const imdbDeTmdb = new Map();
  async function imdbDe(type, tmdbId) {
    const cle = `${type}:${tmdbId}`;
    if (imdbDeTmdb.has(cle)) return imdbDeTmdb.get(cle);
    let imdb = null;
    try {
      const ext = await tmdbGet(envService, type === "movie" ? `/movie/${tmdbId}/external_ids` : `/tv/${tmdbId}/external_ids`, {}, fetchImpl);
      imdb = ext && /^tt\d{1,10}$/.test(ext.imdb_id || "") ? ext.imdb_id : null;
    } catch { /* redemandé la prochaine fois */ }
    if (imdb) imdbDeTmdb.set(cle, imdb);
    return imdb;
  }
  async function lireClassement(type) {
    try {
      const r = await fetchImpl(`${env.ADDON_URL || ADDON_URL}/tendances/${type}.json`, { signal: AbortSignal.timeout(10000) });
      return r.ok ? ((await r.json()) || {}).ids || [] : [];
    } catch { return []; }
  }
  /** Les titres du classement, que l'appareil revérifie au lieu de ressortir l'ancienne affiche (voir GARDE_CLASSEE). */
  async function noterClasses(type, ids) {
    const vus = new Set();
    for (const id of ids.slice(0, CLASSES)) {
      if (!id) continue;
      vus.add(`tmdb:${id}`);
      const imdb = await imdbDe(type, id);
      if (imdb) vus.add(imdb);
    }
    if (vus.size) classes[type] = vus;
  }
  /** Au démarrage, avant la première publication (plusieurs minutes). */
  const lireClasses = () => Promise.all(["movie", "series"].map(async (type) => noterClasses(type, await lireClassement(type))));
  async function tendancesBougees({ tout = false } = {}) {
    if (!enLigne.connu) return 0;
    let n = 0;
    for (const type of ["movie", "series"]) {
      const tous = await lireClassement(type), ids = tous.slice(0, 20);
      if (!ids.length) continue;
      await noterClasses(type, tous);
      const actuel = new Map(ids.map((id, i) => [id, i + 1]));
      let bouges;
      if (!dernierTop[type]) {
        dernierTop[type] = actuel;
        if (!tout) continue;
        bouges = ids;
      } else {
        bouges = [];
        for (const [id, rang] of actuel) if (dernierTop[type].get(id) !== rang) bouges.push(id);
        for (const [id] of dernierTop[type]) if (!actuel.has(id)) bouges.push(id);
        dernierTop[type] = actuel;
      }
      if (!bouges.length) continue;
      resetTendances();
      for (const tmdbId of bouges) {
        const imdb = await imdbDe(type, tmdbId);
        await surDisque.oublier(type, `tmdb:${tmdbId}`);
        if (!imdb) continue;
        await surDisque.oublier(type, imdb);
        const fin = `/${type}/poster/${imdb}.jpg`, finPaysage = `/${type}/landscape/${imdb}.jpg`;
        for (const chemin of [...enLigne.connu.keys()].filter((c) => c.endsWith(fin) || c.endsWith(finPaysage))) {
          const r = await dessinerEtGarder(afficheDesPassages, chemin).catch(() => ({}));
          if (!r.jpg) continue;
          enAttente.set(chemin, { jpg: r.jpg, hash: empreinte(r.jpg), retard: r.retard });
          etat.dessinees++; n++;
        }
      }
    }
    if (n) console.log(`tendances bougées : ${n} affiches redessinées`);
    return n;
  }

  /**
   * Un titre dessiné dans un autre style : ses deux affiches de Kalyo aussi, juste derrière, tant que TMDB et la qualité
   * de ses sources sont en mémoire (aucun appel de plus, sauf les images). Le 21 décembre 2026, 84 % des résultats de 30
   * recherches étaient des titres vus dans la semaine, mais 15 % seulement avaient leur affiche de Kalyo.
   * Les derniers d'abord ; oubliés après 50 minutes (TMDB est gardé une heure), ils reviendront au prochain dessin.
   */
  const aPrevoir = [], prevus = new Set();
  let prevoyants = 0;
  function prevoirKalyo(chemin) {
    const m = surDisque.actif && !chemin.startsWith("/signature/") && /\/(movie|series)\/(?:poster|landscape)\/([^/]+\.jpg)$/.exec(chemin);
    if (!m) return;
    for (const forme of ["landscape", "poster"]) {
      const c = `/signature/${m[1]}/${forme}/${m[2]}`;
      if (prevus.has(c)) continue;
      prevus.add(c);
      aPrevoir.push({ c, t: horloge() });
    }
    while (aPrevoir.length > PREVUS_MAX) prevus.delete(aPrevoir.shift().c);
    if (!prevoyants) { prevoyants = 1; prevoir().finally(() => { prevoyants = 0; }); }
  }
  async function prevoir() {
    while (aPrevoir.length) {
      const { c, t } = aPrevoir.pop();
      try {
        if (horloge() - t > 50 * 60000 || (enLigne.connu && enLigne.connu.has(c)) || (await surDisque.lire(c))?.fraiche) continue;
        // Une à la fois, avec une pause : deux de suite sans pause prenaient un cœur entier (le 21 décembre 2026).
        await new Promise((ok) => setTimeout(ok, PREVOIR_PAUSE_MS).unref());
        await aSonTour(1);
        if ((await dessinerEtGarder(afficheDesPassages, c)).jpg) etat.prevues++;
      } catch (e) { console.warn(`${c} : ${e.message}`); } finally { prevus.delete(c); }
    }
  }

  /**
   * Après la nuit et après un redémarrage : les affiches au style de Kalyo vues ces 30 derniers jours, redessinées si leur copie est périmée.
   * Deux à la fois, derrière ce qu'une appli attend. Les autres titres : prevoirKalyo.
   */
  async function preparerKalyo({ max = 3000 } = {}) {
    if (!surDisque.actif) return 0;
    const liste = vues.chemins("/signature/").slice(0, max);
    let i = 0, n = 0;
    await Promise.all([0, 1].map(async () => {
      while (i < liste.length) {
        const chemin = liste[i++];
        if ((enLigne.connu && enLigne.connu.has(chemin)) || (await surDisque.lire(chemin))?.fraiche) continue;
        await aSonTour();
        const r = await dessinerEtGarder(afficheDesPassages, chemin).catch(() => ({}));
        if (r.jpg) n++;
      }
    }));
    console.log(`Kalyo : ${n} affiches préparées sur ${liste.length}`);
    return n;
  }
  /**
   * Derrière preparerKalyo : les deux affiches des titres les plus connus (lib/connus.js), pour la recherche. D'abord au
   * style que Kalyo demande (STYLE_PREPARE), pour les titres dont les notes sont connues ou tiennent dans la part du jour ;
   * puis au style signature.
   * Une à la fois, avec la pause de prevoirKalyo ; celles que la réserve peut encore montrer (30 jours) sont laissées :
   * la première tournée prend une journée, les suivantes un millier par nuit. Interrompue, elle reprend où elle en était.
   */
  let connusEnCours = false;
  async function preparerConnus({ pause = PREVOIR_PAUSE_MS } = {}) {
    if (!surDisque.actif || connusEnCours) return 0;
    connusEnCours = true;
    let n = 0;
    try {
      const titres = await connus.liste();
      for (const style of [stylePrepare, "/signature/"].filter(Boolean)) for (const titre of titres) {
        const id = await connus.identifiant(titre);
        if (!id) continue;
        let notesPrises = style === "/signature/" || !id.startsWith("tt");
        for (const forme of ["landscape", "poster"]) {
          const chemin = `${style}${titre.split(":")[0]}/${forme}/${id}.jpg`;
          if ((enLigne.connu && enLigne.connu.has(chemin)) || (await surDisque.lire(chemin))) continue;
          if (!notesPrises && !notesDisque.lire(id) && (notesEpuisees() || !connus.prendreNotes(notesPreparees))) break;
          notesPrises = true;
          if (pause) await new Promise((ok) => setTimeout(ok, pause));
          await aSonTour(1);
          const r = await dessinerEtGarder(afficheDesPassages, chemin).catch(() => ({}));
          if (!r.jpg) continue;
          n++; etat.connues++;
          if (n % 200 === 0) connus.sauver();
        }
      }
    } finally { connus.sauver(); connusEnCours = false; }
    if (n) console.log(`titres connus : ${n} affiches préparées`);
    return n;
  }
  const preparerTout = () => preparerKalyo().then(() => preparerConnus()).catch((e) => console.warn(`Kalyo : ${e.message}`));
  const ranger = () => surDisque.nettoyer().then((b) => { if (b) { etat.reserve = b; console.log(`réserve sur le disque : ${b.affiches} affiches, ${b.mo} Mo`); } });

  const minuteries = [];
  return {
    serveur, route, passage, etat, enAttente, enLigne, nouvellesVff, tendancesBougees, lireClasses, preparerKalyo, preparerConnus, surDisque, guide: guideTv,
    demarrer() {
      serveur.listen(PORT, "127.0.0.1", () => console.log(`affiches sur ${BASE}`));
      // Une demande à Torrentio toutes les 0,7 s au plus : à 4 par seconde, il refuse (429, le 27 décembre 2026).
      const torrentio = creerTorrentioDisque({ chemin: env.TORRENTIO_DISQUE || join(dirname(env.LISTE_DISQUE || join(homedir(), "x")), "torrentio.json"), horloge });
      menagerTorrentio({ ecartMs: 700, disque: torrentio });
      minuteries.push(setInterval(() => torrentio.sauver(), 5 * 60000));
      // Redémarrage (mise à jour) : les affiches en route finissent de partir, au plus 3 s, au lieu d'être coupées au milieu.
      process.once("SIGTERM", () => { torrentio.sauver(); serveur.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
      guideTv.demarrer();
      minuteries.push(setInterval(() => notesDisque.sauver(), 5 * 60000));
      minuteries.push(setInterval(() => vues.sauver(), 5 * 60000));
      ranger();
      lireClasses().catch((e) => console.warn(`titres classés : ${e.message}`));
      minuteries.push(setInterval(ranger, 3 * 3600000));
      setTimeout(preparerTout, 3 * 60000).unref();
      if (!cf) { console.warn("pas de publication : CLOUDFLARE_API_TOKEN ou D1_AFFICHES manquant"); return; }
      // Son adresse et la clé pour le Worker, dès le démarrage : sans lire la base (elle peut être bloquée pour la journée).
      if (env.SERVEUR_URL && env.RELAIS_KEY) {
        cf.mettreAJourCode([{ type: "plain_text", name: "SERVEUR", text: env.SERVEUR_URL }, { type: "secret_text", name: "RELAIS_KEY", text: env.RELAIS_KEY }])
          .then(() => { etat.liaisonsPosees = true; console.log(`Worker relié : ${env.SERVEUR_URL}`); })
          .catch((e) => console.error(`liaison du Worker : ${e.message}`));
      }
      // Un passage tout de suite (sans attendre 3 minutes) : la première publication remet les fichiers à leur place.
      preparer().then(() => cf.signaler("serveur")).then(() => passage())
        .then(() => tendancesBougees({ tout: true }))
        .then((n) => { if (n) return passage(); })
        .catch((e) => console.error(`base : ${e.message}`));
      // Toutes les 5 minutes (la machine GitHub attend 15 minutes sans signe) : chaque signe est une écriture en base.
      minuteries.push(setInterval(() => cf.signaler("serveur").catch(() => {}), 5 * 60000));
      // Toutes les 3 minutes ce qui attend, et la file un tour sur cinq. Une fois par jour après 4 h 17 UTC (la photo des
      // tendances est prise à 4 h) : tout, pour les N° et statuts du jour ; retenté au tour suivant si occupé.
      // Démarré dans la journée (mise à jour, redémarrage) : la nuit est déjà faite (par lui, ou par la machine GitHub).
      const d0 = new Date(horloge());
      let tour = 0, derniereNuit = d0.getUTCHours() * 60 + d0.getUTCMinutes() >= 4 * 60 + 17 ? d0.toISOString().slice(0, 10) : "";
      minuteries.push(setInterval(async () => {
        tour++;
        const d = new Date(horloge()), jour = d.toISOString().slice(0, 10);
        const nuit = derniereNuit !== jour && (d.getUTCHours() > 4 || (d.getUTCHours() === 4 && d.getUTCMinutes() >= 17));
        if (nuit && !occupe) {
          derniereNuit = jour;
          // Avant de tout redessiner : combien de ces affiches ont été demandées cette semaine.
          if (enLigne.connu) console.log(`vues : ${JSON.stringify(vues.bilan(enLigne.connu))}`);
          await passage({ tout: true });
          preparerTout();
        }
        // La file ne se remplit que si le serveur n'a pas répondu au Worker : un tour sur cinq suffit (15 minutes). Les
        // films passés en VFF et les N° de tendances décalés dans la journée aussi.
        else {
          if (tour % 5 === 0 && !occupe) {
            await nouvellesVff().catch((e) => console.warn(`nouvelles VFF : ${e.message}`));
            await tendancesBougees().catch((e) => console.warn(`tendances bougées : ${e.message}`));
          }
          if (enAttente.size || tour % 5 === 0) await passage();
        }
      }, 3 * 60000));
    },
    arreter() { for (const m of minuteries) clearInterval(m); guideTv.arreter(); serveur.close(); },
  };
}

// Lancé directement (node serveur.js), pas importé (tests).
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) creerServeur().demarrer();
