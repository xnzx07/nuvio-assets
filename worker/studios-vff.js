// La même règle que le service d'affiches (affiches/lib/studios-vff.js, vérifié par tests/studios-vff.test.js).
// Avant sa date française, la VFF d'un film en anglais n'est dans les fichiers américains que pour les grands studios
// (Universal, Paramount, Sony, Warner, Disney…) : chez les indépendants, un nom « VFF » est le plus souvent une VFQ mal
// nommée (Pressure, Mutiny, L'Invitation, vérifiés à l'oreille le 3 décembre 2026). Une règle observée sur 18 films, pas
// une certitude : l'erreur possible est « VFQ possible » sur une vraie VFF, jusqu'à sa date française.
const GRANDS = /walt disney|^disney|pixar|marvel studios|lucasfilm|20th century|universal pictures|universal animation|dreamworks|illumination|columbia pictures|3000 pictures|sony pictures(?! classics)|tristar|screen gems|warner bros|new line|dc studios|dc films|paramount|legendary|amazon mgm|metro-goldwyn/i;

/** Une des sociétés de production (noms TMDB) est un grand studio (ou appris dans estimations-vff.json). Sans société connue : oui. */
export const grandStudio = (societes, tableVff = null) => !societes || !societes.length
  || societes.some((n) => GRANDS.test(n || "") || !!(tableVff && tableVff.studios && (tableVff.studios[String(n || "").trim().toLowerCase()] || {}).vffAvecUs));

/**
 * L'avis VF corrigé : « VFF » d'après les noms, film en anglais d'un indépendant, date française pas passée (avo, voir
 * vffApresVo) : le doute (« VFQ possible »), avec cette date. Sinon, tel quel. Une VFF franche sur les trackers
 * (q.franche, vffFranche dans worker/trackers.js) est crue quel que soit le studio.
 */
export function douteStudio(q, avo, { langue, abonnement, societes, tableVff = null }) {
  if (!q || !q.vf || !q.vff || q.franche || !avo || langue !== "en" || abonnement || grandStudio(societes, tableVff)) return q;
  const { vff, vffDepuis, vffVu, ...reste } = q;
  return { ...reste, vfqPossible: true, vffLe: avo.date, ...(avo.vers ? { vffVers: true } : {}) };
}
