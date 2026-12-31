/**
 * La VF des sources d'un film chez Torrentio, lue d'ici : node scripts/lire-torrentio.mjs tt0079944 → {"vf":false,"sources":22},
 * ou null (refus, panne). Pour la tournée « SANS VF » (build_sans_vf.py), une centaine de films par nuit sur la machine GitHub.
 */
import { lireTorrentio } from "../affiches/lib/qualite.js";

const imdb = process.argv[2] || "";
const q = /^tt\d{1,10}$/.test(imdb) ? await lireTorrentio(`movie/${imdb}`) : null;
console.log(JSON.stringify(q && typeof q.vf === "boolean" ? { vf: q.vf, sources: q.sources || 0 } : null));
