/**
 * Ce qu'une affiche montre, d'après les faits du titre et les réglages de la régie (lib/lien-affiches.js),
 * sans rien dessiner. Le titre ne doit jamais être caché : on ne pose le bas (logo + ligne) que sur une
 * image sans texte, et seulement si on a le logo pour remettre le titre. Sinon, l'affiche normale avec
 * les éléments du haut.
 */
import { createHash } from "node:crypto";
import { DEFAUT_REGLAGES, PALETTE } from "./lien-affiches.js";
import { etatSortie, suiteSerie, libelleSuite, saisonAVenir, vffApresVo, dispoChezSoi, releaseDates } from "./statut.js";
import { douteStudio } from "./studios-vff.js";
import { filmRecent, prochaineVff, vffEstimee } from "./qualite.js";
import { jourParis } from "./jour.js";
import { policePour } from "./polices.js";

// À changer quand le dessin change : l'ETag change avec, et Nuvio recharge les affiches.
export const DESIGN = "5";

// Genres TMDB en français, en version courte pour tenir sur la ligne (repris de worker/index.js).
export const SHORT_GENRES = {
  28: "Action", 12: "Aventure", 16: "Animation", 35: "Comédie", 80: "Crime", 99: "Documentaire",
  18: "Drame", 10751: "Famille", 14: "Fantastique", 36: "Histoire", 27: "Horreur", 10402: "Musique",
  9648: "Mystère", 10749: "Romance", 878: "SF", 10770: "Téléfilm", 53: "Thriller",
  10752: "Guerre", 37: "Western", 10759: "Action", 10762: "Enfants", 10763: "Actualité",
  10764: "Téléréalité", 10765: "SF", 10766: "Feuilleton", 10767: "Talk-show", 10768: "Guerre",
};
// Les mêmes, en entier (GENRE_NAMES de worker/index.js), pour le réglage « Genre complet ».
export const GENRES_COMPLETS = {
  28: "Action", 12: "Aventure", 16: "Animation", 35: "Comédie", 80: "Crime", 99: "Documentaire",
  18: "Drame", 10751: "Familial", 14: "Fantastique", 36: "Histoire", 27: "Horreur", 10402: "Musique",
  9648: "Mystère", 10749: "Romance", 878: "Science-fiction", 10770: "Téléfilm", 53: "Thriller",
  10752: "Guerre", 37: "Western", 10759: "Action & Aventure", 10762: "Enfants", 10763: "Actualité",
  10764: "Téléréalité", 10765: "SF & Fantastique", 10766: "Feuilleton", 10767: "Talk-show",
  10768: "Guerre & Politique",
};
const LIBELLES_STATUT = { bientot: "BIENTÔT", sansvf: "SANS VF", salle: "AU CINÉMA", nouveau: "NOUVEAU", saison: "NOUVELLE SAISON" };
const LIBELLES_LANGUE = { multi: "MULTI", vf: "VF", vostfr: "VOSTFR", vo: "VO" };
const MOIS = ["JANV.", "FÉVR.", "MARS", "AVR.", "MAI", "JUIN", "JUIL.", "AOÛT", "SEPT.", "OCT.", "NOV.", "DÉC."];
// Seul : « DÈS LE » (dispo chez soi, date sûre), « PRÉVU VERS LE » (estimée), « PRÉVU LE » (sortie annoncée, au cinéma
// ou ailleurs : « dès le » ferait croire qu'on pourra le voir chez soi). Sous « AU CINÉMA », « DÈS LE » se lirait « au
// cinéma dès le » : « DISPO LE ». Jamais « SORTIE LE », qui se lisait comme « déjà sorti ».
const DEBUTS = { dispo: "DÈS LE", cinema: "PRÉVU LE", sortie: "PRÉVU LE" };

const DEBUTS_COMPTE = { dispo: "DISPO", cinema: "SORT", sortie: "SORT" };
const jours = (de, a) => Math.round((Date.parse(a) - Date.parse(de)) / 86400000);

/** Compte à rebours : « AU CINÉMA DANS 57 JOURS », « DISPO DANS ENV. 35 JOURS », « AU CINÉMA DEMAIN ». */
function libelleCompte({ quoi, date, vers }, today) {
  const n = jours(today, date);
  const quand = n <= 0 ? "AUJOURD'HUI" : n === 1 ? "DEMAIN" : `DANS ${vers ? "ENV. " : ""}${n} JOURS`;
  return `${DEBUTS_COMPTE[quoi]} ${quand}`;
}

/** « AU CINÉMA LE 28 OCT. », « AU CINÉMA DANS 3 JOURS » (forme compte), « AU CINÉMA » (déjà en salle). */
function libelleCinema(date, today, compte) {
  if (!date) return LIBELLES_STATUT.salle;
  if (compte) return libelleCompte({ quoi: "cinema", date, vers: false }, today).replace(/^SORT /, "AU CINÉMA ");
  return libelleDate({ quoi: "cinema", date, vers: false }, today).replace(/^PRÉVU LE /, "AU CINÉMA LE ");
}

/** « DÈS LE 2 NOV. », « PRÉVU VERS LE 3 DÉC. », « PRÉVU LE 12 MARS 2027 » ; sous « AU CINÉMA » : « DISPO LE 2 NOV. ». */
function libelleDate({ quoi, date, vers }, today, sousSalle) {
  const jour = `${Number(date.slice(8, 10))} ${MOIS[Number(date.slice(5, 7)) - 1]}`;
  const base = sousSalle ? "DISPO LE" : vers ? "PRÉVU LE" : DEBUTS[quoi];
  const debut = vers ? base.replace(/ LE$/, " VERS LE") : base;
  return `${debut} ${jour}${date.slice(0, 4) === today.slice(0, 4) ? "" : " " + date.slice(0, 4)}`;
}

const virgule = (s) => s.replace(".", ",");
// Le jour à Paris : « DEMAIN » devient « AUJOURD'HUI » à minuit à Paris, pas à minuit UTC.
const aujourdhui = () => jourParis();

/** La note et sa source (« imdb », ou « tmdb » choisie ou en repli), ou null. */
function note(facts, imdbRating, source) {
  if (imdbRating && source !== "tmdb") return { valeur: virgule(imdbRating), source: "imdb" };
  if (facts.vote && facts.vote.count > 0 && facts.vote.average > 0) return { valeur: virgule(facts.vote.average.toFixed(1)), source: "tmdb" };
  return null;
}

// Notes des autres sites : écriture, et valeur ramenée sur 10 (pour la couleur selon la note).
const AUTRES_NOTES = {
  rt: (v) => ({ v: `${Math.round(v)} %`, n: Math.round(v) / 10 }),
  mc: (v) => ({ v: String(Math.round(v)), n: Math.round(v) / 10 }),
  lb: (v) => ({ v: virgule(v.toFixed(1)), n: Math.round(v * 20) / 10 }),
  mal: (v) => ({ v: virgule(v.toFixed(2)), n: Math.round(v * 10) / 10 }),
};
const SITES = ["rt", "mc", "lb", "mal"];

/**
 * Chaque note trouvée pour un titre, cochée ou pas (Kalyo, « détail des notes ») : { s, v (telle que le site la donne,
 * « 94 % », « 4,1 »), n (sur 10) }, IMDb et TMDB d'abord.
 */
export function toutesLesNotes(facts, imdbRating, notes) {
  const tmdb = note(facts, null, "tmdb");
  const sur10 = (s, v) => ({ s, v, n: Number(v.replace(",", ".")) });
  return [
    ...(imdbRating ? [sur10("imdb", virgule(imdbRating))] : []),
    ...(tmdb ? [sur10("tmdb", tmdb.valeur)] : []),
    ...(notes ? SITES.filter((k) => notes[k]).map((k) => ({ s: k, ...AUTRES_NOTES[k](notes[k]) })) : []),
  ];
}

/**
 * Les notes d'un titre selon les réglages : la principale (`n`), les autres côte à côte (`autres`, { s, v, n } ramenées
 * sur 10 dans `n`) et, réglage « La moyenne », la seule note à montrer (`moyenne`, même forme ; une seule note : elle-même).
 * `visibles` faux : aucune. Le dessin (posterContent) et la note de Kalyo (api/note.js) passent par ici.
 */
export function notesDuTitre(facts, imdbRating, notes, r, visibles = true) {
  const n = visibles && r.note.principale ? note(facts, imdbRating, r.note.source) : null;
  const servent = visibles && (r.note.style !== "grand" || r.note.moyenne);
  // IMDb et TMDB ensemble : l'autre en premier des autres notes (pas deux fois la même : sans note IMDb, la principale
  // est déjà celle de TMDB).
  const autre = servent && n && r.note.deux ? note(facts, n.source === "imdb" ? null : imdbRating, n.source === "imdb" ? "tmdb" : "imdb") : null;
  const autres = [
    ...(autre && autre.source !== n.source ? [{ s: autre.source, v: autre.valeur, n: Number(autre.valeur.replace(",", ".")) }] : []),
    ...(servent && notes ? SITES.filter((k) => r.note[k] && notes[k]).map((k) => ({ s: k, ...AUTRES_NOTES[k](notes[k]) })) : []),
  ];
  // Moyenne : une seule note, celle de toutes les notes choisies qu'on a (ramenées sur 10) ; une seule : elle-même.
  const valeurs = [...(n ? [Number(n.valeur.replace(",", "."))] : []), ...autres.map((x) => x.n)];
  let moyenne = null;
  if (r.note.moyenne && valeurs.length >= 2) {
    const m = Math.round((valeurs.reduce((a, b) => a + b, 0) / valeurs.length) * 10) / 10;
    moyenne = { v: virgule(m.toFixed(1)), s: "moy", n: m };
  } else if (r.note.moyenne && !n && autres.length === 1) moyenne = { ...autres[0] };
  return { n, autres, moyenne };
}

/**
 * Les saisons déjà sorties : datées d'aujourd'hui au plus tard, ou pas après celle du dernier épisode diffusé. TMDB liste
 * aussi les saisons seulement annoncées (One Piece : une saison 3 sans date). Sans la liste des saisons : le compte connu.
 */
function saisonsSorties(facts, today) {
  const liste = (facts.seasons || []).filter((s) => s.season_number >= 1);
  if (!liste.length) return facts.seasonsCount;
  return liste.filter((s) => (s.air_date && s.air_date <= today) || s.season_number <= facts.lastSeason).length;
}

/**
 * La saison à venir (lib/statut.js) en clair ; `annee` : { saison, annee, date? } connue ailleurs que chez TMDB (date :
 * AAAA-MM-JJ ou AAAA-MM annoncée dans la presse, d'après l'addon).
 */
function libelleAVenir(a, annee, today) {
  if (!a) return null;
  const debut = `SAISON ${a.saison}`;
  const meme = annee && annee.saison === a.saison ? annee : null;
  const jour = a.date || (meme && /^\d{4}-\d{2}-\d{2}$/.test(meme.date || "") && meme.date > today ? meme.date : null);
  // La date dès qu'on la connaît, à moins de 60 jours aussi (Emily in Paris, saison 6 le 24 déc. : « BIENTÔT » seulement
  // sans date, comme l'Agenda de Kalyo, qui la donne).
  if (jour) return `${debut} LE ${jourMois(jour, today)}`;
  if (meme && /^\d{4}-\d{2}$/.test(meme.date || "") && meme.date >= today.slice(0, 7)) {
    const an = meme.date.slice(0, 4);
    return `${debut} EN ${MOIS[Number(meme.date.slice(5, 7)) - 1]}${an === today.slice(0, 4) ? "" : ` ${an}`}`;
  }
  const connue = meme && meme.annee >= today.slice(0, 4);
  return connue ? `${debut} EN ${annee.annee}` : `${debut} ANNONCÉE`;
}

/** « 2 h 46 », « 45 min » (film) ; « 3 saisons », « 1 saison » (série) ; null si inconnu. */
function dureeDe(facts, today) {
  if (facts.type === "series") {
    const n = saisonsSorties(facts, today);
    return n ? `${n} saison${n > 1 ? "s" : ""}` : null;
  }
  const m = facts.runtime;
  if (!m) return null;
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}

/**
 * Le logo du titre dans la langue choisie, avec repli : français puis anglais (par défaut, comme avant),
 * anglais puis français, ou langue d'origine puis français puis anglais. Sans logos par langue : le logo connu.
 */
function logoDe(facts, langue) {
  const l = facts.logos;
  if (!l) return facts.logo || null;
  // En dernier, le logo d'une autre langue (ni français ni anglais) : mieux qu'une affiche sans titre ni infos.
  const ordre = { fr: ["fr", "en", "autre"], en: ["en", "fr", "autre"], vo: ["vo", "fr", "en", "autre"] }[langue] || ["fr", "en", "autre"];
  for (const k of ordre) if (l[k]) return l[k];
  return null;
}

/** La qualité à montrer : { extra } (« 4K + DV/HDR » ou « 4K seul »), ou { label, extra, atmos } (« tout »), ou null. */
function qualiteDe(quality, montrer) {
  if (!quality) return null;
  if (montrer !== "tout") return quality.uhd ? { extra: montrer === "4k" ? null : quality.extra || null } : null;
  const label = quality.uhd ? "4K" : quality.fhd ? "1080p" : null;
  if (!label) return null;
  const extra = quality.uhd ? (quality.extra === "DV" ? "DV" : quality.hdr10p ? "HDR10+" : quality.extra || null) : null;
  return { label, extra, atmos: !!quality.atmos };
}


/** Contenu d'une affiche, ou null si le titre n'a aucune image pour cette forme. */
/** « 16 JANV. », avec l'année si ce n'est pas celle d'aujourd'hui. */
const jourMois = (iso, today) => `${Number(iso.slice(8, 10))} ${MOIS[Number(iso.slice(5, 7)) - 1]}${iso.slice(0, 4) === today.slice(0, 4) ? "" : " " + iso.slice(0, 4)}`;
const ilYa = (today, n) => new Date(Date.parse(`${today}T12:00:00Z`) - n * 86400000).toISOString().slice(0, 10);

/** La VFF prouvée arrivée il y a moins de 7 jours (quality.vffDepuis, AAAA-MM-JJ). Film étranger. En abonnement en
 * France : le jour prouvé (sortie numérique française, ou fichier daté par les trackers, franche), jamais celui où on l'a
 * remarquée, et seulement plus de 7 jours après la date américaine (Assaut, en VO le 6 octobre 2026, en VF sur Prime Video
 * le 30 décembre). La même règle que la fiche (vffAbonnement, releaseNote). */
export function nouveauEnVff(facts, quality, today) {
  if (!quality || !quality.vff || quality.vf === false || !facts || facts.type === "series") return false;
  if (facts.originalLanguage === "fr" || !filmRecent(facts.releases, today)) return false;
  let d = quality.vffDepuis;
  if (facts.abonnementVf) {
    d = [releaseDates(facts.releases, [4], ["FR"]).sort()[0], quality.franche && quality.vffDepuis].filter((j) => j && j <= today).sort()[0];
    const { date, vers } = dispoChezSoi(facts.releases, facts.originalLanguage, facts.vod);
    if (!date || vers || !(ilYa(d || today, 7) > date)) return false;
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(d || "") && d <= today && d > ilYa(today, 7);
}

/**
 * La VFF prouvée par les noms des sources (quality.vff) avant sa date française : { date, vers } (la sortie numérique en
 * France annoncée, sinon l'estimation salle + 4 mois), ou null. Film étranger seulement, pas sur une plateforme en
 * France qui le double (la VFF y est déjà, à sa date).
 */
export function vffEnAvance(facts, quality, today) {
  if (!quality || !quality.vff || quality.vf === false || !facts || facts.type === "series") return null;
  // Un film récent seulement (sorti il y a moins d'un an), comme la fiche de l'addon : Les Visiteurs en Amérique (2001)
  // était « VFF EN AVANCE » le 13 novembre 2026, pour un passage à la télévision française annoncé le 20.
  if (facts.originalLanguage === "fr" || facts.abonnementVf || !filmRecent(facts.releases, today)) return null;
  // « En avance » seulement avant le jour où on l'attendait (la sortie numérique américaine), comme la fiche de l'addon
  // (worker/index.js, noteDeSortie) : Comment braquer une banque, VFF arrivée le 8 décembre, jour prévu, n'était pas en avance.
  const prevue = dispoChezSoi(facts.releases, facts.originalLanguage, facts.vod).date;
  // Sans arrivée observée (vffDepuis), l'ancien comportement : en avance tant que la date française n'est pas passée.
  if (/^\d{4}-\d{2}-\d{2}$/.test(quality.vffDepuis || "") && !(quality.vffDepuis < prevue)) return null;
  const le = prochaineVff(facts.releases || [], today);
  if (le) return { date: le, vers: false };
  const estimee = vffEstimee(facts.releases || [], today);
  return estimee ? { date: estimee, vers: true } : null;
}

export function posterContent(facts, { imdbRating, rank, quality, notes, saga, saison }, shape, r = DEFAUT_REGLAGES, today = aujourdhui()) {
  // La VFF des noms n'est pas crue pour un indépendant avant sa date française (lib/studios-vff.js, comme l'addon).
  if (facts.type !== "series") quality = douteStudio(quality, vffApresVo(facts.releases || [], today), { langue: facts.originalLanguage, abonnement: facts.abonnementVf, societes: facts.societes });
  const paysage = shape === "landscape";
  // Image : sans texte + notre logo (défaut) ; en portrait, l'affiche officielle (avec son texte, sans logo) ou
  // l'image du film recadrée (fond sans texte, avec logo).
  const source = r.titre.on && !paysage ? r.image.source : "sanstexte";
  const normale = paysage ? facts.backdrop : facts.poster;
  let image, full, logo = null, titreTexte = null, titreInter = false;
  // Aucune affiche sans texte : la vraie affiche française (facts.affiche, api/affiche.js), son titre déjà dessus. Pas de
  // logo ; la ligne du bas a sa propre barre, sous l'affiche (lib/dessin.js).
  const vraieAffiche = source === "sanstexte" && !paysage && r.titre.on && !facts.textlessPoster && !!facts.affiche;
  if (source === "officielle" || vraieAffiche) {
    image = vraieAffiche ? facts.affiche : normale || null;
    full = !!image;
  } else {
    // Ni affiche sans texte, ni affiche française : le fond sans texte recadré en portrait.
    const parLeFond = source === "fond" || (!paysage && !facts.textlessPoster && !!facts.textlessBackdrop);
    const sansTexte = paysage || parLeFond ? facts.textlessBackdrop : facts.textlessPoster;
    logo = r.titre.on ? logoDe(facts, r.titre.langue) : null;
    // Aucun logo chez TMDB, dans aucune langue (EB) : le titre est écrit en texte à sa place, jamais une image sans nom.
    // Seulement s'il est écrivable (lib/polices.js) : un titre japonais, ou avec un émoji, garde l'image d'origine
    // plutôt que des carrés vides ; une lettre absente de la police choisie (Ş, cyrillique) : tout le titre en Inter.
    const police = r.titre.on && !logo && sansTexte && facts.titre ? policePour(facts.titre, r.texte.police || "inter") : null;
    if (police) { titreTexte = facts.titre.normalize("NFC"); titreInter = police !== (r.texte.police || "inter"); }
    full = !!(r.titre.on && sansTexte && (logo || titreTexte));
    image = full ? sansTexte : normale || null;
    if (!full) logo = null;
  }
  // Film annoncé que TMDB connaît sans aucune image (Gladiator III, Top Gun 3) : une carte « annoncée », le titre écrit
  // (s'il est écrivable) sur le fond de sa saga, sinon sur un fond uni, plutôt qu'une carte vide dans Nuvio.
  let fondUni = false, fondSaga = false;
  if (!image && !facts.poster && !facts.backdrop && r.titre.on && facts.titre) {
    const police = policePour(facts.titre, r.texte.police || "inter");
    if (police) {
      full = true; logo = null; titreTexte = facts.titre.normalize("NFC"); titreInter = police !== (r.texte.police || "inter");
      if (facts.fondSaga) { image = facts.fondSaga; fondSaga = true; } else fondUni = true;
    }
  }
  // Paysage sans aucune image de fond (ni chez TMDB, ni dans sa bande-annonce : api/affiche.js, lib/fondVideo.js) :
  // l'affiche portrait, floutée en fond et nette contre le bord droit, plutôt qu'aucune affiche maison.
  let fondAffiche = false;
  if (!image && !fondUni && paysage && (facts.textlessPoster || facts.poster)) {
    image = facts.textlessPoster || facts.poster; fondAffiche = true;
    if (!logo && r.titre.on) logo = logoDe(facts, r.titre.langue);
    const police = r.titre.on && !logo && facts.titre ? policePour(facts.titre, r.texte.police || "inter") : null;
    if (police) { titreTexte = facts.titre.normalize("NFC"); titreInter = police !== (r.texte.police || "inter"); }
    full = !!(r.titre.on && (logo || titreTexte));
    // L'affiche officielle porte déjà son titre : rien d'écrit par-dessus.
    if (image === facts.poster && image !== facts.textlessPoster) { logo = null; titreTexte = null; }
  }
  if (!image && !fondUni) return null;
  // Pas sorti = pas encore chez soi en VF, comme les rangées de l'addon (au cinéma compris).
  // Les sources lues avec la qualité (VF ou pas) décident pour un titre récent ; sinon, les dates.
  const { sorti, statut, quand, cinema, saison: saisonProchaine } = etatSortie(facts, today, quality ? { vf: quality.vf, sources: quality.sources, vff: !!quality.vff } : null);
  const pasSorti = !sorti;
  const plateforme = r.plateforme.on && facts.provider ? facts.provider.logo : null;
  const line = {};
  if (full) {
    const genres = r.genre.forme === "complet" ? GENRES_COMPLETS : SHORT_GENRES;
    if (r.genre.on && genres[facts.genreIds[0]]) line.genre = genres[facts.genreIds[0]];
    const notesVisibles = r.note.on && !(r.sortie.cacherNote && pasSorti);
    const { n, autres, moyenne } = notesDuTitre(facts, imdbRating, notes, r, notesVisibles);
    if (n) line.note = n.valeur;
    // La source n'est écrite que pour le badge (« IMDb 8,4 ») : les autres affiches gardent leur ETag.
    if (n && r.note.style === "badge") line.source = n.source;
    if (n && r.note.couleur !== "non") line.noteN = Number(n.valeur.replace(",", "."));
    if (moyenne) {
      line.note = moyenne.v;
      if (r.note.style === "badge") line.source = moyenne.s;
      if (r.note.couleur !== "non") line.noteN = moyenne.n;
    } else if (autres.length && r.note.style !== "grand") line.notes = autres;
    if (r.annee.on && facts.year) line.annee = facts.year;
    const pourCeType = r.duree.pour !== (facts.type === "series" ? "films" : "series");
    const duree = r.duree.on && pourCeType ? dureeDe(facts, today) : null;
    if (duree) line.duree = duree;
    if (r.age.on && facts.age) line.age = facts.age;
    if (plateforme && r.plateforme.place === "ligne") line.plateforme = plateforme;
    if (Object.keys(line).length && r.ligne.ordre !== "gna") line.ordre = r.ligne.ordre;
  }
  // Pas encore sorti : la date quand on la connaît, plutôt que « Bientôt » ou « En salle ».
  // Au cinéma en France, en ce moment ou bientôt (« AU CINÉMA », « AU CINÉMA LE 28 OCT. »), et en petit dessous la date
  // où on pourra le voir chez soi (celle qui range « Bientôt dispo »).
  // Pas encore sorti : la date (« DÈS LE 4 NOV. ») quand on la connaît, sinon « BIENTÔT ».
  const dateDe = (q, sousSalle) => (r.statut.forme === "compte" ? libelleCompte(q, today) : libelleDate(q, today, sousSalle));
  let libelle = null, libelle2 = null;
  if (r.statut.on && statut) {
    if (statut === "salle") { libelle = libelleCinema(cinema, today, r.statut.forme === "compte"); if (quand) libelle2 = dateDe(quand, true); }
    // Série déjà là, sa nouvelle saison commence bientôt : « SAISON 3 BIENTÔT » (une nouvelle série : « BIENTÔT »).
    else if (statut === "prochaine") libelle = facts.nextEpisode && facts.nextEpisode > today ? `SAISON ${saisonProchaine} LE ${jourMois(facts.nextEpisode, today)}` : `SAISON ${saisonProchaine} BIENTÔT`;
    else libelle = quand ? dateDe(quand) : LIBELLES_STATUT[statut];
  }
  // Série : « NOUVEL ÉPISODE » (un épisode sorti il y a moins de 7 jours), puis « TERMINÉE » ou « ANNULÉE », si rien
  // de plus fort à dire (priorités : lib/statut.js).
  const suite = suiteSerie(facts, today);
  if (r.statut.on && !libelle) libelle = libelleSuite(suite, r.statut);
  // En dernier, la saison à venir d'une série déjà là : « SAISON 3 LE 12 MARS », « EN 2027 » ou « ANNONCÉE ».
  if (r.statut.on && !libelle && !pasSorti) {
    libelle = libelleAVenir(saisonAVenir(facts, today), facts.anneeSaison, today);
    // En portrait, une date avec son année passerait sous le badge de qualité : sur deux lignes.
    const long = !paysage && libelle && libelle.length > 19 && /^(SAISON \d+) ((?:LE|EN) .+)$/.exec(libelle);
    if (long) [libelle, libelle2] = [long[1], long[2]];
  }
  if (r.statut.on && statut === "prochaine" && !paysage && libelle && libelle.length > 19) {
    const long = /^(SAISON \d+) (LE .+)$/.exec(libelle);
    if (long) [libelle, libelle2] = [long[1], long[2]];
  }
  // Le doute : VFF ou VFQ, les noms et les dates ne le disent pas (lib/qualite.js, avecDatesVff). Dessous, la date de la
  // sortie numérique française annoncée : la VFF arrive avec elle.
  // En abonnement sur une plateforme en France qui le double : la VFF, jamais le doute, même d'après une réponse des
  // sources gardée d'avant son arrivée chez TMDB (My Best Friend sur Netflix, coupé en deux le 4 novembre 2026).
  const vfqPossible = !!(quality && quality.vfqPossible) && !facts.abonnementVf;
  if (vfqPossible && r.statut.on) {
    libelle = "VFQ POSSIBLE";
    const le = quality.vffLe;
    // vffVers : une estimation (salle en France + 4 mois, la chronologie des médias), pas une date annoncée.
    libelle2 = le ? `VFF ${quality.vffVers ? "VERS LE" : "LE"} ${jourMois(le, today)}` : null;
  }
  // La VFF prouvée par les noms des sources (TRUEFRENCH, VFF, VF2…) : « NOUVEAU EN VFF » les 7 jours qui suivent son
  // arrivée (vffDepuis, vue par l'addon), puis « VFF EN AVANCE » tant que sa sortie numérique française (annoncée, sinon
  // la salle en France + 4 mois) n'est pas passée (Resident Evil, le 11 novembre 2026 : prévue le 16 janvier). Sans date
  // dessous : la personne la trouvait inutile. Pas pour un film français ; sur une plateforme qui le double, voir nouveauEnVff.
  if (r.statut.on && nouveauEnVff(facts, quality, today)) { libelle = "NOUVEAU EN VFF"; libelle2 = null; }
  else if (r.statut.on && vffEnAvance(facts, quality, today)) { libelle = "VFF EN AVANCE"; libelle2 = null; }
  // Regardable, mais seulement avec des sous-titres incrustés dans l'image, impossibles à enlever (quality.incruste) :
  // dit sous le statut, ou seul (La Gradiva, le 27 novembre 2026).
  if (r.statut.on && sorti && quality && quality.incruste) {
    if (!libelle) libelle = "SOUS-TITRES INCRUSTÉS";
    else if (!libelle2) libelle2 = "SOUS-TITRES INCRUSTÉS";
  }
  let place = r.tendance.on && rank >= 1 && rank <= 20 ? rank : null;
  // Bandeau en coin : il porte le statut ou le N° de tendance, qui ne sont alors plus écrits en haut.
  let bandeau = null;
  if (r.bandeau.on) {
    const texte = r.bandeau.porte === "tendance" ? (place ? `N°${place}` : null) : libelle;
    if (texte) {
      bandeau = { texte, coin: r.bandeau.coin };
      if (r.bandeau.porte === "tendance") place = null; else { libelle = null; libelle2 = null; }
    }
  }
  const b = r.haut, a = r.ambiance;
  const content = {
    shape,
    image,
    full,
    gris: r.sortie.nb && pasSorti,
    ...(vfqPossible && r.sortie.nb ? { moitie: true } : {}),
    logo,
    ...(full && titreTexte ? { titreTexte } : {}),
    ...(full && titreTexte && titreInter ? { titreInter: true } : {}),
    line: Object.keys(line).length ? line : null,
    statut: libelle,
    rank: place,
    quality: r.qualite.on ? qualiteDe(quality, r.qualite.montrer) : null,
    styles: {
      statut: r.statut.style, tendance: r.tendance.style, qualite: r.qualite.style, titre: r.titre.taille,
      note: r.note.style, texte: r.texte.taille, sep: r.texte.sep, haut: r.texte.haut,
      fondu: full && r.fondu.on && !vraieAffiche
        ? { couleur: r.fondu.couleur, force: r.fondu.force, ...(r.fondu.flou ? { flou: true } : {}), ...(r.fondu.hauteur !== "normal" ? { hauteur: r.fondu.hauteur } : {}) }
        : null,
      // Réglages ajoutés ensuite : écrits seulement hors défaut, pour ne pas changer l'ETag des affiches déjà vues.
      ...(r.titre.place !== "auto" ? { place: r.titre.place } : {}),
      ...(r.texte.police !== "inter" ? { police: r.texte.police } : {}),
      ...(r.titre.monte ? { monte: r.titre.monte } : {}),
      ...(r.titre.large !== 1 ? { large: r.titre.large } : {}),
      ...(r.note.couleur !== "non" ? { couleurNote: r.note.couleur } : {}),
      ...(r.ligne.barre !== "aucune" ? { barre: r.ligne.barre } : {}),
      ...(b.inverse ? { inverse: true } : {}),
      ...(b.style !== "auto" ? { badges: { style: b.style, forme: b.forme, opacite: b.opacite, couleur: b.couleur } } : {}),
      ...(a.voile !== "m" ? { voile: a.voile } : {}),
      ...(a.vignette ? { vignette: true } : {}),
      ...(a.accent !== "or" ? { accent: a.accent } : {}),
    },
  };
  // Régie v3 : styles hors défaut seulement (couleurs du nuancier, retouches, textes, coins).
  const st = content.styles, t = r.texte, img = r.image;
  if (a.accentC) st.accentC = PALETTE[a.accentC];
  if (t.couleur) st.texteC = PALETTE[t.couleur];
  if (st.badges && b.style === "plein" && b.fond) st.badges = { ...st.badges, fond: PALETTE[b.fond] };
  if (st.fondu && r.fondu.teinte) st.fondu = { ...st.fondu, teinte: PALETTE[r.fondu.teinte] };
  // Fondu réglé finement (curseurs) : force et hauteur exactes, à la place des crans.
  if (st.fondu && r.fondu.opacite > 0) st.fondu = { ...st.fondu, opacite: r.fondu.opacite };
  if (st.fondu && r.fondu.taille > 0) st.fondu = { ...st.fondu, taille: r.fondu.taille };
  const retouche = {
    ...(img.lum !== 1 ? { lum: img.lum } : {}), ...(img.contraste !== 1 ? { contraste: img.contraste } : {}), ...(img.satur !== 1 ? { satur: img.satur } : {}),
    ...(img.filtre !== "aucun" ? { filtre: img.filtre } : {}), ...(img.grain ? { grain: true } : {}),
  };
  if (Object.keys(retouche).length) st.retouche = retouche;
  if (img.cadre !== "aucun") st.cadre = img.cadre === "blanc" ? "#ffffff" : img.cadre === "or" ? "#f5c518" : PALETTE[img.cadreC] || "#ffffff";
  if (t.casse !== "normal") st.casse = t.casse;
  if (t.espace !== "normal") st.espace = t.espace;
  if (t.ombre !== "normale") st.ombre = t.ombre;
  if (full && logo && r.titre.effet !== "aucun") st.effet = r.titre.effet;
  if (b.coinStatut !== "auto" || b.coinQualite !== "auto") st.coins = { statut: b.coinStatut, qualite: b.coinQualite };
  if (vraieAffiche && r.fondu.on && r.fondu.teinte) st.teinteBarre = PALETTE[r.fondu.teinte];
  // Petite ligne sous la ligne du bas : réalisateur (ou créateurs), accroche, ou studio.
  if (full && r.infos.ligne2 !== "aucune") {
    const l2 = r.infos.ligne2 === "realisateur" ? (facts.director ? (facts.type === "series" ? "Créée par " : "Un film de ") + facts.director : null)
      : r.infos.ligne2 === "accroche" ? facts.tagline : facts.studio;
    // Vérifiée comme le titre : pas écrivable (studio japonais, émoji…), pas de petite ligne ; une lettre absente de
    // la police choisie, toute la ligne en Inter.
    const police = l2 ? policePour(l2, r.texte.police || "inter") : null;
    if (police) {
      content.line2 = l2.normalize("NFC");
      if (police !== (r.texte.police || "inter")) content.ligne2Inter = true;
    }
  }
  // Badge « Incontournable » : très bien noté (IMDb 8,0 ou plus, sinon TMDB) et très vu (3 000 votes TMDB ou plus).
  const noteCulte = Number(imdbRating || (facts.vote && facts.vote.average) || 0);
  if (r.infos.culte && noteCulte >= 8 && facts.vote && facts.vote.count >= 3000) content.culte = true;
  // Rang dans la saga (réglage Saga, lib/saga.js) : { n, t }, « SAGA · 3/5 ».
  if (r.infos.saga && saga) content.saga = { n: saga.n, t: saga.t };
  // Habillage de la saison (réglage Saison, lib/saison.js) : la fête, pour un film de la rangée « Spécial … ».
  if (r.saison.on && saison) content.saison = saison;
  // Clés ajoutées seulement quand elles servent (même raison : l'ETag des autres affiches ne bouge pas).
  // Langue des sources (réglage Langue), sous la qualité ; rien sans sources lues.
  if (r.langue.on && quality && LIBELLES_LANGUE[quality.langue]) content.langue = LIBELLES_LANGUE[quality.langue];
  // Avancement de la saison en cours (réglage Avancement) : pas pour une série pas encore sortie en VF.
  if (r.statut.on && r.statut.avance && suite.avance && !pasSorti) content.avance = suite.avance;
  if (bandeau) content.bandeau = bandeau;
  if (libelle && libelle2) content.statut2 = libelle2;
  if (plateforme && r.plateforme.place === "coin") content.coin = plateforme;
  if (!paysage && full && image && image === facts.textlessBackdrop && source !== "officielle" && !vraieAffiche) {
    content.fondLarge = true;
    // Pris faute d'affiche : la photo est moins recadrée. Choisi dans les réglages (« image du film ») : plein cadre.
    if (source === "sanstexte") content.photoHaute = true;
  }
  if (vraieAffiche) content.vraieAffiche = true;
  if (fondUni) content.fondUni = true;
  if (fondAffiche) content.fondAffiche = true;
  if (fondSaga && !paysage) content.fondLarge = true;
  return content;
}

/** Empreinte du contenu (et du dessin) : sert d'ETag. */
export function contentKey(content) {
  return createHash("sha1").update(DESIGN + JSON.stringify(content)).digest("hex");
}
