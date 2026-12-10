import { test } from "node:test";
import assert from "node:assert/strict";
import { seasonWhen } from "../worker/index.js";

const today = "2026-12-10";

test("date de saison : jour annoncé", () => {
  assert.deepEqual(seasonWhen("2027-03-12", today), { day: true, text: "12 mars 2027" });
});

test("date de saison : mois seul, année seule", () => {
  assert.deepEqual(seasonWhen("2027-03", today), { day: false, text: "prévue en mars 2027" });
  assert.deepEqual(seasonWhen("2026-12", today), { day: false, text: "prévue en décembre 2026" });
  assert.deepEqual(seasonWhen("2027", today), { day: false, text: "prévue en 2027" });
});

test("date de saison : passée ou illisible → rien", () => {
  assert.equal(seasonWhen("2026-12-10", today), null);
  assert.equal(seasonWhen("2026-11", today), null);
  assert.equal(seasonWhen("2025", today), null);
  assert.equal(seasonWhen("", today), null);
  assert.equal(seasonWhen("mars 2027", today), null);
});
