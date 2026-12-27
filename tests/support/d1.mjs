// Base D1 simulée : les plafonds (sf_budget, INSERT … ON CONFLICT … RETURNING) et la mémoire commune des avis VF
// (avis_vf). ecritures : chaque écriture, pour vérifier qu'un plafond atteint n'en fait plus. Comme la vraie base, refuse
// plus de 100 paramètres par requête : la tournée des trackers en envoyait 2 438, et ne marchait plus depuis le 20
// décembre 2026 sans qu'aucun essai le voie.
const PARAMETRES_MAX = 100;
export function fakeD1() {
  const budget = new Map(), avis = new Map(), nouvelles = new Map(), jours = new Map(), trackers = new Map(), demandes = new Map(), sansvf = new Map(), ecritures = [];
  const stmt = (sql, args = []) => ({
    bind: (...a) => { if (a.length > PARAMETRES_MAX) throw new Error("D1_ERROR: too many SQL variables"); return stmt(sql, a); },
    async run() {
      if (sql.startsWith("CREATE")) return {};
      ecritures.push(sql);
      // Compte par origine (« jour:photo », « jour:affiches », « jour:refus ») : sans plafond.
      if (sql.startsWith("INSERT INTO sf_budget")) { const [j, n] = args; budget.set(j, (budget.get(j) || 0) + n); return {}; }
      if (sql.startsWith("INSERT INTO avis_vf")) { const [cle, a, t, depuis] = args; avis.set(cle, { cle, avis: a, t, depuis }); return {}; }
      // Le jour d'arrivée de la VFF, commun à tous les centres de données (vff_jours).
      if (sql.startsWith("INSERT OR IGNORE INTO vff_jours")) { if (!jours.has(args[0])) jours.set(args[0], { cle: args[0], vu: null, depuis: null }); return {}; }
      if (sql.startsWith("INSERT INTO vff_jours")) { const [cle, vu, depuis] = args; jours.set(cle, { cle, vu, depuis }); return {}; }
      if (sql.startsWith("DELETE FROM vff_jours")) { jours.delete(args[0]); return {}; }
      // Les films passés en VFF à une tournée (vff_nouvelles).
      if (sql.startsWith("DELETE FROM vff_nouvelles")) { for (const [c, t] of nouvelles) if (t < args[0]) nouvelles.delete(c); return {}; }
      if (sql.startsWith("INSERT OR IGNORE INTO vff_nouvelles")) { if (!nouvelles.has(args[0])) nouvelles.set(args[0], args[1]); return {}; }
      // Les films lus sur les trackers (vff_trackers).
      if (sql.startsWith("INSERT INTO vff_trackers")) { const [cle, j, t] = args; trackers.set(cle, { cle, jour: j, t }); return {}; }
      // Les films montrés sans VF (vff_demandes) : renotés (t), le jour gardé si la demande n'en a pas.
      if (sql.startsWith("INSERT INTO vff_demandes")) { const [cle, j, t] = args; const a = demandes.get(cle); demandes.set(cle, { cle, jour: j || (a && a.jour) || "", t }); return {}; }
      // Les vieux films ouverts, à examiner pour « SANS VF » (sansvf_demandes).
      if (sql.startsWith("INSERT INTO sansvf_demandes")) { const [imdb, tmdb, t] = args; sansvf.set(imdb, { imdb, tmdb, t }); return {}; }
      throw new Error("requête inattendue : " + sql);
    },
    async first() {
      if (sql.startsWith("SELECT n FROM sf_budget")) return budget.has(args[0]) ? { n: budget.get(args[0]) } : null;
      if (!sql.startsWith("INSERT INTO sf_budget")) throw new Error("requête inattendue : " + sql);
      ecritures.push(sql);
      const [j, n, plafond] = args, avant = budget.get(j);
      if (avant === undefined) { budget.set(j, n); return { n }; }
      if (avant + n > plafond) return null;
      budget.set(j, avant + n);
      return { n: avant + n };
    },
    async all() {
      if (sql.startsWith("SELECT imdb, tmdb FROM sansvf_demandes")) return { results: [...sansvf.values()].filter((d) => d.t >= args[0]).sort((a, b) => b.t - a.t).map(({ imdb, tmdb }) => ({ imdb, tmdb })) };
      // Les films demandés à lire sur les trackers : sans les VFF franches, les attendus puis les moins récemment lus d'abord.
      if (sql.startsWith("SELECT d.cle, d.jour FROM vff_demandes d")) {
        const [depuis, luAvant, de, a, max] = args, lu = (d) => (trackers.get(d.cle) || {}).t || 0, attendu = (d) => (d.jour >= de && d.jour <= a ? 1 : 0);
        return { results: [...demandes.values()].filter((d) => d.t >= depuis && lu(d) <= luAvant && !JSON.parse((avis.get(d.cle) || { avis: "{}" }).avis).franche)
          .sort((x, y) => attendu(y) - attendu(x) || lu(x) - lu(y)).slice(0, max).map(({ cle, jour }) => ({ cle, jour })) };
      }
      if (sql.startsWith("SELECT cle, jour, t FROM vff_trackers")) return { results: args.filter((c) => trackers.has(c)).map((c) => trackers.get(c)) };
      if (sql.startsWith("SELECT cle, vu, depuis FROM vff_jours")) return { results: args.filter((c) => jours.has(c)).map((c) => jours.get(c)) };
      if (sql.startsWith("SELECT cle, t FROM vff_nouvelles")) return { results: [...nouvelles].filter(([, t]) => t >= args[0]).map(([cle, t]) => ({ cle, t })) };
      // Les VFF arrivées depuis un jour donné (vffRecentes).
      if (sql.startsWith("SELECT cle FROM avis_vf")) {
        const jourDe = (r) => { const x = JSON.parse(r.avis); return x.vff ? x.vffDepuis || "" : ""; };
        return { results: [...avis.values()].filter((r) => r.cle.startsWith("movie/") && jourDe(r) >= args[0]).sort((a, b) => (jourDe(a) < jourDe(b) ? 1 : -1)).slice(0, args[1]).map((r) => ({ cle: r.cle })) };
      }
      if (!sql.startsWith("SELECT cle, avis, t, depuis FROM avis_vf WHERE cle IN")) throw new Error("requête inattendue : " + sql);
      return { results: args.filter((c) => avis.has(c)).map((c) => avis.get(c)) };
    },
  });
  return { budget, avis, nouvelles, jours, trackers, demandes, sansvf, ecritures, prepare: (sql) => stmt(sql), batch: async (liste) => Promise.all(liste.map((s) => s.run())) };
}
