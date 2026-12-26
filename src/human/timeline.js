// Turns the planner's frames (src/fingering.js) into what each finger does over time:
// when it lands, how long it holds, and when it must already be down (pull-offs).
export const smooth = (u) => (u = u < 0 ? 0 : u > 1 ? 1 : u) * u * (3 - 2 * u);

// Can two fingers hold these frets together? Widest comfortable gaps, in metres.
const SPREAD = [0, 0.046, 0.078, 0.104];
function together(a, fa, b, fb, x) {
  const df = b.finger - a.finger,
    dx = x(fa) - x(fb); // higher fret, smaller x
  if (!df) return fa === fb;
  return dx * Math.sign(df) > -0.012 && Math.abs(dx) < SPREAD[Math.abs(df)];
}
const STRING = 0.0084, // from one string to the next (m), more or less
  EARLY = 36, // ms that a finger lets go before the next one lands
  EASED = 70; // and before it is needed no more when it has bent the string
// How many frets a slide goes. Down to an open string a finger only sets off.
export const slideTo = (e) => {
  const { s, d } = e[5];
  return d == null
    ? ({ 3: -5, 4: 5 }[s] ?? 0)
    : e[3] + d < 1
      ? Math.max(d, -6)
      : d;
};
// How far a string is bent where a note begins and ends (quarter tones)
const opens = (c) => c.notes[0][5]?.b?.[1] ?? 0,
  closes = (c) => c.notes.at(-1)[5]?.b?.at(-1) ?? 0;
// When a finger was last needed. A grip is needed until its last stroke.
const last = (c) => (c.grip ? c.grip.last : c.start);
export function fingerTimeline(events, ringFor, x) {
  const lanes = [[], [], [], []],
    byNote = new Map(),
    lastOn = new Map();
  for (const e of events) {
    const fx = e[5] || {};
    if (!(e[3] > 0) || !e.finger || fx.a === "tapping") {
      if (e[3] >= 0) lastOn.set(e[2], null);
      continue;
    }
    const lane = lanes[e.finger - 1],
      prev = lane.at(-1),
      grip = e.grip || null;
    let c;
    // One finger on several strings, or on one that is played again in a grip
    if (
      prev?.fret === e[3] &&
      (grip ? prev.grip === grip : prev.start === e[0] && !prev.grip)
    ) {
      c = prev;
      c.notes.push(e);
    } else {
      c = {
        finger: e.finger - 1,
        fret: e[3],
        start: e[0],
        down: grip ? grip.from : e[0],
        up: 0,
        notes: [e],
        from: null,
        help: null,
        grip,
      };
      lane.push(c);
    }
    // A grip lands as a whole and lets go just before the next one.
    c.up = grip
      ? grip.to - Math.min(85, (grip.to - grip.last) * 0.4)
      : Math.max(c.up, e[0] + ringFor(e));
    const src = lastOn.get(e[2]);
    if (src && src !== c) {
      const back = src.notes.find((n) => n[2] === e[2]);
      if (
        fx.j === "P" &&
        src.finger !== c.finger &&
        together(src, src.fret, c, c.fret, x)
      )
        c.down = Math.min(
          c.down,
          Math.max(src.grip ? last(src) : src.down, e[0] - 900),
        );
      if (
        fx.j === "H" &&
        src.finger !== c.finger &&
        together(src, src.fret, c, c.fret, x)
      )
        src.up = Math.max(src.up, c.up);
      if (
        src.finger === c.finger &&
        back?.[5]?.s > 0 &&
        back[5].d != null &&
        // the note it slides to, not just the next one on this string
        e[0] - back[0] - back[1] < 60
      ) {
        c.from = src;
        src.goes = c;
        src.slides = back;
        src.up = e[0];
      }
    }
    lastOn.set(e[2], c);
    byNote.set(e, c);
  }
  for (const c of lanes.flat()) {
    const under = c.grip ? c.grip.slots[c.finger].a : c.notes;
    c.low = Math.min(...under.map((n) => n[2]));
    c.high = Math.max(...under.map((n) => n[2]));
    c.barre = c.high > c.low;
  }
  // Whether a lower note is played on one of its strings before time t. A finger
  // that stayed above it would be in the way.
  const under = (c, t) => {
    for (let i = lastIndex(events, last(c), (e) => e[0]) + 1; events[i]; i++) {
      const e = events[i];
      if (e[0] >= t - 1) return false;
      if (e[2] >= c.low && e[2] <= c.high && e[3] < c.fret) return true;
    }
    return false;
  };
  for (const lane of lanes)
    for (let i = 0; i < lane.length; i++) {
      const c = lane[i],
        next = lane[i + 1],
        prev = lane[i - 1],
        due = c.grip ? c.grip.from : c.start;
      if (prev && c.down < due)
        c.down = Math.max(
          c.down,
          Math.min(due, last(prev) + (due - last(prev)) * 0.6),
        );
      if (next && next.from !== c) {
        const sameSpot =
            !c.notes.some((n) => n[5]?.s > 2) &&
            // a bent string has to come back before it can be bent again
            Math.abs(closes(c) - opens(next)) < 0.7 &&
            next.fret === c.fret &&
            next.low === c.low &&
            next.high === c.high &&
            !under(c, next.down),
          gap = next.down - last(c);
        // Between two chords a finger waits a little longer for its next turn.
        if (sameSpot && next.down - c.up < (c.grip && next.grip ? 600 : 260)) {
          c.up = next.down;
          next.stay = true;
        } else {
          // The further it has to go, the more time it takes for that.
          const far = Math.min(4, Math.abs(next.fret - c.fret));
          c.up = Math.min(
            c.up,
            next.down - Math.min(85 + 20 * far, gap * (0.4 + 0.08 * far)),
          );
        }
      }
      c.up = Math.max(c.up, last(c) + 12);
      c.lead =
        c.notes.find((n) => n[5]?.b || n[5]?.v) || c.slides || c.notes[0];
    }
  // A chord that slides away keeps its shape, so its lowest finger sets how far it can go.
  for (const c of lanes.flat())
    c.least = Math.min(
      ...lanes.flatMap((l) =>
        l.filter((o) => o.start === c.start).map((o) => o.fret),
      ),
    );
  // A ringing note is let go when the hand has to leave for another position.
  const order = lanes.flat().sort((a, b) => a.down - b.down),
    end = (c) => {
      const e = c.slides || c.notes.find((n) => n[5]?.s > 0);
      return c.fret + (e ? slideTo(e) : 0);
    },
    crosses = (a, b) => a.low <= b.high && b.low <= a.high;
  const live = [];
  for (const n of order) {
    for (let i = live.length - 1; i >= 0; i--) {
      const c = live[i];
      if (c.up <= n.down - 400) {
        live.splice(i, 1);
        continue;
      }
      if (c.goes || c === n || (n.grip && n.grip === c.grip)) continue;
      const far =
        together(c, end(c), n, n.fret, x) &&
        together(c, end(c), n, end(n), x) &&
        together(c, c.fret, n, n.fret, x) &&
        !(
          end(n) !== n.fret &&
          end(n) === end(c) &&
          Math.abs(n.finger - c.finger) > 1
        ) &&
        // Two fingers cannot press one spot.
        !(n.fret === end(c) && n.finger !== c.finger && crosses(c, n))
          ? 0
          : Math.max(1, Math.abs(n.fret - end(c) - (n.finger - c.finger)));
      if (far)
        c.up = Math.min(
          c.up,
          Math.max(
            last(c) + 12,
            n.down - Math.min(50 + 28 * far, (n.down - last(c)) * 0.5),
          ),
        );
      // In a line it is let go just before another string is needed, and a
      // little sooner if it has bent its own.
      else if (!c.grip && !n.grip && Math.abs(c.up - n.down) < 30) {
        const bent = closes(c) > 0.7;
        if (bent || !crosses(c, n))
          c.up = Math.max(
            last(c) + 12,
            n.down - Math.min(bent ? EASED : EARLY, (n.down - last(c)) * 0.3),
          );
      }
    }
    live.push(n);
  }
  // A finger that slides in from nowhere starts beside the others that are down
  // by then, not on their far side: from how many frets away.
  for (const c of order) {
    const way = c.lead[5]?.s;
    if (!(way < 0)) continue;
    const near = order
      .filter(
        (o) =>
          o.down < c.down + 60 &&
          o.up > c.down + 20 &&
          o.lead[5]?.s !== way &&
          (way === -1 ? o.finger < c.finger : o.finger > c.finger),
      )
      .map(
        (o) => Math.abs(c.fret - o.fret) - 0.6 * Math.abs(c.finger - o.finger),
      );
    c.run = Math.max(0, Math.min(3, ...near));
  }
  // Bends borrow the free fingers behind the bending one.
  for (const lane of lanes)
    for (const c of lane)
      if (c.lead[5]?.b && !c.barre)
        for (let k = c.finger - 1, d = 1; k >= 0 && c.fret - d > 0; k--, d++) {
          const busy = lanes[k].some(
            (o) => o.down < c.up + 40 && o.up > c.start - 60,
          );
          // Near the top three of them do not fit side by side.
          if (busy || (d > 1 && x(c.fret - d) - x(c.fret) < 0.027)) break;
          (c.help ??= []).push({
            finger: k,
            fret: c.fret - d,
            start: c.start,
            down: c.start - 10,
            up: c.up,
            notes: [],
            low: c.low,
            high: c.high,
            barre: false,
            helps: c,
          });
        }
  for (const lane of lanes)
    for (const c of [...lane])
      if (c.help) for (const h of c.help) lanes[h.finger].push(h);
  for (const lane of lanes) lane.sort((a, b) => a.down - b.down);
  const all = lanes.flat();
  const starts = [
    ...new Set(all.filter((c) => !c.helps).map((c) => c.down)),
  ].sort((a, b) => a - b);
  return { lanes, starts, byNote, all };
}
// Fingertips are wider than the gaps between strings and high frets. Fingers
// that are down together and would overlap stand one behind the other, the
// lower one further from the wire. Sets `dx`, metres towards the nut, from which
// the solver starts.
export function stagger({ all }, neck, wide) {
  const row = [...all].sort((a, b) => a.down - b.down),
    pairs = [];
  let far = 0;
  for (const c of row) {
    const wire = neck.fretX(c.fret),
      ys = [c.low, c.high].map((s) => neck.stringY(s, wire));
    c.dx = 0;
    c.spot = {
      x: neck.pressX(c.fret),
      top: ys[0],
      end: ys[1],
      // A finger that only helps to push lines up behind the bending one,
      // wherever that is.
      most: c.helps
        ? 0.03
        : wire + (neck.fretX(c.fret - 1) - wire) * 0.84 - neck.pressX(c.fret),
    };
  }
  row.forEach((b, i) => {
    for (let j = i - 1; j >= far; j--) {
      const a = row[j];
      if (a.finger === b.finger || a.up <= b.down + 8) continue;
      const [p, q] = a.finger < b.finger ? [a, b] : [b, a],
        dy = Math.max(0, p.spot.end - q.spot.top, q.spot.end - p.spot.top),
        // Those that only help need not squeeze up.
        gap =
          (wide[p.finger] + wide[q.finger]) / 2 +
          (p.helps || q.helps ? 0.0014 : 0),
        // Tips that are strings apart still need room: the finger that reaches
        // further lies beside the other one. Most of all where that one is not
        // yet steep, two strings away.
        away = dy / STRING,
        need =
          gap * (away < 0.5 ? 1 : away < 1.5 ? 0.68 : away < 2.5 ? 1 : 0.74);
      if (p.spot.x - q.spot.x < need) pairs.push([p, q, need]);
    }
    while (far < i && row[far].up < b.down - 4000) far++;
  });
  for (let k = 0; k < 30; k++)
    for (const [p, q, need] of pairs) {
      const lack = need - (p.spot.x + p.dx - q.spot.x - q.dx);
      if (lack <= 0) continue;
      const back = Math.min(lack / 2, Math.max(0, p.spot.most - p.dx)),
        on = Math.min(lack - back, q.dx);
      p.dx += back;
      q.dx -= on;
    }
  // A finger that stays down moves over to its place in the next hold.
  const last = [];
  for (const c of row) {
    const was = last[c.finger];
    if (
      was &&
      c.down - was.up < 12 &&
      was.low === c.low &&
      (was.fret === c.fret || c.from === was)
    )
      ((was.then = c), (c.was = was));
    last[c.finger] = c;
  }
}
export function lastIndex(a, t, get = (x) => x) {
  let l = 0,
    h = a.length;
  while (l < h) {
    const m = (l + h) >> 1;
    if (get(a[m]) <= t) l = m + 1;
    else h = m;
  }
  return l - 1;
}
