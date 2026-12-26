// Practice tools: loop any passage, find riffs, ramp the speed, count in, keep
// time, explain each move, and line a recording up with the chart.
let loopRange = null, // [from ms, to ms, first bar, last bar]
  pulse = [], // every beat of the song: [ms, its number in the bar]
  counted = [], // the clicks of the count-in: [when, what to say]
  syncPoints = [];
const fingerNames = ["index", "middle", "ring", "pinky"];
const barEnd = (i) => song.bars[i + 1]?.[0] ?? song.dur;
const isOn = (id) => $(id).classList.contains("on");
const flip = (id) => {
  $(id).classList.toggle("on");
  $(id).setAttribute("aria-pressed", String(isOn(id)));
};

/* Riffs: the longest bar patterns that come back, then whatever is left. */
function barPrint(i) {
  const [start] = song.bars[i],
    end = barEnd(i),
    events = part[3];
  let print = "",
    count = 0;
  for (
    let j = ix(events, start - 1) + 1;
    j < events.length && events[j][0] < end - 1;
    j++, count++
  )
    print +=
      Math.round(((events[j][0] - start) / (end - start)) * 48) +
      ":" +
      events[j][2] +
      "/" +
      events[j][3] +
      " ";
  return { print, count };
}
function findRiffs() {
  const n = song.bars.length,
    prints = song.bars.map((_, i) => barPrint(i)),
    used = new Set(),
    riffs = [];
  for (const size of [8, 4, 2, 1]) {
    const seen = new Map();
    for (let i = 0; i + size <= n; i++) {
      const bars = prints.slice(i, i + size);
      if (!bars[0].count || bars.reduce((a, b) => a + b.count, 0) < 3) continue;
      const key = bars.map((b) => b.print).join("|"),
        list = seen.get(key) || [];
      if (!list.length || i >= list.at(-1) + size) list.push(i);
      seen.set(key, list);
    }
    for (const list of seen.values()) {
      const cover = [...Array(size)].map((_, d) => list[0] + d);
      // A one-bar vamp repeated four times is one bar to learn, not four.
      const bars = cover.map((b) => prints[b].print);
      const inner = [1, 2, 4].some(
        (p) => p < size && bars.every((b, d) => b === bars[d % p]),
      );
      if (list.length < 2 || inner || cover.some((b) => used.has(b))) continue;
      for (const at of list) for (let d = 0; d < size; d++) used.add(at + d);
      riffs.push({ from: list[0], to: list[0] + size - 1, times: list.length });
    }
  }
  for (let i = 0; i < n; i++) {
    if (used.has(i) || !prints[i].count) continue;
    let to = i;
    while (
      to + 1 < n &&
      to - i < 3 &&
      !used.has(to + 1) &&
      prints[to + 1].count
    )
      to++;
    riffs.push({ from: i, to, times: 1 });
    i = to;
  }
  return riffs.sort((a, b) => a.from - b.from);
}
function riffMenu() {
  const menu = $("riffs");
  menu.replaceChildren(new Option("Learn a riff…", ""));
  if (k > 1) return;
  // Named sections first, for the parts of them this instrument plays
  const marks = song.bars.flatMap((b, i) => (b[4] ? [i] : [])),
    group = (label) => {
      const g = document.createElement("optgroup");
      g.label = label;
      menu.append(g);
      return g;
    };
  if (marks.length > 1) {
    const g = group("Sections");
    marks.forEach((from, i) => {
      const to = (marks[i + 1] ?? song.bars.length) - 1,
        next = ix(part[3], song.bars[from][0] - 1) + 1;
      if (part[3][next]?.[0] < barEnd(to) - 1)
        g.append(
          new Option(
            song.bars[from][4] + " · bars " + (from + 1) + "–" + (to + 1),
            from + "-" + to,
          ),
        );
    });
  }
  const list = marks.length > 1 ? group("Riffs") : menu;
  for (const { from, to, times } of findRiffs().slice(0, 400)) {
    const name = song.bars.slice(0, from + 1).findLast((b) => b[4])?.[4];
    list.append(
      new Option(
        (to > from
          ? "Bars " + (from + 1) + "–" + (to + 1)
          : "Bar " + (from + 1)) +
          (times > 1 ? " · played " + times + "×" : "") +
          (name ? " · " + name : ""),
        from + "-" + to,
      ),
    );
  }
}
function loopBars(from, to) {
  loopRange = [song.bars[from][0], barEnd(to), from, to];
  repeat = true;
  seek(loopRange[0], true);
}
function loopEdge(which) {
  let [, , from, to] = (repeat && loopRange) || [0, 0, bar, bar];
  if (which) to = Math.max(bar, from);
  else from = bar;
  if (!which && (to < from || !loopRange)) to = from;
  loopRange = [song.bars[from][0], barEnd(to), from, to];
  repeat = true;
  seek(clamp(here(), loopRange[0], loopRange[1] - 1));
}
$("riffs").onchange = (e) => {
  if (!e.target.value) return;
  const [a, b] = e.target.value.split("-").map(Number);
  followAuto = false;
  $("follow").value = fi;
  loopBars(a, b);
  e.target.blur();
};
$("loopA").onclick = () => loopEdge(0);
$("loopB").onclick = () => loopEdge(1);

/* Speed, with an optional step up after every pass of the loop. */
function showSpeed(v) {
  speed = v;
  $("speed").value = v;
}
function setSpeed(v, at = here()) {
  showSpeed(clamp(Math.round(v * 100) / 100, 0.2, 1.2));
  seek(at);
}
const rampUp = (v) =>
  isOn("ramp") && v < 1 ? Math.min(1, Math.round(v * 100 + 5) / 100) : v;
$("ramp").onclick = () => {
  flip("ramp");
  if (isOn("ramp") && !repeat) $("loop").click();
  if (isOn("ramp") && speed > 0.95) setSpeed(0.6);
  // What is booked for the next pass has the wrong speed now.
  else if (playing && mode !== 2) goOn();
};

/* Count-in and click */
// They lie evenly in a bar unless it lists its own: then the tempo changes inside
// it, or it is a pickup, which has only the last beats of a bar or none.
function beatsOf(i) {
  const [start, n, , , , own] = song.bars[i],
    gap = (barEnd(i) - start) / n,
    all = own || Array.from({ length: n }, (_, b) => start + b * gap);
  return all.map((t, b) => [t, n - all.length + b]);
}
// A microphone hears the click, too. Far above all that a guitar plays it does no
// harm.
const highClick = () => ears.on && !bandMayPlay();
function tock(when, strong) {
  const o = ac.createOscillator(),
    a = gain(0),
    high = highClick(),
    loud = (strong ? 0.34 : 0.2) * (high ? 2 : 1);
  o.frequency.value = (strong ? 1760 : 1175) + (high ? 7600 : 0);
  a.gain.setValueAtTime(0, when);
  a.gain.linearRampToValueAtTime(loud, when + (high ? 0.003 : 0.001));
  a.gain.exponentialRampToValueAtTime(0.0001, when + 0.055);
  o.connect(a).connect(clicks());
  o.onended = () => {
    voices.delete(o);
    a.disconnect();
  };
  voices.add(o);
  o.start(when);
  o.stop(when + 0.06);
  return o;
}
// Counts from a beat 1 on: a bar, and more where bars are short or the music
// starts in the middle of one. Says when it starts.
function countBar() {
  if (!pulse.length) return ac.currentTime + SOON;
  const i = ix(pulse, pos + 1),
    n = song.bars[bar][1],
    [first, nr] = pulse[Math.max(0, i)],
    beat = (pulse[Math.max(0, i) + 1]?.[0] ?? song.dur) - first,
    // Beats from the last one until the music starts. A pickup starts ahead of
    // the first.
    into = (pos - first) / beat + (i < 0),
    onBeat = into * beat < 2;
  let count = (i < 0 ? nr + n - 1 : nr) + !onBeat;
  while (count < Math.max(3, n - 1)) count += n;
  const from = ac.currentTime + 0.06,
    gap = beat / speed / 1000;
  counted = Array.from({ length: count }, (_, j) => [
    from + j * gap,
    (j % n) + 1,
  ]);
  for (const [when, say] of counted) tock(when, say === 1);
  return from + (count - 1 + (onBeat ? 1 : into)) * gap;
}
let clicked = -1, // when the last click that is booked will sound
  clickKind = "",
  drift = 0; // how far the audio clock is ahead of a recording's
// Clicks are handed over even earlier than notes: nothing may hold them up.
function bookClicks() {
  const on = isOn("click") || taping || (timed() && !bandMayPlay()),
    kind = on ? (highClick() ? "high" : "normal") : "",
    now = ac.currentTime;
  if (kind !== clickKind) {
    for (const o of voices) if (o.click > now) o.stop();
    clicked = now;
    clickKind = kind;
  }
  if (!on) return;
  const until = now + (mode === 2 ? 0.3 : 1.2),
    // The beats from here to the end. `when` says when each one sounds.
    book = (from, when) => {
      for (let i = ix(pulse, from - 2) + 1; pulse[i]?.[0] < hi - 2; i++) {
        const at = when(pulse[i][0]);
        if (at > until) return;
        if (at < now - 0.065 || at < clicked + 0.015) continue;
        tock(Math.max(now, at), pulse[i][1] === 0).click = clicked = at;
      }
    };
  if (mode === 2) {
    if (local.paused || now < started) return;
    // Both clocks move in steps, so go by what they are apart on average. That of
    // a recording tells what you hear. A click has to leave earlier for that.
    const apart = now - local.currentTime / speed;
    drift = Math.abs(apart - drift) > 0.06 ? apart : mix(drift, apart, 0.1);
    const leave = drift - latency();
    return book(pos, (t) => leave + chartToAudio(t) / speed);
  }
  for (const [at, from, pace] of passes()) {
    if (at > until) return;
    book(
      from + Math.max(0, now - at) * 1000 * pace,
      (t) => at + (t - from) / 1000 / pace,
    );
  }
}
for (const id of ["countIn", "click"]) $(id).onclick = () => flip(id);

/* Coach: the current and the next move in words */
const stringName = (s) => {
  const n = part[2].length,
    name = openLetter(s);
  return s === n - 1 && n > 5
    ? "high " + name
    : s === 0 && n > 5
      ? "low " + name
      : name;
};
const steps = (semis) =>
  ({
    0.5: "a quarter step",
    1: "a half step",
    2: "a full step",
    3: "a step and a half",
    4: "two steps",
  })[Math.round(semis * 2) / 2] || +semis.toFixed(1) + " semitones";
function noteWords(e) {
  const f = e[5] || {},
    who =
      f.a === "tapping"
        ? "Tap with the picking hand,"
        : e.finger && e[3] > 0
          ? fingerNames[e.finger - 1][0].toUpperCase() +
            fingerNames[e.finger - 1].slice(1) +
            " finger,"
          : "";
  const where =
    e[3] < 0
      ? "muted " + stringName(e[2]) + " string"
      : e[3] === 0
        ? "open " + stringName(e[2]) + " string"
        : stringName(e[2]) + " string, fret " + fret(e[3]);
  const how = [];
  if (f.j === "H") how.push("hammer on, no pick");
  if (f.j === "P") how.push("pull off, flicking the string as you leave");
  if (f.b) {
    const top = Math.max(...f.b.filter((_, i) => i % 2)) / 2,
      neck = neckNow(),
      push = neck ? neck.bendPush(e[2], Math.max(1, e[3]), top) : 0;
    how.push(
      (f.b[1] ? "pre-bend " : "bend up ") +
        steps(top) +
        (push
          ? " (push " +
            (push * 1000).toFixed(0) +
            " mm " +
            (neck.bendDir(e[2]) > 0 ? "up" : "down") +
            ")"
          : "") +
        (f.b.at(-1) < Math.max(...f.b.filter((_, i) => i % 2))
          ? ", then release"
          : ""),
    );
  }
  if (f.s > 0 && f.d) how.push("slide to fret " + fret(e[3] + f.d));
  if (f.v) how.push("vibrato from the wrist");
  if (f.h)
    how.push(
      f.h === "NH"
        ? "touch above the fret wire, don't press"
        : names[f.h].toLowerCase(),
    );
  if (e[4] < 0) how.push("palm mute");
  if (f.o) how.push("let it ring");
  const line =
    (who ? who + " " : "") + where + (how.length ? ": " + how.join(", ") : "");
  return line[0].toUpperCase() + line.slice(1);
}
function moveWords(frame) {
  const notes = frame.incoming;
  let line;
  if (notes.length === 1) line = noteWords(notes[0]);
  else {
    const held = frame.slots
      .map((g, i) =>
        g && g.a.some((e) => notes.includes(e))
          ? fingerNames[i] +
            (g.a.length > 1 ? " barre " : " " + stringName(g.a[0][2]) + " ") +
            "fret " +
            fret(g.f)
          : null,
      )
      .filter(Boolean);
    const open = notes.filter((e) => e[3] === 0).length,
      dead = notes.filter((e) => e[3] < 0).length,
      ring = notes.length - dead;
    line = ring
      ? (ring > 1 ? ring + " strings: " : "One string: ") +
        [...held, open && open + " open", dead && dead + " muted"]
          .filter(Boolean)
          .join(", ") +
        (notes.some((e) => e[4] < 0) ? ", palm mute" : "")
      : "Muted strum over " + dead + " strings";
  }
  const pick = frame.strokes.length && !fingerBass();
  return (
    line +
    (pick
      ? frame.stroke > 0
        ? " · ↓\u00a0downstroke"
        : " · ↑\u00a0upstroke"
      : "")
  );
}
let coachKey = "";
function coach() {
  const frames = part.frames,
    on = !!frames?.length && k < 2;
  $("coach").hidden = !on;
  if (!on) return;
  const i = ix(frames, pos + 1),
    key = [si, fi, i, jam?.e[3], isOn("ramp"), !!neckNow()].join();
  if (key === coachKey) return;
  coachKey = key;
  $("nowMove").textContent = jam
    ? noteWords(jam.e)
    : i < 0
      ? "Get ready"
      : moveWords(frames[i][1]);
  $("nextMove").textContent = frames[i + 1]
    ? moveWords(frames[i + 1][1])
    : "End of the part";
  for (const line of $("coach").children) fitLine(line);
}

/* Recordings: every sync point pins one bar line to a moment in the audio. */
function chartToAudio(ms) {
  const p = syncPoints;
  if (!p.length) return ms / 1000 + +$("offset").value;
  if (p.length === 1) return p[0][1] + (ms - p[0][0]) / 1000;
  let i = clamp(ix(p, ms), 0, p.length - 2);
  const [a, b] = [p[i], p[i + 1]];
  return a[1] + ((ms - a[0]) * (b[1] - a[1])) / (b[0] - a[0]);
}
function audioToChart(s) {
  const p = syncPoints;
  if (!p.length) return (s - +$("offset").value) * 1000;
  if (p.length === 1) return p[0][0] + (s - p[0][1]) * 1000;
  let i = clamp(
    p.findLastIndex((q) => q[1] <= s),
    0,
    p.length - 2,
  );
  const [a, b] = [p[i], p[i + 1]];
  return a[0] + ((s - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
}
// Read by tests/human.mjs
window.stageSync = {
  set: (p) => (syncPoints = p),
  toAudio: chartToAudio,
  toChart: audioToChart,
};
const syncKey = () => "stage-sync-" + (song.id || song.name);
function showSync(save) {
  const n = syncPoints.length;
  $("syncInfo").textContent = n
    ? n + (n === 1 ? " sync point" : " sync points")
    : "Play, then press Starts now as that bar begins. Two or more points follow the band's tempo.";
  $("syncClear").hidden = !n;
  $("offset").disabled = !!n;
  if (save)
    try {
      localStorage.setItem(syncKey(), JSON.stringify(syncPoints));
    } catch {}
}
$("syncHere").onclick = () => {
  const i = clamp(Math.round(+$("syncBar").value) - 1, 0, song.bars.length - 1),
    ms = song.bars[i][0],
    s = local.currentTime;
  // Later bars must come later in the audio, or the map would run backwards.
  syncPoints = syncPoints.filter((p) => p[0] !== ms && p[0] < ms === p[1] < s);
  syncPoints.push([ms, s]);
  syncPoints.sort((a, b) => a[0] - b[0]);
  pos = ms;
  $("syncBar").value = Math.min(song.bars.length, i + 9);
  dirty = true;
  showSync(true);
};
$("syncClear").onclick = () => {
  syncPoints = [];
  $("syncBar").value = 1;
  showSync(true);
  seek(pos);
};

/* Hooks called by the player */
function practiceReset() {
  pulse = song.bars.flatMap((_, i) => beatsOf(i));
  loopRange = null;
  if (isOn("ramp")) flip("ramp");
  coachKey = "";
  try {
    syncPoints = JSON.parse(localStorage.getItem(syncKey())) || [];
  } catch {
    syncPoints = [];
  }
  $("syncBar").value = 1;
  showSync();
}
let riffKey = "";
function practiceFrame() {
  const key = si + "/" + fi;
  if (key !== riffKey) {
    riffKey = key;
    riffMenu();
  }
  $("practice").hidden = k > 1 && !channels.some((t) => t[1] < 2);
  $("riffs").hidden = k > 1;
  for (const b of $("bars").children)
    b.classList.toggle(
      "inLoop",
      !!loopRange &&
        +b.dataset.index >= loopRange[2] &&
        +b.dataset.index <= loopRange[3],
    );
  coach();
}
addEventListener("keydown", (e) => {
  if (
    ["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName) ||
    document.querySelector("dialog[open]") ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    jam
  )
    return;
  const act = {
    "[": () => loopEdge(0),
    "]": () => loopEdge(1),
    l: () => $("loop").click(),
    "-": () => setSpeed(speed - 0.05),
    "=": () => setSpeed(speed + 0.05),
    m: () => flip("click"),
    f: () => focusOn(6),
    n: () => neckFits() && $("neckToggle").click(),
  }[e.key.toLowerCase()];
  if (act && !e.repeat) act();
});

/* Paste a text tab */
$("pasteTab").onclick = () => {
  pause();
  $("library").close();
  $("paste").showModal();
};
$("pasteGo").onclick = () => {
  const text = $("pasteText").value;
  $("paste").close();
  openFiles([new File([text], "Pasted tab.txt", { type: "text/plain" })]);
};
