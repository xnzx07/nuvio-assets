// AIOSources (secret AIOSOURCES_URL) : priorité sans plafond pour l'avis VF/VFF, repli sur Lumio si éteint ou vide.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { oublierAvis, avecAvisDuJour } from "../worker/index.js";
import { fakeD1 } from "./support/d1.mjs";

let store, env;
beforeEach(() => {
  oublierAvis();
  store = new Map();
  globalThis.caches = { default: {
    match: async (req) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
    put: async (req, res) => { store.set(req.url, await res.text()); },
  } };
  env = {
    AIOSOURCES_URL: "https://aio.test/stremio/cle/manifest.json",
    LUMIO_URL: "https://lumio.test/p/manifest.json",
    LUMIO_PLAFOND: "5",
    LIENS: fakeD1(),
  };
});

test("AIOSources confirme la VFF depuis folderName sans appeler Lumio", async () => {
  let lumioAppele = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith("https://lumio.test")) { lumioAppele++; return Response.json({ streams: [] }); }
    if (u.includes("aio.test/stremio/cle/stream/movie/tt9101.json")) {
      return Response.json({ streams: [{
        name: "🌍 MULTI / French 🇫🇷",
        description: "🖼️ 2160P\n🎨 HDR10",
        infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        behaviorHints: { folderName: "Film.2026.MULTI.VFF.2160p.WEB-DL.HDR10.H265-SUPPLY" },
      }] });
    }
    return Response.json({});
  };
  const rangee = new Map([["tt9101", { vf: false, sources: 1 }]]);
  await avecAvisDuJour(env, rangee, [["tt9101", "movie/tt9101"]]);
  const lu = rangee.get("tt9101");
  assert.equal(lu.vf, true);
  assert.equal(lu.vff, true);
  assert.equal(lumioAppele, 0);
});

test("AIOSources en VFQ seulement ne marque pas vff (et respecte quebec)", async () => {
  globalThis.fetch = async (url) => {
    if (String(url).includes("aio.test/stremio/cle/stream/movie/tt9102.json")) {
      return Response.json({ streams: [{
        name: "🌍 MULTI / French 🇫🇷",
        description: "🖼️ 2160P",
        infoHash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        behaviorHints: { folderName: "Film.2026.MULTI.VFQ.2160p.WEB-DL.H265-AMTV" },
      }] });
    }
    return Response.json({ streams: [] });
  };
  const rangee = new Map([["tt9102", { vf: false, sources: 2, quebec: true }]]);
  await avecAvisDuJour(env, rangee, [["tt9102", "movie/tt9102"]]);
  const lu = rangee.get("tt9102");
  assert.equal(lu.vf, false);
  assert.equal(lu.vff, undefined);
  assert.equal(lu.quebec, true);
});

test("AIOSources éteint ou en panne : repli transparent sur Lumio", async () => {
  let lumioAppele = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith("https://aio.test")) throw new Error("timeout");
    if (u.includes("lumio.test/p/stream/movie/tt9103.json")) {
      lumioAppele++;
      return Response.json({ streams: [{
        name: "🇫🇷 1080p",
        description: "🗂️ Film.2026.TRUEFRENCH.1080p.WEB-DL-EQUIPE1\n🔎 C411",
        url: "https://ad.test/1",
      }] });
    }
    return Response.json({});
  };
  const rangee = new Map([["tt9103", { vf: false, sources: 1 }]]);
  await avecAvisDuJour(env, rangee, [["tt9103", "movie/tt9103"]]);
  assert.equal(lumioAppele, 1);
  assert.equal(rangee.get("tt9103").vff, true);
});

test("AIOSources VOSTFR seul ou CAM : ignoré, laisse Lumio décider", async () => {
  let lumioAppele = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("aio.test/stremio/cle/stream/movie/tt9104.json")) {
      return Response.json({ streams: [
        { name: "1080p", infoHash: "cccccccccccccccccccccccccccccccccccccccc", behaviorHints: { folderName: "Film.2026.VOSTFR.1080p.WEB-DL-TEAM" } },
        { name: "1080p 🇫🇷", infoHash: "dddddddddddddddddddddddddddddddddddddddd", behaviorHints: { folderName: "Film.2026.FRENCH.HDCAM.x264-TEAM" } },
      ] });
    }
    if (u.includes("lumio.test/p/stream/movie/tt9104.json")) {
      lumioAppele++;
      return Response.json({ streams: [{ name: "⚙️ 10 sources, aucune ne passe vos filtres" }] });
    }
    return Response.json({});
  };
  const rangee = new Map([["tt9104", { vf: false, sources: 1 }]]);
  await avecAvisDuJour(env, rangee, [["tt9104", "movie/tt9104"]]);
  assert.equal(lumioAppele, 1);
  assert.equal(rangee.get("tt9104").vf, false);
});

test("AIOSources relit un « pas de VF » dès 15 min sans dépenser Lumio", async () => {
  let lumioAppele = 0, aioAppele = 0;
  // Avis « pas de VF » vieux de 20 minutes en base D1 (normalement gardé 3 h pour Lumio)
  env.LIENS.avis.set("movie/tt9105", { cle: "movie/tt9105", avis: JSON.stringify({ vf: false, sources: 1, l: 4 }), t: Date.now() - 20 * 60000, depuis: Date.now() - 20 * 60000 });
  env.LIENS.avis.set("movie/tt9106", { cle: "movie/tt9106", avis: JSON.stringify({ vf: false, sources: 1, l: 4 }), t: Date.now() - 20 * 60000, depuis: Date.now() - 20 * 60000 });
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith("https://lumio.test")) { lumioAppele++; return Response.json({ streams: [] }); }
    if (u.includes("aio.test/stremio/cle/stream/movie/tt9105.json")) {
      aioAppele++;
      return Response.json({ streams: [{
        name: "🌍 MULTI / French 🇫🇷",
        infoHash: "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
        behaviorHints: { folderName: "Film.2026.MULTI.VFF.1080p.WEB-DL.H264-SUPPLY" },
      }] });
    }
    if (u.includes("aio.test/stremio/cle/stream/movie/tt9106.json")) {
      aioAppele++;
      return Response.json({ streams: [] });
    }
    return Response.json({});
  };
  const rangee = new Map([["tt9105", { vf: false, sources: 1 }], ["tt9106", { vf: false, sources: 1 }]]);
  await avecAvisDuJour(env, rangee, [["tt9105", "movie/tt9105"], ["tt9106", "movie/tt9106"]]);
  assert.equal(aioAppele, 2);
  assert.equal(lumioAppele, 0);
  assert.equal(rangee.get("tt9105").vff, true);
  assert.equal(rangee.get("tt9106").vf, false);
});

