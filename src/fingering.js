function ringFor(e) {
  return e[3] < 0
    ? Math.min(58, e[1])
    : e[4] < 0
      ? Math.min(122, e[1])
      : Math.max(e[1], e[5]?.o || 0);
}
const CROWDED = 14; // the fret from which two fingertips are too wide for it
// What the fretting hand presses, lowest fret first
const pressed = (notes) =>
  notes
    .filter((e) => e[3] > 0 && e[5]?.a !== "tapping")
    .sort((a, b) => a[3] - b[3] || a[2] - b[2]);
// Group fretted notes into what each finger holds. One finger per note is the
// normal grip (open D is 1-2-3, a power chord 1-3-4). A finger lies across the
// lowest fret where that is easier, unless it would silence an open string.
// When four fingers are not enough it must, and then at higher frets as well.
function fretShapes(frets, notes) {
  const low = frets.filter((e) => e[3] === frets[0][3]),
    wide = low.length > 1 ? low.at(-1)[2] - low[0][2] : 0,
    lies =
      wide &&
      !low.some((e) => e[5]?.b) &&
      !notes.some((o) => o[3] === 0 && o[2] > low[0][2]) &&
      // Open D has two notes at one fret around a higher one.
      (low.length === frets.length || low.length > 2 || wide !== 2);
  let shapes;
  for (let level = lies ? 1 : 0; level < 3; level++) {
    shapes = [];
    for (let e of frets) {
      let u = shapes.at(-1);
      if (
        level &&
        u &&
        u.f === e[3] &&
        !u.a[0][5]?.b &&
        !e[5]?.b &&
        (level > 1 || u.f === frets[0][3]) &&
        !notes.some(
          (o) => o[2] > u.a[0][2] && o[2] < e[2] && o[3] >= 0 && o[3] < u.f,
        )
      )
        u.a.push(e);
      else shapes.push({ f: e[3], a: [e] });
    }
    if (shapes.length <= 4) break;
  }
  return uncrowd(shapes, notes);
}
// Three fingertips do not fit side by side behind one fret. Above the first
// finger, neighbouring strings then share one: a B chord is 1-3-3-3. Not where
// that would silence a thinner string.
function uncrowd(shapes, notes) {
  const out = [];
  for (const g of shapes) {
    const u = out.at(-1),
      crowd = shapes.filter((o) => o.f === g.f).length > 2,
      top = g.a.at(-1)[2];
    if (
      crowd &&
      g.f > shapes[0].f &&
      u?.f === g.f &&
      g.a[0][2] - u.a.at(-1)[2] === 1 &&
      ![...u.a, ...g.a].some((e) => e[5]?.b) &&
      !notes.some((o) => o[2] > top && o[3] >= 0 && o[3] < g.f)
    )
      out[out.length - 1] = { f: g.f, a: [...u.a, ...g.a] };
    else out.push(g);
  }
  return out;
}
// A tab may write two guitars on one beat. The hand takes what it can reach,
// a quarter of the string at most, where most of the notes are.
function reachable(notes) {
  const at = (e) => 1 - 2 ** (-e[3] / 12),
    frets = pressed(notes),
    sets = frets.map((low) =>
      notes.filter(
        (e) => e[3] <= 0 || (e[3] >= low[3] && at(e) - at(low) < 0.24),
      ),
    );
  return sets.reduce((a, b) => (b.length > a.length ? b : a), sets[0] || notes);
}
// Can one hand hold all of this? Frets are narrower higher up the neck.
function holds(notes, reach = 0) {
  const frets = pressed(notes);
  if (!frets.length) return true;
  const low = frets[0][3];
  return (
    frets.at(-1)[3] - low <= Math.max(reach, low < 7 ? 3 : 4) &&
    fretShapes(frets, notes).length <= 4
  );
}
// High up the neck there is no room for two fingertips side by side behind one
// fret. Unless both strings are struck together, one finger plays them in turn.
function crowds(on, e, struck) {
  return (
    e[3] >= CROWDED &&
    [-1, 1].some((d) => {
      const o = on.get(e[2] + d);
      return o?.[3] === e[3] && !struck.includes(o);
    })
  );
}
// A chord stays down while it is strummed or picked apart. Find the runs of
// attacks that one hand shape can play, so that every string keeps its finger
// until the chord changes: as few shapes as possible, easy ones first, changing
// on a bass note where there is a choice. Takes [ms, notes] for each attack and
// returns the grip it belongs to, or null.
function findGrips(hits) {
  const cost = [0], // of the best way to play the first n attacks
    run = [], // the run that ends there
    lasts = (notes) => Math.max(...notes.map((e) => e[0] + ringFor(e))),
    travels = (e) => e[5]?.b || e[5]?.s > 0 || e[5]?.a === "tapping",
    fixed = hits.map(([, notes]) => !notes.some(travels)),
    // Strings struck together, or left ringing into the next, make a chord.
    // Single notes that end as the next begins are a line.
    tied = hits.map(
      ([, notes], i) =>
        notes.length > 1 || lasts(notes) > (hits[i + 1]?.[0] ?? Infinity) + 40,
    );
  for (let i = 0; i < hits.length; i++) {
    const on = new Map(),
      first = hits[i][1].filter((e) => e[3] >= 0);
    let reach = 0,
      ties = 0,
      strummed = false;
    for (let j = i; j < hits.length && j < i + 64; j++) {
      const [at, notes] = hits[j],
        struck = notes.filter((e) => e[3] >= 0),
        own = pressed(notes),
        again = struck.every((e) => on.has(e[2]));
      if (
        j > i &&
        (at - hits[j - 1][0] > 2500 ||
          !fixed[i] ||
          !fixed[j] ||
          struck.some((e) => e[5]?.s < 0) ||
          struck.some((e) => on.has(e[2]) && on.get(e[2])[3] !== e[3]) ||
          struck.some((e) => !on.has(e[2]) && crowds(on, e, struck)))
      )
        break;
      for (const e of struck) if (!on.has(e[2])) on.set(e[2], e);
      const all = [...on.values()];
      if (own.length) reach = Math.max(reach, own.at(-1)[3] - own[0][3]);
      if (j > i && !again && !holds(all, reach)) break;
      strummed ||= own.length > 1;
      if (tied[j] || (j > i && again && (strummed || on.size > 2))) ties++;
      const frets = pressed(all),
        chord = fixed[i] && frets.length > 1 && ties * 2 > j - i;
      if (j > i && !chord) continue;
      const bass = Math.min(...on.keys()),
        total =
          cost[i] +
          4 +
          0.15 * fretShapes(frets, all).length ** 2 -
          (first.some((e) => e[2] === bass) ? 0.5 : 0);
      if (total < (cost[j + 1] ?? Infinity)) {
        cost[j + 1] = total;
        run[j + 1] = { i, end: j + 1, all, reach, chord };
      }
    }
  }
  const runs = [],
    grips = [];
  for (let j = hits.length; j; j = run[j].i) runs.unshift(run[j]);
  let grip = null;
  for (const { i, end, all, reach, chord } of runs) {
    // A long vamp is found in pieces. It is still one shape.
    const goes =
      chord &&
      grip &&
      hits[i][0] - hits[i - 1][0] <= 2500 &&
      all.every((e) => grip.all.some((o) => o[2] === e[2] && o[3] === e[3]));
    if (!goes) grip = chord ? { from: hits[i][0], all, reach } : null;
    if (grip) {
      grip.last = hits[end - 1][0];
      grip.to = Math.min(
        hits[end]?.[0] ?? Infinity,
        lasts(hits[end - 1][1]) + 1200,
      );
    }
    for (let j = i; j < end; j++) grips.push(grip);
  }
  return grips;
}
// Every chord gets a short list of playable fretting shapes.
// Solve the whole line, preserving a held string's finger across attacks.
function planTrack(tr) {
  const [name, type, tune, events] = tr;
  if (type > 1) return;
  let frames = [],
    held = new Map(),
    lastPick = -999,
    stroke = 1,
    pickNo = 0,
    prevRows = [],
    prevShapes = [],
    hits = [],
    // One note stands for every time its string is played in a grip.
    stands = new Map();
  let grid = microSong() ? 0.5 : 1;
  if (!events.length) return;
  for (let e of events) {
    e.finger = null;
    if (hits.at(-1)?.[0] === e[0]) hits.at(-1)[1].push(e);
    else hits.push([e[0], [e]]);
  }
  const grips = type || microSong() ? [] : findGrips(hits);
  for (let [p, [time, incoming]] of hits.entries()) {
    for (let [s, e] of held) if (time >= e[0] + ringFor(e) - 1) held.delete(s);
    for (let e of incoming) held.set(e[2], e);
    let notes = Array.from(held.values()),
      grip = grips[p] || null,
      before = grips[p - 1],
      own = pressed(incoming),
      // A slide or bend out of a chord starts with the fingers that hold it.
      leaves =
        !grip &&
        !!before?.shapes &&
        own.length > 0 &&
        own.every((e) => before.all.some((o) => covers(o, e))),
      slides = own.some((e) => e[5]?.s > 0),
      // A note left ringing does not keep the hand from moving on, unless it
      // is written to last.
      kept = notes.filter(
        (e) => e[0] === time || e[0] + e[1] > time + 60 || (leaves && !slides),
      ),
      shapes = grip?.shapes;
    if (leaves)
      shapes = before.shapes
        .map(({ f, a }) => ({
          f,
          a: kept.filter((e) => a.some((o) => covers(o, e))),
        }))
        .filter((g) => g.a.length);
    if (!shapes) {
      let all = grip ? grip.all : [];
      for (let e of kept) {
        e = stands.get(e) || e;
        if (
          !grip ||
          (!all.some((o) => o[2] === e[2]) && holds([...all, e], grip.reach))
        )
          all.push(e);
      }
      // A finger that the chords on both sides need stays put below a passing
      // note.
      if (before && grips[p + 1] && own.length === 1 && !own[0][5]?.b)
        for (let o of before.all)
          if (
            !grip &&
            o[3] > 0 &&
            o[3] < own[0][3] &&
            grips[p + 1].all.some((e) => covers(o, e)) &&
            !all.some((e) => e[2] === o[2]) &&
            holds([...all, o])
          )
            all.push(o);
      all = reachable(all);
      shapes = fretShapes(pressed(all), all);
      if (grip) Object.assign(grip, { all, shapes });
    }
    if (grip)
      for (let e of incoming)
        stands.set(
          e,
          grip.all.find((o) => o[2] === e[2]),
        );
    if (shapes.length > 4)
      shapes = shapes
        .sort((a, b) => +(b.a[0][0] === time) - +(a.a[0][0] === time))
        .slice(0, 4)
        .sort((a, b) => a.f - b.f);
    let strokes = incoming.filter((e) => !e[5]?.j && e[5]?.a !== "tapping");
    let explicit = strokes.find((e) => e[5]?.u)?.[5]?.u;
    if (strokes.length) {
      stroke = explicit
        ? explicit === 2
          ? 1
          : -1
        : time - lastPick <= (strokes.length > 1 ? 270 : 215)
          ? -stroke
          : 1;
      pickNo++;
      lastPick = time;
    }
    strokes.sort((a, b) => stroke * (a[2] - b[2]));
    let nextTime = hits[p + 1]?.[0] ?? time + 300,
      last = strokes.length - 1;
    let spread = Math.min(
      (nextTime - time) * 0.32,
      last > 0
        ? last *
            (/acoustic/i.test(name) ? 7.8 : explicit ? 6.1 : type ? 3 : 3.9)
        : 0,
    );
    for (let e of incoming) {
      let step = strokes.indexOf(e),
        delay = last > 0 && step >= 0 ? (spread * step) / last : 0;
      let touch = {
        count: strokes.length,
        delay,
        stroke,
        pickNo,
        order: step,
        weight: step > 0 ? 1 - 0.038 * step : 1,
      };
      e.touch = touch;
      if (e.cue) e.cue.touch = touch;
    }
    // The same chord shape somewhere else: the hand moves and the grip stays.
    const moved =
      shapes.length > 1 &&
      shapes.length === prevShapes.length &&
      shapes.every((g, j) => {
        const was = prevShapes[j];
        return (
          g.f - was.f === shapes[0].f - prevShapes[0].f &&
          g.a.length === was.a.length &&
          g.a.every(
            (e, i) =>
              e[2] - was.a[i][2] === shapes[0].a[0][2] - prevShapes[0].a[0][2],
          )
        );
      });
    // A chord shape moves between strings as a unit, a single line does not.
    const line = !grip && own.length === 1;
    const rows = [];
    function add(assign) {
      let rest = !assign.length;
      let fretted = assign.map((i, j) => shapes[j].f - i);
      let home = rest
        ? (prevRows[0]?.home ?? 4)
        : Math.max(grid, fretted.reduce((a, b) => a + b, 0) / assign.length);
      let cost = 0;
      // Frets narrow up the neck, so the same reach takes less of the hand.
      let reach = clamp(2 ** ((5 - home) / 12), 0.45, 1);
      for (let j = 0; j < assign.length; j++) {
        let slot = assign[j],
          g = shapes[j];
        cost += Math.abs(home + slot - g.f) * (type ? 0.95 : 0.75) * reach;
        if (g.a.length > 1) cost += [0, 4, 1.7, 2.1][slot];
        // The third finger bends best, backed by the two behind it.
        if (g.a.some((e) => e[5]?.b)) cost += [0.6, 0.1, -0.64, 1.2][slot];
        else if (g.a.some((e) => e[5]?.v))
          cost += slot === 2 ? -0.64 : slot === 0 ? 0.38 : 0.08;
        if (g.a.length === 1) cost += [0, 0.09, 0.06, 0.32][slot];
        // Skipping a fret between neighbouring fingers is a stretch.
        if (j)
          cost +=
            0.5 * Math.max(0, g.f - shapes[j - 1].f - (slot - assign[j - 1]));
      }
      let slots = [null, null, null, null];
      assign.forEach((slot, j) => (slots[slot] = shapes[j]));
      let best = Infinity,
        parent = null;
      for (let old of prevRows) {
        let value = old.score;
        const same =
          moved && assign.every((slot, j) => old.slots[slot] === prevShapes[j]);
        if (!rest)
          value += Math.abs(old.home - home) * (old.empty ? 0.3 : 0.73) * reach;
        for (let idx = 0; idx < 4; idx++) {
          let g = slots[idx];
          if (!g) continue;
          // Hopping one finger to another string at the same fret is slow, and it
          // lets go of a bend. The first finger can roll across. For a chord the
          // whole hand lifts.
          let was = old.slots[idx];
          if (
            !grip &&
            was?.f === g.f &&
            !g.a.some((e) => was.a.some((o) => o[2] === e[2]))
          )
            value += [...g.a, ...was.a].some((e) => e[5]?.b)
              ? 7
              : !line
                ? 0
                : idx
                  ? 1.6
                  : 0.2;
          // Side by side at one fret, the thinner string takes the higher finger.
          old.slots.forEach((o, at) => {
            if (
              line &&
              o?.f === g.f &&
              at !== idx &&
              Math.sign(g.a[0][2] - o.a[0][2]) === Math.sign(at - idx)
            )
              value += 1.2;
          });
          for (let e of g.a) {
            let oldSlot = old.str[e[2]];
            if (oldSlot == null) continue;
            let last = old.slots[oldSlot],
              held = leaves ? last.f === g.f : last.a.includes(e);
            if (held && idx !== oldSlot) value += 80;
            // A new chord is fingered the usual way, wherever it comes from.
            else if (last.f === g.f && idx !== oldSlot)
              value += same ? 0 : grip ? 0.6 : 3;
            else if (last.f !== g.f) {
              let d = g.f - last.f,
                leg = e[5]?.j;
              if (
                leg === "L" ||
                last.a.some((n) => n[5]?.s > 0 && n[5]?.d === d)
              )
                value += idx === oldSlot ? 0 : 18;
              else if (leg === "H" || leg === "P")
                value += Math.sign(idx - oldSlot) === Math.sign(d) ? 0 : 22;
              else if (
                !same &&
                !grip &&
                !before && // the hand lifts off a chord
                Math.abs(d) <= 3 &&
                Math.sign(d) !== Math.sign(idx - oldSlot)
              )
                value += 2.6;
            }
          }
        }
        if (value < best) {
          best = value;
          parent = old;
        }
      }
      let str = [];
      for (let j = 0; j < 4; j++)
        if (slots[j]) for (let e of slots[j].a) str[e[2]] = j;
      rows.push({
        home: rest && parent ? parent.home : home,
        str,
        slots,
        empty: rest,
        score: cost + (parent ? best : 0),
        parent,
      });
    }
    function walk(arr, low) {
      if (arr.length === shapes.length) {
        add(arr);
        return;
      }
      for (let j = low; j <= 4 - shapes.length + arr.length; j++)
        walk([...arr, j], j + 1);
    }
    walk([], 0);
    let hit =
      incoming.find((e) => e[5]?.a === "tapping") || strokes[0] || incoming[0];
    frames.push([
      time,
      { notes, incoming, hit, strokes, spread, stroke, pickNo, grip },
    ]);
    prevRows = rows;
    prevShapes = shapes;
  }
  let choice = prevRows.reduce((a, b) => (a.score <= b.score ? a : b));
  let goal = 4;
  for (let j = frames.length - 1; j >= 0; j--) {
    let frame = frames[j][1];
    if (!choice.empty) goal = choice.home;
    frame.home = choice.empty ? goal : choice.home;
    // What sounds under each finger, and in a grip also what it keeps down
    frame.slots = choice.slots.map((g) => {
      const a = g && frame.notes.filter((e) => g.a.some((o) => covers(o, e)));
      return a?.length ? { a, f: g.f } : null;
    });
    frame.slots.forEach((g, i) => g?.a.forEach((e) => (e.finger = i + 1)));
    for (let e of frame.incoming) e.grip = frame.grip;
    if (frame.grip) frame.grip.slots = choice.slots;
    choice = choice.parent;
  }
  // Compile independent paths. A hammer-on doesn't restart a pick stroke,
  // and a note on another string doesn't reset a resting finger's travel.
  tr.picks = frames.filter(
    ([, f]) => f.strokes.length || f.hit[5]?.a === "tapping",
  );
  tr.grips = frames.filter(([, f]) => f.slots.some(Boolean));
  tr.digits = [0, 1, 2, 3].map((i) => {
    let path = [];
    for (let j = 0; j < frames.length; j++) {
      const [time, frame] = frames[j],
        g = frame.slots[i];
      if (!g) continue;
      const old = path.at(-1)?.[1];
      const end = Math.min(
        frames[j + 1]?.[0] ?? Infinity,
        Math.max(...g.a.map((e) => e[0] + ringFor(e))),
      );
      if (
        old &&
        old.a.length === g.a.length &&
        old.a.every((e, n) => e === g.a[n])
      ) {
        old.until = end;
      } else {
        g.until = end;
        path.push([time, g]);
      }
    }
    return path;
  });
  tr.frames = frames;
}
const covers = (o, e) => o[2] === e[2] && o[3] === e[3];
function handGroup(t) {
  let frames = part.frames;
  return frames?.[Math.max(0, ix(frames, t))]?.[1];
}
// Where fingers are, one entry per string, and the ones that lie across several
const spotsOf = (slots) =>
  slots.flatMap((g, i) =>
    (g?.a || []).map((e) => ({ s: e[2], f: e[3], finger: i + 1, e })),
  );
const barsOf = (spots) =>
  [1, 2, 3, 4].flatMap((finger) => {
    const on = spots.filter((o) => o.finger === finger).map((o) => o.s);
    return on.length > 1
      ? [
          {
            f: spots.find((o) => o.finger === finger).f,
            from: Math.min(...on),
            to: Math.max(...on),
          },
        ]
      : [];
  });
// The neck right now: what sounds, what the hand keeps down around it, and the
// next places to go, at most `far` of them. A chord counts as one place. While
// a Jam pad is held, there is nothing but its note.
function handNow(far) {
  if (jam)
    return {
      ...{ live: [jam.e], held: [], ahead: [], bars: [], mutes: [] },
      home: jam.e[3],
    };
  const frames = part.frames || [],
    here = handGroup(pos),
    name = (o) => o.s + "/" + o.f,
    sounds = (e) => pos >= e[0] && pos - e[0] < heldFor(e),
    grip = pos >= here?.grip?.from && pos < here.grip.to ? here.grip : null,
    // What only rings on has no finger any more.
    live = (here?.notes || []).filter(
      (e) =>
        sounds(e) &&
        // Open, tapped, or out of the hand's reach
        (!e.finger || here.slots.some((g) => g?.a.includes(e))),
    ),
    seen = new Set(live.map((e) => name({ s: e[2], f: e[3] }))),
    down = spotsOf((grip || here)?.slots || []),
    held = grip ? down.filter((o) => !seen.has(name(o))) : [];
  held.forEach((o) => seen.add(name(o)));
  let i = ix(frames, pos + 1) + 1,
    last = grip;
  const again =
    grip && frames[i]?.[1].grip === grip ? frames[i][1].incoming : [];
  for (const o of held) o.soon = again.some((e) => covers(o.e, e));
  const ahead = [];
  for (; ahead.length < far && frames[i]?.[0] < pos + 4000; i++) {
    const next = frames[i][1];
    if (next.grip && next.grip === last) continue;
    last = next.grip;
    const spots = (
      last
        ? spotsOf(last.slots)
        : next.incoming
            .filter((e) => e[3] > 0)
            .map((e) => ({ s: e[2], f: e[3], finger: e.finger, e }))
    ).filter((o) => !seen.has(name(o)));
    spots.forEach((o) => seen.add(name(o)));
    if (spots.length) ahead.push({ spots, bars: barsOf(spots) });
    if (last && spots.length) break;
  }
  return {
    ...{ live, held, ahead, home: here?.home ?? 4 },
    bars: barsOf(down)
      .map((b) => ({
        ...b,
        lit: live.some(
          (e) => e[3] === b.f && e[2] >= b.from && e[2] <= b.to && e.finger,
        ),
      }))
      .filter((b) => grip || b.lit),
    // A muted stroke is over at once. Show it long enough to be seen.
    mutes: (here?.incoming || []).filter(
      (e) => e[3] < 0 && pos >= e[0] && pos - e[0] < 200,
    ),
  };
}
