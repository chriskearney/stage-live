// Your guitar and the tab, live. The tab can wait for you, the band can play
// along with you, and the coach takes you through a phrase until it is clean.
// follow.mjs does the listening. The coach and what has been learned so far are
// in coach.js.
const live = {
    mode: "off", // wait, along or coach
    ...{ f: null, made: "" }, // the follower, and which input it was made for
    ...{ groups: [], rounds: [], start: NaN }, // what it expects, by round
    ...{ round: null, laid: null }, // the round on show, and the part it is of
    marks: new Map(), // how every note went: hit, early, late, part, mute, miss
    ...{ lags: [], ticks: [], offs: [], streak: 0 },
    tuned: false, // something was right, so the guitar must be in tune
    slip: null, // the last mistake: { words, spots on the neck, at }
    ...{ words: "", act: null }, // what the bar says, and its button
    ...{ at: -1, clock: 0 }, // while waiting: where the tab stands
    deaf: 0, // until then nothing counts: something is being played to you
    guide: false, // hear your own part, too
    ...{ ending: 0, loudAt: 0 },
    curve: null, // your pitch, drawn over the guide
  },
  waiting = () => live.mode === "wait",
  timed = () => live.mode === "along" || live.mode === "coach",
  // Nothing is judged while you are tuning or listening to your takes.
  listening = () =>
    live.mode !== "off" && k < 2 && deck !== "training" && deck !== "takes",
  LOOSE = 0.045; // seconds off the beat that still count as on it

/* Switching between the modes */
async function setLive(mode) {
  if (mode === live.mode) return;
  if (mode !== "off") {
    if (k > 1)
      return notifyImport("Pick a guitar or a bass part to play along with.");
    if (taping) dropTake();
    if (tapMode) setTap(false);
    notePanelState(false);
    if (playing) pause();
    if (!(await openMic())) return;
    if (deck !== "player") setDeck("practice");
    followAuto = solo = false;
    $("follow").value = fi;
    tuneNotice();
  } else if (timed() && playing) pause();
  live.mode = mode;
  document.body.toggleAttribute("data-live", mode !== "off");
  for (const b of $("liveMode").children) press(b, b.dataset.live === mode);
  $("live").hidden = mode === "off";
  clearLive();
  if (mode === "coach") startCoach();
  if (mode === "along")
    tell(
      bandMayPlay()
        ? "Press Play. The band leaves your part to you."
        : "Press Play. Only a click sounds, so the microphone hears just you.",
    );
}
for (const b of $("liveMode").children)
  b.onclick = () => setLive(b.dataset.live);
// Forget what was expected and how it went.
function clearLive() {
  dropRounds();
  live.marks.clear();
  Object.assign(live, {
    ...{ round: null, laid: part, lags: [], ticks: [], offs: [], streak: 0 },
    ...{ slip: null, words: "", act: null, curve: null, at: -1 },
    tuned: false,
  });
  dirty = true;
}
function dropRounds() {
  live.f?.plan([], { free: waiting() });
  clearTimeout(live.ending);
  Object.assign(live, { groups: [], rounds: [], start: NaN, ending: 0 });
}
function tell(words, act = null) {
  live.words = words;
  live.act = act;
  dirty = true;
}
hearers.push((time, data) => {
  if (!listening() || (waiting() && (playing || time < live.deaf))) return;
  const low = freq(lowestNote()),
    made = [ac.sampleRate, low].join();
  if (live.made !== made) {
    live.made = made;
    live.f = new Follower(ac.sampleRate, { low });
    dropRounds();
  }
  for (const v of live.f.feed(time, data)) judge(v);
});
// What is played to you must not count as yours.
const deafen = (seconds) => {
  if (!bandMayPlay()) live.deaf = ac.currentTime + seconds;
};

/* What you are expected to play */
function groupsOf(from, to) {
  const list = written(part[3], part[2], [from, to], ratio);
  if (bypass)
    for (const n of list.flatMap((g) => g.notes))
      Object.assign(n, { bend: null, leg: false, vib: false, into: false });
  return list;
}
// Seconds from the start of the passage to a moment of the song
const secondsTo = (t, pace = speed) =>
  (mode === 2 ? chartToAudio(t) - chartToAudio(lo) : (t - lo) / 1000) / pace;
// A round through the passage. `start` is when it begins, on the clock that the
// input uses as well. Notes before `from` are left out.
function addRound(start, from = lo, pace = speed) {
  const list = groupsOf(from - 1, hi - 1),
    delay = lateness(),
    round = {
      ...{ start, delay, speed: pace, from, to: hi },
      ...{ first: live.groups.length, n: list.length, over: false },
      ...{ judged: 0, right: 0, heard: 0, lates: [] },
    };
  live.f.add(
    list.map((g) => ({
      ...{ ...g, at: start + delay + secondsTo(g.t, pace) },
      long: g.d / 1000 / pace,
    })),
  );
  live.groups.push(
    ...list.map((g) => ({ ...g, round, right: 0, judged: false })),
  );
  live.rounds.push(round);
  return round;
}
const resultsOf = (round) =>
  live.groups.slice(round.first, round.first + round.n);

/* Once per picture */
function liveFrame() {
  if (live.mode === "off") return;
  if (live.laid !== part) {
    clearLive();
    tutor.range = null;
  }
  if (listening() && live.f) {
    if (waiting()) waitFrame();
    else playFrame();
  }
  showLive();
  drawMeter();
}
// The tab stands where you are and moves on with every right note.
function waitFrame() {
  const now = performance.now(),
    dt = Math.min(60, now - live.clock);
  live.clock = now;
  if (playing) return void (live.at = -1);
  const { round } = live;
  if (!round || round.over || round.from !== lo || round.to !== hi) {
    dropRounds();
    live.round = addRound(0);
    live.at = -1;
  }
  const { f, groups } = live;
  if (!groups.length) return;
  // Somebody went elsewhere, or it has just begun.
  if (pos !== live.at) {
    const i = Math.max(
      0,
      groups.findIndex((g) => g.t > pos - 30),
    );
    f.go(i);
    live.slip = null;
    // What comes up again counts anew.
    for (const g of groups.slice(i)) {
      if (g.judged) {
        live.round.judged--;
        live.round.right -= g.right;
      }
      Object.assign(g, { judged: false, tried: false, right: 0 });
    }
  }
  const due = groups[f.due];
  if (due && pos !== due.t + 1) {
    const goal = due.t + 1;
    pos += (goal - pos) * (1 - Math.exp(-dt / 48));
    if (goal < pos || goal - pos < 5) pos = goal;
    dirty = true;
  }
  live.at = pos;
}
// The follower has to know when every note will come, also in the next round.
function playFrame() {
  if (!playing) {
    // Stopped halfway: the rest will not be played.
    if (live.rounds.length && !live.ending) dropRounds();
    return;
  }
  // A recording says only roughly how far it is, and that is what you hear: it
  // left as much earlier as the sound takes.
  const near = (a, b) => Math.abs(a - b) < (mode === 2 ? 0.08 : 0.005),
    start =
      mode === 2
        ? Math.max(ac.currentTime, started) +
          (chartToAudio(lo) - local.currentTime) / speed -
          latency()
        : started + (lo - anchor) / 1000 / speed,
    again = start + secondsTo(hi);
  if (!near(start, live.start)) {
    let next = live.rounds.find((r) => near(r.start, start));
    if (!next) {
      dropRounds();
      live.slip = null;
      if (live.mode === "along") tell("");
      next = addRound(start, Math.max(lo, pos - 1));
    }
    const step = 10 * speed;
    live.start = start;
    live.round = next;
    live.curve = {
      ...{ from: next.from, step, read: 0 },
      midi: new Float32Array(Math.ceil((hi - next.from) / step) + 60).fill(NaN),
    };
  }
  const soon = repeat && live.mode === "along" && hi - pos < 1200 * speed;
  if (soon && !live.rounds.some((r) => near(r.start, again)))
    addRound(again, lo, rampUp(speed));
  drawYou();
  // Is anything coming in at all?
  const now = performance.now();
  if (decibels(ears.peak) > -50 || !live.loudAt) live.loudAt = now;
  if (now - live.loudAt < 7000) return;
  live.loudAt = now;
  tell(...noSound);
}
const noSound = [
  "Your guitar is not coming through.",
  ["Check the input", () => $("mic").click()],
];
// Your pitch, laid over the guide
function drawYou() {
  const { curve, round, f } = live;
  for (const { t, midi } of f.ear.frames) {
    if (t <= curve.read) continue;
    curve.read = t;
    const ms = lo + (t - round.start - round.delay) * 1000 * speed;
    if (mode !== 2 && ms >= curve.from)
      join(curve.midi, curve, Math.round((ms - curve.from) / curve.step), midi);
  }
}
// While waiting there is no time to lay it out in: only the pitch right now
function youNow() {
  const last = waiting() && !playing && live.f?.ear.frames.at(-1);
  return last && ears.time - last.t < 0.15 ? last.midi : NaN;
}
// Called when the music ends. The last notes are still on their way in.
function liveEnded() {
  if (!timed()) return;
  live.ending = setTimeout(
    () => {
      live.ending = 0;
      if (playing || !timed()) return;
      const { round } = live;
      if (!round) return;
      roundOver(round);
      if (live.mode === "coach") coachOn(round);
    },
    420 + 1000 * lateness(),
  );
}

/* How it went */
function judge(v) {
  const g = live.groups[v.i];
  if (!g) return;
  const { round, notes } = g,
    { marks } = live;
  // How far a bend got is known once it is over.
  if (v.hit == null && !v.wrong) {
    if (Math.abs(v.bend) < 0.36) return;
    marks.set(notes[0].e, "part");
    live.slip = slipOf(g, v);
    dirty = true;
    return;
  }
  if (g.judged) return;
  dirty = true;
  if (waiting() && live.words) tell("");
  if (v.hit) {
    const off = v.strings || [],
      how = waiting()
        ? g.tried
          ? "part"
          : "hit"
        : timing(round, v.late, notes);
    for (const n of notes) {
      const s = off.find((o) => o.string === n.string);
      marks.set(n.e, !s ? how : s.heard == null ? "mute" : "miss");
    }
    // A chord with a wrong finger is half of one.
    g.right = g.tried ? 0 : off.some((s) => s.heard != null) ? 0.5 : 1;
    live.streak = g.right === 1 ? live.streak + 1 : 0;
    // In time there is no time to read: the last mistake stays for a moment.
    if (off.length) live.slip = slipOf(g, v);
    else if (waiting()) live.slip = null;
    live.offs = [];
    live.tuned = true;
    round.heard++;
  } else if (v.wrong || v.hit === false) {
    if (v.hit === false) for (const n of notes) marks.set(n.e, "miss");
    if (v.heard != null || v.by || v.strings || v.bend != null) round.heard++;
    g.tried = true;
    live.streak = 0;
    live.slip = slipOf(g, v);
    allOff(g, v);
    if (v.wrong) return;
  }
  round.right += g.right;
  round.judged++;
  g.judged = true;
  writeDown(g);
  if (waiting() ? v.i === live.groups.length - 1 : round.judged === round.n)
    roundOver(round);
}
const midOf = (list) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;
// Early or late? Until the timing test has been done, what all your notes have
// in common is taken for the delay of the input.
const tested = () => keep("timed." + ears.name) === "on";
function timing(round, late, notes) {
  if (late == null) return "hit";
  round.lates.push(late);
  live.lags = [...live.lags.slice(-23), round.delay + late];
  const usual = tested() ? round.delay : midOf(live.lags),
    off = round.delay + late - usual,
    sure = tested() || live.lags.length > 5;
  live.ticks = [...live.ticks.slice(-11), off];
  if (!sure || Math.abs(off) < LOOSE + (notes.length > 2 ? 0.015 : 0))
    return "hit";
  return off < 0 ? "early" : "late";
}
// What went wrong, in words, and where on the neck that was
const howMany = (n, thing) =>
  (["no", "one", "two", "three", "four", "five", "six"][n] || n) +
  " " +
  thing +
  (n === 1 ? "" : "s");
function slipOf({ notes }, { strings, by, bend, heard }) {
  const { e, string, midi } = notes[0],
    tune = part[2],
    at = performance.now(),
    slip = (words, spots = []) => ({ words, spots, at }),
    place = (f) => (f ? "fret " + fret(f) : "open"),
    writtenFret = (s) => notes.find((n) => n.string === s).e[3];
  if (strings) {
    const wrong = strings.filter((s) => s.heard != null);
    if (wrong.length) {
      const [{ string: s, heard: m }] = wrong;
      return slip(
        "The " +
          stringName(s) +
          " string: " +
          place(writtenFret(s)) +
          ", not " +
          place(m - tune[s]),
        wrong.map((o) => ({ s: o.string, f: o.heard - tune[o.string] })),
      );
    }
    const names = strings.map((o) => stringName(o.string));
    return slip(
      "The " +
        names.join(" and ") +
        (names[1] ? " strings do" : " string does") +
        " not ring",
      strings.map((o) => ({ s: o.string, f: writtenFret(o.string) })),
    );
  }
  if (by)
    return slip(
      "All of it is " +
        howMany(Math.abs(by), "fret") +
        (by > 0 ? " too high" : " too low"),
      notes
        .filter((n) => n.e[3] > 0)
        .map((n) => ({ s: n.string, f: n.e[3] + by })),
    );
  if (bend != null)
    return slip(
      bend < 0
        ? "Bend it further: " + steps(-bend) + " to go"
        : "Bent " + steps(bend) + " too far",
    );
  if (heard == null) return null;
  const off = heard - midi,
    whole = Math.round(off),
    f = e[3] + whole;
  if (!whole)
    return slip(
      "The right fret, but " +
        Math.round(Math.abs(off) * 100) +
        " cents " +
        (off < 0 ? "flat" : "sharp"),
    );
  if (whole % 12 === 0)
    return slip(
      "The right note, but an octave too " + (off > 0 ? "high" : "low"),
    );
  if (notes[0].bend && Math.abs(off - notes[0].bend[1]) < 0.5)
    return slip("The right pitch, but bend up to it from " + place(e[3]), [
      { s: string, f },
    ]);
  // The same fret on the string beside it
  const beside = [string - 1, string + 1].find(
    (s) => tune[s] != null && Math.abs(tune[s] + e[3] - heard) < 0.5,
  );
  if (beside != null)
    return slip(
      timed()
        ? "The " + stringName(string) + " string, not the " + stringName(beside)
        : "That was the " +
            stringName(beside) +
            " string. Go to the " +
            stringName(string),
      [{ s: beside, f: e[3] }],
    );
  if (f < 0 || f > 24)
    return slip(
      "That was " + pitch(Math.round(heard)) + ", not " + pitch(midi),
    );
  // In time it is too late to go anywhere.
  if (timed())
    return slip(
      "The " +
        stringName(string) +
        " string: " +
        place(e[3]) +
        ", not " +
        place(f),
      [{ s: string, f }],
    );
  return slip(
    "That was " +
      (f ? "fret " + fret(f) : "the open string") +
      ". Go " +
      howMany(Math.abs(whole), "fret") +
      (whole > 0 ? " lower" : " higher"),
    [{ s: string, f }],
  );
}
// The same distance off from the first note on, or for long: the guitar is tuned
// another way.
function allOff({ notes }, { heard, by }) {
  const off = by || (heard == null ? 0 : Math.round(heard - notes[0].midi)),
    offs = (live.offs = [...live.offs, off].slice(live.tuned ? -10 : -3));
  if (!off || Math.abs(off) > 3 || offs.length < (live.tuned ? 10 : 3)) return;
  if (offs.some((v) => v !== off)) return;
  live.offs = [];
  notifyImport(movedBy(off) + ".", false, ["Open the tuner", openTuner]);
}

/* The end of a round */
function roundOver(round) {
  if (round.over || !round.n) return;
  round.over = true;
  const { lates, delay } = round;
  // The next rounds and takes count on what this input really needs.
  if (lates.length > 7 && !tested()) learnLateness(delay + midOf(lates));
  saveBook();
  const share = round.right / round.n;
  if (waiting()) {
    // And from the top again. A note or two say nothing yet.
    pos = lo;
    const { judged, right, n } = round;
    if (judged < Math.min(4, n)) return tell("");
    return tell(
      right === n
        ? "Every note at the first try! Now in time?"
        : Math.floor(right) + " of " + judged + " at the first try.",
      ["Play along", () => setLive("along")],
    );
  }
  if (live.mode !== "along") return;
  if (!round.heard) return tell(...noSound);
  const weak = weakest(round);
  tell(
    [
      share === 1 ? "Every note!" : percent(share) + " right.",
      round.better &&
        (round.speed > 0.99
          ? "Learned!"
          : "Clean at " + percent(round.speed) + " speed."),
      evenness(round),
      weak && "Weakest: " + weak.name + ".",
    ]
      .filter(Boolean)
      .join(" "),
    weak && ["Loop that", () => loopSpot(weak)],
  );
}
function evenness({ lates }) {
  if (lates.length < 6) return "";
  const usual = midOf(lates),
    wide = midOf(lates.map((v) => Math.abs(v - usual)));
  return tested() && Math.abs(usual) > 0.025
    ? "Mostly " + (usual < 0 ? "early." : "late.")
    : wide < 0.018
      ? "Right on the beat."
      : wide > 0.045
        ? "Uneven in time."
        : "";
}
// The group of notes that went worst, if one was bad
function weakest(round) {
  const all = resultsOf(round),
    spots = splitGroups(attacks(part[3], part[2], round.from - 1, round.to - 1))
      .map((list) => {
        const from = list[0].t,
          last = list.at(-1),
          mine = all.filter((g) => g.t >= from && g.t <= last.t);
        return {
          ...{ name: nameGroup(list), from, to: last.t + last.d },
          share: mine.reduce((a, g) => a + g.right, 0) / (mine.length || 1),
        };
      })
      .sort((a, b) => a.share - b.share);
  return spots.length > 1 && spots[0].share < 0.75 ? spots[0] : null;
}
async function loopSpot(spot) {
  await setLive("along");
  if (playing) pause();
  loopRange = spotRange(spot);
  repeat = true;
  pos = loopRange[0];
  if (speed > 0.75) setSpeed(0.75);
  toggle();
}

/* The bar above the tab */
const meter = $("liveMeter"),
  meterPen = meter.getContext("2d");
let liveKey = "",
  meterKey = "",
  hearAct = null;
function showLive() {
  const { round, slip, streak } = live,
    due = live.groups[live.f?.due],
    judged = round?.judged || 0,
    // A mistake is news for a moment, or for as long as the tab waits.
    news =
      slip && (waiting() || performance.now() - slip.at < 2600)
        ? slip.words
        : "";
  hearAct = waiting()
    ? ["Hear it", hearDue]
    : bandMayPlay()
      ? ["Guide " + (live.guide ? "on" : "off"), hearGuide]
      : [
          layout ? "Headphones" : "I wear headphones",
          () => $("phones").click(),
        ];
  const key = [
    ...[live.mode, judged, round?.right, streak, news, live.words],
    ...[live.act?.[0], hearAct[0], live.f?.due, tutor.speed, bookTurn],
  ].join();
  if (key === liveKey) return;
  liveKey = key;
  const share = round && judged ? round.right / judged : NaN;
  $("liveScore").textContent = waiting()
    ? round
      ? (live.f.due ?? round.n - 1) + 1 + " / " + round.n
      : "–"
    : share === share
      ? percent(share)
      : "–";
  $("liveScore").style.color = share === share ? gradeColor(share) : "";
  $("liveStreak").textContent = streak > 2 ? streak + " in a row" : "";
  $("liveSays").textContent =
    news || live.words || (waiting() && due ? nowWords() : "");
  $("liveSays").classList.toggle("bad", !!news);
  fitLine($("liveSays"));
  $("liveDo").hidden = !live.act;
  $("liveDo").textContent = live.act?.[0];
  $("liveHear").textContent = hearAct[0];
  $("liveSkip").hidden = !waiting();
  meter.hidden = waiting();
  showSteps();
}
const nowWords = () => {
  const { frames } = part,
    i = ix(frames, live.groups[live.f.due].t + 1);
  return frames[i] ? moveWords(frames[i][1]) : "";
};
// While the tab waits, only the note that is due sounds.
const heldFor = (e) => (waiting() && !playing ? 3 : ringFor(e));
// The last dozen strokes, before and after the beat
function drawMeter() {
  const key = [live.ticks, meter.clientWidth, meter.clientHeight].join();
  if (meter.hidden || key === meterKey) return;
  meterKey = key;
  const g = meterPen,
    [w, h] = fresh(meter, g),
    x = (off) => w / 2 + clamp(off / 0.13, -1, 1) * (w / 2 - 6),
    y = h - 11;
  g.fillStyle = "#5fe3c426";
  g.beginPath();
  g.roundRect(x(-LOOSE), y - 9, x(LOOSE) - x(-LOOSE), 18, 4);
  g.fill();
  g.fillStyle = "#ffffff22";
  g.fillRect(4, y - 0.5, w - 8, 1);
  g.fillStyle = "#ffffff66";
  g.fillRect(w / 2 - 0.5, y - 9, 1, 18);
  say(g, "early", 5, 7, "#a4978a", face(12, 600), "left");
  say(g, "late", w - 5, 7, "#a4978a", face(12, 600), "right");
  live.ticks.forEach((off, i, all) => {
    g.globalAlpha = 0.15 + 0.85 * ((i + 1) / all.length) ** 2;
    g.fillStyle = Math.abs(off) < LOOSE ? "#5fe3c4" : "#ffb55a";
    g.beginPath();
    g.roundRect(x(off) - 1.5, y - 8, 3, 16, 1.5);
    g.fill();
  });
  g.globalAlpha = 1;
}
// Hear what is due.
function hearDue() {
  const due = live.groups[live.f?.due];
  if (!due) return;
  audio();
  silence();
  deafen(1.4);
  for (const { e } of due.notes) {
    const cue = [...e.cue];
    cue[1] = Math.min(cue[1], 1000 * speed);
    cue.touch = e.cue.touch;
    sound(cue, ac.currentTime + 0.03);
  }
}
function hearGuide() {
  live.guide = !live.guide;
  if (playing) goOn();
  dirty = true;
}
$("liveDo").onclick = () => {
  const [, act] = live.act;
  tell("");
  act();
};
$("liveHear").onclick = () => hearAct[1]();
$("liveEnd").onclick = () => setLive("off");
$("liveSkip").onclick = () => {
  const next = live.groups[live.f?.due + 1];
  seek(next ? next.t : lo);
};

/* On the tab and on the neck: how the notes went, as [fill, ink, line] */
const MARK_INK = {
  hit: ["#43d3b0", "#04231b", "#a9f5df"],
  early: ["#ffb84a", "#2b1c04", "#ffe2ae"],
  late: ["#ffb84a", "#2b1c04", "#ffe2ae"],
  part: ["#ffb84a", "#2b1c04", "#ffe2ae"],
  miss: ["#d8432c", "#fff4ec", "#ffa28d"],
  mute: ["#3a1711", "#ffb4a2", "#e2503a"],
};
// While you play, only up to where you are.
const markOf = (e) =>
  live.mode === "off" || ((playing || waiting()) && e[0] >= pos)
    ? null
    : MARK_INK[live.marks.get(e)];
// You missed this one last time, and it is coming up again.
const missedBefore = (e) =>
  live.mode !== "off" && e[0] >= pos && live.marks.get(e) === "miss";
// Where your finger was when it went wrong
const slipSpots = () =>
  live.mode !== "off" &&
  live.slip &&
  (waiting() || performance.now() - live.slip.at < 1500)
    ? live.slip.spots
    : [];
addEventListener("keydown", (e) => {
  if (
    /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) ||
    document.querySelector("dialog[open]") ||
    [e.ctrlKey, e.metaKey, e.altKey, e.repeat, !!jam].includes(true)
  )
    return;
  const to = { w: "wait", a: "along", c: "coach" }[e.key.toLowerCase()];
  if (to) setLive(to === live.mode ? "off" : to);
});
