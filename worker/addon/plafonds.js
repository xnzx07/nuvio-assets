/** Les plafonds du jour : combien de lectures de sources sont encore permises. */
import { HEURE_PARIS, parisToday } from "./saisons.js";


/**
 * Plafonds du jour, comptés dans la base D1 (table sf_budget) : StreamFusion 300 demandes (SF_PLAFOND), Lumio 50
 * (LUMIO_PLAFOND), photo de 4 h comprise. Ce sont des demandes au compte AllDebrid de la personne : jamais plus, quoi
 * qu'il arrive (au-delà, Torrentio jusqu'au lendemain). reserver(env, source, n, origine) : combien des n demandes
 * tiennent encore aujourd'hui (et les compte). Sans base : aucune.
 * Plafond atteint : retenu jusqu'au lendemain (dans l'instance et chez Cloudflare), plus rien n'est demandé à la base.
 * Avant, chaque affiche refusée y écrivait encore deux lignes (2 875 refus le 27 octobre). Le plafond fait partie de
 * la clé : le monter (secret) sert tout de suite.
 * Compté aussi par origine, pour savoir où part le plafond : lignes « jour:photo », « jour:affiches », « jour:rangees »
 * et « jour:refus » (demandes au-delà du plafond) ; « lumio:jour… » pour Lumio.
 * Une part réservée à la photo des tendances (60 % de Lumio, 40 % de StreamFusion) : elle passe à 4 h UTC, et son avis
 * sert aux N° et aux affiches de tout le monde. Le 28 octobre, les rangées de minuit avaient tout pris avant elle.
 * Réservée jusqu'à 7 h à Paris (4 h UTC plus une marge, été comme hiver) : ce qu'elle n'a pas pris sert ensuite au reste.
 */
const RESERVE_PHOTO_JUSQUA = 7;
const reservePhotoTenue = () => Number(HEURE_PARIS.format(new Date(Date.now()))) < RESERVE_PHOTO_JUSQUA;
// sansvf : les films examinés chaque nuit pour la liste « SANS VF » (avisSansVf), une ou deux demandes par film, à part
// des plafonds des rangées et des affiches.
// vfq : les tournées des films « VFQ possible » (tourneeVfq, la nuit et toutes les 3 h le jour), à part elles aussi.
export const PLAFONDS = { sf: ["SF_PLAFOND", 300, "", 0.4], lumio: ["LUMIO_PLAFOND", 50, "lumio:", 0.6], sansvf: ["SANSVF_PLAFOND", 15, "sansvf:", 0],
  vfq: ["VFQ_PLAFOND", 40, "vfq:", 0], veille: ["VEILLE_PLAFOND", 80, "veille:", 0],
  // episodes : le prochain épisode d'une série qui sort dans les 3 jours (fiche), voir episodeEnAvance.
  episodes: ["EPISODES_PLAFOND", 12, "episodes:", 0] };
const plafondsAtteints = new Set();
const plafondCache = (cle) => new Request(`https://avis.cache/plafond/${cle}`);
export const GARDE_RELECTURES = 0.25;   // part de chaque plafond du jour gardée aux titres déjà vus sans VF (avisDuJour)
const GARDE_JUSQUA = 20;          // jusqu'à 20 h à Paris ; ensuite, tout le reste du jour à qui le demande
const reserveRelecturesTenue = () => Number(HEURE_PARIS.format(new Date(Date.now()))) < GARDE_JUSQUA;
let budgetPret = null;
export let erreurPlafond = null;   // la dernière erreur du compteur (trace des tournées)
export async function reserver(env, source, n, origine = "affiches", garde = 0) {
  if (!env.LIENS || !(n > 0)) return 0;
  if (!PLAFONDS[source]) { erreurPlafond = `plafond inconnu : ${source}`; return 0; }
  const [variable, defaut, prefixe, partPhoto] = PLAFONDS[source];
  const total = Number(env[variable]) > 0 ? Number(env[variable]) : defaut;
  const base = origine === "photo" || !reservePhotoTenue() ? total : total - Math.floor(total * partPhoto);
  // garde : la part laissée aux relectures (titres vus sans VF), que les titres jamais lus ne peuvent pas prendre ; prise
  // sur ce qui reste après la photo, et rendue le soir (GARDE_JUSQUA) pour ne rien perdre de la journée.
  const plafond = garde && reserveRelecturesTenue() ? base - Math.floor(base * garde) : base;
  const jour = prefixe + parisToday(), atteint = `${jour}/${plafond}`;
  if (plafondsAtteints.has(atteint)) { erreurPlafond = `${atteint} déjà atteint ici`; return 0; }
  if (await caches.default.match(plafondCache(atteint)).catch(() => null)) { plafondsAtteints.add(atteint); return 0; }
  let accorde = 0;
  try {
    await (budgetPret = budgetPret || env.LIENS.prepare("CREATE TABLE IF NOT EXISTS sf_budget (j TEXT PRIMARY KEY, n INTEGER NOT NULL)").run()
      .catch((e) => { budgetPret = null; throw e; }));
    const prendre = async (k) => !!(await env.LIENS.prepare("INSERT INTO sf_budget (j, n) VALUES (?1, ?2) ON CONFLICT(j) DO UPDATE SET n = n + ?2 WHERE n + ?2 <= ?3 RETURNING n")
      .bind(jour, k, plafond).first());
    const voulu = Math.min(n, plafond);
    if (await prendre(voulu)) accorde = voulu;
    else {
      // Pas toutes : ce qui reste du jour.
      const r = await env.LIENS.prepare("SELECT n FROM sf_budget WHERE j = ?1").bind(jour).first();
      const libre = Math.min(voulu, plafond - ((r && r.n) || 0));
      if (libre > 0 && await prendre(libre)) accorde = libre;
    }
  } catch (e) { console.warn(`plafond ${source} : ${e && e.message}`); erreurPlafond = `${source} : ${e && e.message}`;
    // La tournée de la veille lit quand même quelques titres si D1 refuse d'écrire (quota du jour dépassé, le 30 novembre
    // 2026) : 5 au plus par passage, une fois par heure, bien en dessous de la limite de magnets d'AllDebrid.
    return source === "veille" && /row write limit/i.test(String(e && e.message)) ? Math.min(n, 5) : 0; }
  const compter = (ligne, k) => env.LIENS.prepare("INSERT INTO sf_budget (j, n) VALUES (?1, ?2) ON CONFLICT(j) DO UPDATE SET n = n + ?2")
    .bind(`${jour}:${ligne}`, k).run().catch((e) => console.warn(`compte ${source} : ${e && e.message}`));
  if (accorde) await compter(origine, accorde);
  if (accorde < n) {
    await compter("refus", n - accorde);
    plafondsAtteints.add(atteint);
    await caches.default.put(plafondCache(atteint), new Response("1", { headers: { "Cache-Control": "public, max-age=86400" } })).catch(() => {});
  }
  return accorde;
}

/** Pour les tests : oublie ce qui est gardé en mémoire ici. */
export const oublierPlafonds = () => { plafondsAtteints.clear(); budgetPret = null; };
