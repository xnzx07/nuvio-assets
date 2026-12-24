/**
 * Les avis VF demandés au Worker, gardés un moment ici. Chaque fiche et chaque rangée en demande, et chaque demande est
 * une requête du quota gratuit de Cloudflare (100 000 par jour, 93 132 le 23 décembre 2026, dont la moitié d'ici).
 * Un avis gardé n'est pas redemandé, un avis déjà en route est attendu, et les demandes qui arrivent ensemble partent
 * dans le même lot.
 */
export const LOT_MAX = 18;           // SF_MAX du Worker : au-delà, il laisse tomber les titres en trop
const GARDE_MS = 15 * 60e3;          // un avis : une VF qui arrive se voit au plus 15 min plus tard
const GARDE_SANS_MS = 5 * 60e3;      // pas d'avis pour ce titre (plafond du jour atteint, titre inconnu)
const GARDE_MAX = 20000;             // titres gardés, les plus anciens partent d'abord
const REGROUPE_MS = 40;

/** envoyer(cles) → { clé: avis } ou null si le Worker n'a pas répondu (rien n'est gardé alors). */
export function creerAvis({ envoyer, maintenant = Date.now, regroupe = REGROUPE_MS }) {
  const gardes = new Map();          // clé → { avis (ou null), fin }
  const enRoute = new Map();         // clé → promesse de l'avis (ou null)
  let file = null;                   // les titres du prochain départ : { cles, promesse }

  const garder = (cle, avis) => {
    gardes.delete(cle);
    gardes.set(cle, { avis, fin: maintenant() + (avis ? GARDE_MS : GARDE_SANS_MS) });
    if (gardes.size > GARDE_MAX) gardes.delete(gardes.keys().next().value);
  };
  const partir = async (cles) => {
    const lots = [];
    for (let i = 0; i < cles.length; i += LOT_MAX) lots.push(cles.slice(i, i + LOT_MAX));
    const lus = {};
    await Promise.all(lots.map(async (lot) => {
      const avis = await Promise.resolve(envoyer(lot)).catch(() => null);
      if (!avis) return;
      for (const cle of lot) { garder(cle, avis[cle] || null); if (avis[cle]) lus[cle] = avis[cle]; }
    }));
    for (const cle of cles) enRoute.delete(cle);
    return lus;
  };
  const demander = (cle) => {
    if (enRoute.has(cle)) return enRoute.get(cle);
    if (!file) {
      const f = { cles: [] };
      f.promesse = new Promise((ok) => setTimeout(ok, regroupe)).then(() => { file = null; return partir(f.cles); });
      file = f;
    }
    file.cles.push(cle);
    const p = file.promesse.then((lus) => lus[cle] || null);
    enRoute.set(cle, p);
    return p;
  };

  /** Les avis connus de ces titres : { clé: avis }, sans ceux qui n'en ont pas. */
  return async function lire(cles) {
    const t = maintenant(), res = {};
    await Promise.all([...new Set(cles)].map(async (cle) => {
      const g = gardes.get(cle);
      const avis = g && g.fin > t ? g.avis : await demander(cle);
      if (avis) res[cle] = avis;
    }));
    return res;
  };
}
