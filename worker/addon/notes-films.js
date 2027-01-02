/** La note d'un film sur sa carte et sa fiche (dispo, VFF, VFQ, cinéma). */
import { addDays } from "./saisons.js";
import { shortDate } from "./notes-series.js";
import { releaseDates, dispoChezSoi, vffApresVo } from "./sorties.js";
import { plusTot } from "./avis.js";


/**
 * Film récent : première vraie sortie (salle, numérique, télé) il y a moins d'un an. Les sources ne jugent que
 * ceux-là, comme sur les affiches : un vieux film qui ressort au cinéma (Les Diables, 1971) a de la VF, mais
 * reste une ressortie. Comme les affiches aussi (estVieux) : récent s'il sort pour la première fois au cinéma en
 * France, même sorti ailleurs depuis plus d'un an (3670 : en Corée il y a 14 mois), sauf vraie reprise (plus de 2 ans).
 */
export function filmRecent(releases, today) {
  const d = releaseDates(releases || [], [2, 3, 4, 5, 6])[0];
  if (!d || d >= addDays(today, -365)) return true;
  return d >= addDays(today, -730) && releaseDates(releases, [2, 3], ["FR"]).some((x) => x > today);
}

/**
 * Quand le film sera visible chez soi en VF (dispoChezSoi : le calendrier américain), comme l'affiche :
 *   « Dispo le 17 nov. »          date annoncée, à venir (même si les sources n'ont encore que la VO : le fichier
 *                                 américain n'est pas sorti, on ne dit pas « Pas encore en VF »)
 *   « Dispo vers le 3 déc. »      pas de date annoncée : estimation (salle + la fenêtre du distributeur américain,
 *                                 sans le nommer)
 *   « Dispo le 8 déc. · VF pas encore confirmée »   le jour même, sources sans VF
 *   « Dispo depuis le 9 oct. »    date passée depuis moins de 60 jours
 *   « Aucune date »               date passée, sources sans VF (Buddy) : on ne sait pas quand la VF viendra ; sauf
 *                                 si la France le dit (vffApresVo : « Dispo vers le 14 févr. », Malfaisante)
 *   « Déjà dispo »                en VF avant la date (sources VF, ou plateforme en France quand on n'a pas lu les sources)
 *   « Dispo en VFF depuis le 11 nov. »   la VFF prouvée par les noms des sources (vff : TRUEFRENCH, VFF, VF2…), vue
 *                                 arriver ce jour-là (vffDepuis : l'avis d'avant disait autre chose), depuis moins de
 *                                 60 jours ; « · en avance » arrivée avant la sortie numérique américaine. AppTV range le film
 *                                 à ce jour-là dans l'Agenda.
 *   « Déjà dispo en VFF »         la même VFF avant sa date française (vffApresVo), arrivée jamais observée : aucune
 *                                 date ; « · en avance » tant que la sortie numérique américaine est à venir.
 *                                 Commence par « Déjà dispo » : AppTV le montre en vert, sans rendez-vous.
 * etat = { vf: sources VF (ou plateforme en France en VF, sources pas lues), vo: sources sans VF, surPlateforme: sur
 * une plateforme en France sans savoir si c'est en VF (sources pas lues) }. vod = estimationDe (voir dispoChezSoi).
 */
export function releaseNote(releases, langue, today, etat = {}, vod = null) {
  const note = noteDeSortie(releases, langue, today, etat, vod);
  // Regardable seulement avec des sous-titres incrustés dans l'image (etat.incruste : toutes les sources en français
  // « HC », « HARDSUB ») : la fiche le précise (La Gradiva, le 27 novembre 2026).
  if (!etat.incruste || (note && !/^(Déjà dispo|Dispo depuis|Dispo en VFF)/.test(note))) return note;
  return note ? `${note} · ${INCRUSTE_NOTE}` : INCRUSTE_NOTE[0].toUpperCase() + INCRUSTE_NOTE.slice(1);
}
const INCRUSTE_NOTE = "sous-titres incrustés, impossibles à enlever";
function noteDeSortie(releases, langue, today, etat = {}, vod = null) {
  // Le doute : VFF ou VFQ (affiches/lib/qualite.js, avecDatesVff), et la sortie française annoncée, avec laquelle la VFF arrive.
  // vffVers : une estimation (salle en France + 4 mois), pas une date annoncée.
  if (etat.vfq) {
    const doute = etat.vffLe ? `VFQ possible · VFF ${etat.vffVers ? "vers le" : "le"} ${loin(etat.vffLe, today)}` : "VFQ possible";
    // Pas encore sorti chez soi, à une date annoncée : elle reste écrite (Clayface, le 8 décembre).
    const chezSoi = dispoChezSoi(releases || [], langue, vod);
    const annonce = chezSoi.date && !chezSoi.vers ? chezSoi.date : "";
    if (annonce >= today) return `${doute} · Dispo le ${loin(annonce, today)}`;
    // Sorti : le jour reste écrit 60 jours, sinon l'Agenda d'AppTV perdait le film le lendemain de sa sortie (Club Kid,
    // I Play Rocky et Paper Tiger, le 23 décembre 2026). La VF vue arriver plus tard (vfDepuis) : ce jour-là.
    const depuis = etat.vfDepuis && etat.vfDepuis <= today && etat.vfDepuis > annonce ? etat.vfDepuis : annonce;
    return depuis && depuis >= addDays(today, -60) ? `${doute} · Dispo depuis le ${shortDate(depuis)}` : doute;
  }
  if (etat.vff && langue !== "fr" && filmRecent(releases, today)) {
    const avantLaFrance = !!vffApresVo(releases || [], today);
    // Seulement une arrivée observée (vffDepuis). Jamais vffVu, le premier jour où l'on a regardé : 1 151 films dits
    // « depuis le 2 déc. » alors qu'ils étaient là avant.
    const depuis = etat.vffDepuis;
    // « En avance » : avant la sortie française et avant le jour où on l'attendait (la sortie numérique américaine).
    const avance = avantLaFrance && (depuis || today) < dispoChezSoi(releases || [], langue, vod).date ? " · en avance" : "";
    if (depuis && depuis <= today && depuis >= addDays(today, -60)) return `Dispo en VFF depuis le ${shortDate(depuis)}${avance}`;
    if (avantLaFrance) return `Déjà dispo en VFF${avance}`;
  }
  const { date, vers } = dispoChezSoi(releases || [], langue, vod);
  const connuPasse = !!date && !vers && date <= today;
  // Les dates et les plateformes se trompent (Kraken, norvégien, en VF sur Paramount+) : seules les sources disent
  // « Pas encore en VF », et seulement une fois le fichier sorti. Vieux film (L'Étrange Noël de monsieur Jack, en VF
  // sur Disney+) : évidemment dispo, rien à dire.
  // Les sources sont devenues regardables un jour qu'on a vu (vfDepuis ; torDepuis pour un film français) : ce jour-là,
  // pour l'Agenda (Tombé du ciel, le 11 décembre 2026 : « Déjà dispo » sans date, absent de l'Agenda).
  // Pour un film français, le premier jour vu (vffDepuis, lu sur les trackers, ou Torrentio) passe aussi devant une date
  // annoncée plus tardive, avant comme après elle (Tombé du ciel, en VFF le 10 : « depuis le 15 déc. », son DVD).
  const vuLe = langue === "fr" ? plusTot(etat.vffDepuis, etat.torDepuis) || etat.vfDepuis : etat.vfDepuis;
  const vuAvant = langue === "fr" && !!vuLe && vuLe < date;
  // En abonnement en France (etat.vff y est coupé, vffDepuis vient de vffAbonnement) : la VFF arrivée bien après la date
  // américaine compte quand même. Assaut, en VO le 6 octobre 2026, en VF sur Prime Video le 30 décembre : en tête de
  // « Dispo depuis peu », sans date, absent de l'Agenda. Plus de 7 jours : un film sorti partout le même jour garde sa date.
  if (etat.abonnement && langue !== "fr" && etat.vf && etat.vffDepuis && etat.vffDepuis <= today && etat.vffDepuis >= addDays(today, -60)
    && (!connuPasse || etat.vffDepuis > addDays(date, 7)) && filmRecent(releases, today)) return `Dispo en VFF depuis le ${shortDate(etat.vffDepuis)}`;
  if ((!connuPasse || vuAvant) && etat.vf && vuLe && vuLe <= today && vuLe >= addDays(today, -60) && filmRecent(releases, today)) return `Dispo depuis le ${shortDate(vuLe)}`;
  if (!connuPasse && etat.vf) return filmRecent(releases, today) ? "Déjà dispo" : "";
  // Le jour même, le fichier peut encore arriver : la date reste, l'Agenda d'AppTV garde le film à aujourd'hui.
  if (etat.vo && !etat.vf && !vers && date === today && langue !== "fr") return `Dispo le ${shortDate(date)} · VF pas encore confirmée`;
  // Le fichier américain est sorti sans VF : plus de date à attendre (on ne sait pas quand la VF viendra) ; jamais la
  // VO (seule la VF compte).
  if (etat.vo && !etat.vf && !(date > today)) {
    const vff = vffApresVo(releases, today);
    return vff ? `Dispo ${vff.vers ? "vers le" : "le"} ${loin(vff.date, today)}` : "Aucune date";
  }
  // Sur une plateforme en France, sans savoir si c'est en VF : pas de date qui ne voudrait plus rien dire.
  if (!connuPasse && etat.surPlateforme) return "";
  if (!date) return "";
  if (!vers) {
    if (date > today) return date <= addDays(today, 200) ? `Dispo le ${shortDate(date)}` : "";
    return date >= addDays(today, -60) ? `Dispo depuis le ${shortDate(date)}` : "";
  }
  // Estimation déjà passée : regardable, comme l'affiche (en couleur) ; pas de date qu'on ne connaît pas.
  if (date <= today) return "";
  return `Dispo vers le ${loin(date, today)}`;
}

/**
 * Une date à venir, avec son année si ce n'est pas celle en cours, ou si elle est à plus de dix mois : « 26 déc. » lu le 2
 * janvier 2027 est le mois dernier pour tout le monde, Agenda de Kalyo compris (La Reine des neiges 3, décembre 2027).
 */
const avecAnnee = (iso, today) => shortDate(iso) + (iso.slice(0, 4) === today.slice(0, 4) && iso <= addDays(today, 300) ? "" : ` ${iso.slice(0, 4)}`);
/** Sur la fiche : l'année seulement à plus de dix mois (« 5 janv. » lu en décembre se comprend, « 26 déc. » lu en janvier non). */
const loin = (iso, today) => shortDate(iso) + (iso > addDays(today, 300) ? ` ${iso.slice(0, 4)}` : "");

/**
 * Film pas encore sorti (« Les plus attendus ») : sa sortie au cinéma dans le pays choisi, sinon
 * sa première sortie ailleurs. L'année n'est ajoutée que si elle est utile (avecAnnee).
 *   « Au cinéma le 3 déc. »   « Sort le 12 mars 2027 »   « Date de sortie pas encore annoncée »
 */
export function cinemaNote(releases, region, date, today) {
  const withYear = (iso) => avecAnnee(iso, today);
  const here = cinemaHere(releases, region, today);
  if (here) return `Au cinéma le ${withYear(here)}`;
  const first = releaseDates(releases, [1, 2, 3, 4]).find((d) => d > today) || (date > today ? date : "");
  return first ? `Sort le ${withYear(first)}` : "Date de sortie pas encore annoncée";
}
/**
 * « Les plus attendus » : la date de dispo chez soi (dispoChezSoi, celle de l'affiche) après celle du cinéma, quand on
 * la connaît : « Au cinéma le 11 nov. · Dispo vers le 15 déc. ». L'Agenda d'AppTV range le film à ce jour-là.
 */
export function avecDispoChezSoi(note, chezSoi, today) {
  if (!note || !chezSoi || !(chezSoi.date > today)) return note;
  const quand = avecAnnee(chezSoi.date, today);
  return `${note} · Dispo ${chezSoi.vers ? "vers le" : "le"} ${quand}`;
}
/** Rangée « Combats » : « Diffusé le 24 déc. », « En direct aujourd'hui », « En direct le 30 janv. 2027 ». */
export function combatNote(date, today) {
  if (!date) return "";
  if (date === today) return "En direct aujourd'hui";
  const quand = shortDate(date) + (date.slice(0, 4) === today.slice(0, 4) ? "" : ` ${date.slice(0, 4)}`);
  return `${date > today ? "En direct" : "Diffusé"} le ${quand}`;
}
export const cinemaHere = (releases, region, today) => releaseDates(releases, [2, 3], [region]).find((d) => d > today) || "";
