import test from "node:test";
import assert from "node:assert/strict";
import {
  daysInRow,
  dayOf,
  level,
  newBook,
  nextUp,
  passed,
  phraseKey,
  played,
} from "../src/progress.mjs";

const DAY = 86400000,
  NOW = new Date(2026, 11, 25, 18).getTime();

test("a phrase remembers its fastest clean pass", () => {
  const book = newBook(),
    pass = (right, speed) => passed(book, "a", { right, speed, at: NOW });
  assert.equal(level(undefined), 0);
  pass(0.6, 0.5);
  assert.equal(level(book.phrases.a), 1);
  assert(pass(0.95, 0.6).better);
  assert(!pass(0.8, 0.9).better, "not clean, so not faster");
  assert.equal(book.phrases.a.best, 0.6);
  assert.equal(level(book.phrases.a), 2);
  pass(0.92, 0.85);
  assert.equal(level(book.phrases.a), 3);
  pass(1, 1);
  assert.equal(level(book.phrases.a), 4);
  assert.equal(book.phrases.a.tries, 5);
});

test("a learned phrase comes back after longer and longer breaks", () => {
  const book = newBook(),
    clean = (at) => passed(book, "a", { right: 1, speed: 1, at }),
    p = () => book.phrases.a;
  let at = NOW;
  for (const days of [1, 3, 7, 14, 30, 30]) {
    clean(at);
    assert.equal(Math.round((p().due - at) / DAY), days);
    clean(at + DAY / 4);
    assert.equal(Math.round((p().due - at) / DAY), days, "again too soon");
    at = p().due;
  }
  passed(book, "a", { right: 0.4, speed: 1, at });
  assert.equal(Math.round((p().due - at) / DAY), 1, "forgotten");
});

test("next up: what is due, what is nearly done, then something new", () => {
  const book = newBook(),
    keys = ["a", "b", "c", "d", "e"],
    pass = (key, right, speed, at) => passed(book, key, { right, speed, at });
  assert.deepEqual(
    nextUp(book, keys, NOW).map((n) => n.i),
    [0, 1, 2],
  );
  pass("a", 1, 1, NOW - 2 * DAY);
  pass("b", 0.95, 0.5, NOW - DAY);
  pass("c", 0.95, 0.8, NOW - DAY);
  assert.deepEqual(nextUp(book, keys, NOW), [
    { i: 0, why: "review" },
    { i: 2, why: "open" },
    { i: 3, why: "new" },
  ]);
  for (const key of keys) pass(key, 1, 1, NOW);
  assert.deepEqual(nextUp(book, keys, NOW), [], "all learned, nothing due");
});

test("practice is counted by the day", () => {
  const book = newBook();
  assert.equal(daysInRow(book, NOW), 0);
  for (const ago of [0, 1, 2, 4]) played(book, NOW - ago * DAY, 90, 40);
  assert.equal(daysInRow(book, NOW), 3);
  assert.equal(daysInRow(book, NOW + DAY), 3, "today is still to come");
  assert.equal(daysInRow(book, NOW + 2 * DAY), 0);
  played(book, NOW, 30, 5);
  assert.deepEqual(book.days["2026-12-25"], { seconds: 120, notes: 45 });
  assert.equal(dayOf(NOW), "2026-12-25");
  for (let i = 0; i < 500; i++) played(book, NOW - i * DAY, 1, 1);
  assert(Object.keys(book.days).length <= 400);
});

test("the same phrase has the same key in every session", () => {
  const p = { start: 1000.4, end: 2999.7, name: "Lick" };
  assert.equal(phraseKey("song", "Lead", p), "song|Lead|1000|3000");
  const book = newBook();
  passed(book, phraseKey("s", "p", p), { right: 1, speed: 1, at: NOW });
  assert.deepEqual(JSON.parse(JSON.stringify(book)), book);
});
