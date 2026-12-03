import { test } from "node:test";
import assert from "node:assert/strict";
import { transferer, transfertPage } from "../worker/transfert.js";

const A = "https://ancienne.test", N = "https://nouvelle.test";
const navigateur = (origin, garde, hash = "", referrer = "") => {
  const m = new Map(Object.entries(garde)), w = { vers: "" };
  w.location = { origin, hash, replace: (u) => { w.vers = u; } };
  w.document = { referrer };
  w.localStorage = { get length() { return m.size; }, key: (i) => [...m.keys()][i], getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) };
  return w;
};

test("transfert : les réglages passent (les clés des liens fixes réunies), seulement depuis l'ancienne adresse", () => {
  const vieux = navigateur(A, { "liens-fixes": "{\"f\":\"m\"}", theme: "a" });
  transferer(A, N, vieux);
  const hash = vieux.vers.slice(vieux.vers.indexOf("#"));
  const neuf = navigateur(N, { theme: "b", "liens-fixes": "{\"g\":\"n\"}" }, hash, A + "/");
  transferer(A, N, neuf);
  assert.deepEqual(JSON.parse(neuf.localStorage.getItem("liens-fixes")), { g: "n", f: "m" });
  assert.equal(neuf.localStorage.getItem("theme"), "a");
  assert.equal(neuf.vers, N + "/configure");
  const piege = navigateur(N, {}, hash, "https://pirate.test/");
  transferer(A, N, piege);
  assert.equal(piege.localStorage.length, 0);
  assert.ok(!transfertPage().includes("xnzx"));
});
