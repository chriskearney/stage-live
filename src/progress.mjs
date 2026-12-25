// What has been practised: how fast every phrase is clean, when to come back to
// it, and how much was played on each day. All of it is one small object that
// can be stored as JSON. No browser code, so tests/progress.test.mjs runs it.
export const CLEAN = 0.9; // the share of right notes that makes a pass clean
const DAY = 86400000,
  GAPS = [1, 3, 7, 14, 30], // days until a learned phrase is due again
  KEEP = 400; // days that are remembered
export const newBook = () => ({ phrases: {}, days: {} });
export const phraseKey = (song, part, { start, end }) =>
  [song, part, Math.round(start), Math.round(end)].join("|");

// One pass through a phrase: `right` from 0 to 1, `speed` 1 for the original
export function passed(book, key, { right, speed, at }) {
  const p = (book.phrases[key] ??= { best: 0, right: 0, tries: 0, step: 0 }),
    before = p.best;
  p.tries++;
  p.last = at;
  if (right >= CLEAN) {
    p.right = speed > before ? right : Math.max(p.right, right);
    p.best = Math.max(before, speed);
    // Clean at full speed: that is worth coming back to, less and less often.
    if (speed > 0.99 && !(at < p.due))
      p.due = at + GAPS[Math.min(p.step++, GAPS.length - 1)] * DAY;
  } else {
    if (!before) p.right = Math.max(p.right, right);
    // Forgotten when it was due: soon again
    if (at >= p.due && right < 0.7) {
      p.step = 0;
      p.due = at + DAY;
    }
  }
  return { ...p, better: p.best > before };
}
// 0 new, 1 tried, 2 and 3 clean at half and at most of the speed, 4 learned
export const level = (p) =>
  !p?.tries ? 0 : p.best > 0.99 ? 4 : p.best >= 0.8 ? 3 : p.best >= 0.5 ? 2 : 1;
// What to practise now, as { i, why } with `i` into `keys`: what is due, what is
// closest to done, and then something new.
export function nextUp(book, keys, now, most = 3) {
  const all = keys.map((key, i) => ({ i, p: book.phrases[key] })),
    due = all
      .filter(({ p }) => p?.due <= now)
      .sort((a, b) => a.p.due - b.p.due)
      .map(({ i }) => ({ i, why: "review" })),
    open = all
      .filter(({ p }) => level(p) && level(p) < 4 && !(p.due <= now))
      .sort((a, b) => b.p.best - a.p.best || b.p.last - a.p.last)
      .map(({ i }) => ({ i, why: "open" })),
    fresh = all
      .filter(({ p }) => !level(p))
      .map(({ i }) => ({ i, why: "new" }));
  // Something new comes up even while a lot is open.
  const list = [...due, ...open].slice(0, fresh.length ? most - 1 : most);
  return [...list, ...fresh].slice(0, most);
}

/* The days */
export const dayOf = (at) => {
  const d = new Date(at);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n) => String(n).padStart(2, "0"))
    .join("-");
};
export function played(book, at, seconds, notes) {
  const day = (book.days[dayOf(at)] ??= { seconds: 0, notes: 0 });
  day.seconds += seconds;
  day.notes += notes;
  const old = Object.keys(book.days).sort();
  while (old.length > KEEP) delete book.days[old.shift()];
  return day;
}
// Days in a row with at least a minute of playing. Today may still be to come.
export function daysInRow(book, now) {
  const did = (n) => {
    const d = new Date(now);
    d.setDate(d.getDate() - n);
    return book.days[dayOf(d)]?.seconds >= 60;
  };
  let n = 0,
    from = did(0) ? 0 : 1;
  while (did(from + n)) n++;
  return n;
}
