// Takes: recording a phrase, scoring it, and playing it back.
let taping = null, // the take being recorded
  current = null, // the take on show
  takeOn = false, // B: hear the take in place of the guide
  takeNode = null,
  takeRows = [];
const LEAD = 0.12, // seconds kept before the first note
  LEAP = 1.3; // semitones no string can slide between two readings

/* What should have been heard */
function guideGroups([from, to], rate = speed) {
  const all = attacks(part[3], part[2], from - 1, to - 1),
    real = all.filter((a) => !a.notes.every((n) => n.dead));
  const notes = real.map((a, i) => {
    const next = real[i + 1]?.t ?? to,
      e = a.top.e,
      ring = Math.max(60, Math.min(a.d, next - a.t)),
      pitches = a.notes.filter((n) => !n.dead).map((n) => n.midi),
      part = ring / a.d,
      f = bypass ? {} : e[5] || {},
      // A harmonic sounds far above its fret.
      midi = a.top.midi + (f.h === "NH" ? 12 * Math.log2(ratio(e)) : 0);
    return {
      ...{ e, midi, at: LEAD + (a.t - from) / 1000 / rate },
      long: ring / 1000 / rate,
      pull: (u) => motion(e, u * part).reduce((p, q) => p + q),
      line: (u) =>
        lineAt(f.b, u * part) + lineAt(f.w, u * part) + slide(f, u * part),
      top: bendTop(f),
      vib: !!f.v,
      leg: f.j,
      chord: pitches.length > 1 ? pitches : null,
    };
  });
  const byEvent = new Map(notes.map((n, i) => [n.e, i]));
  return splitGroups(all).map((list) => {
    const at = list.map((a) => byEvent.get(a.top.e));
    return {
      ...{ name: nameGroup(list), first: at[0], last: at.at(-1) },
      ...{ from: list[0].t, to: list.at(-1).t + list.at(-1).d },
      notes: at.map((i) => notes[i]),
    };
  });
}
const pushFor = (n, semis) =>
  neckNow()?.bendPush(n.e[2], Math.max(1, n.e[3]), semis) || 0;
const hearingRange = () => {
  const low = freq(Math.min(...part[2]) - 2);
  return { low, high: 1500, span: spanFor(low) };
};

/* Recording */
async function record() {
  if (taping) return stopRecording();
  if (deck === "training") return recordDrill();
  if (k > 1)
    return notifyImport(
      "Takes are scored for guitar and bass. Pick one of those parts.",
    );
  if (mode === 2)
    return notifyImport(
      "Set Sound back to Simulation in Tools to record a take.",
    );
  pause();
  if (live.mode === "coach") setLive("off");
  if (await openMic()) startTake();
}
$("record").onclick = record;
$("phones").onclick = () => press("phones", !isOn("phones"));
function startTake(pcm = null) {
  const range = loopRange || rangeOf(phraseList[phraseAt(pos)]);
  if ((range[1] - range[0]) / speed > 90000)
    return notifyImport(
      "Pick a phrase first. Takes are at most 90 seconds long.",
    );
  if (!guideGroups(range).length)
    return notifyImport("There is nothing to play here. Pick another phrase.");
  setTap(false);
  loopRange = range;
  current = null;
  takeOn = false;
  marked = null;
  taping = {
    ...{ range, speed, pcm, blocks: [], live: [] },
    late: pcm ? 0 : lateness(),
  };
  document.body.dataset.rec = "";
  $("record").lastElementChild.textContent = "Stop";
  pos = range[0];
  hi = range[1];
  if (!playing) toggle();
  taping.start = started;
  taping.rolling = true;
  if (pcm) playPcm(pcm, 44100, started, LEAD, 1);
  showScores();
}
function tapingOff() {
  taping = null;
  delete document.body.dataset.rec;
  $("record").lastElementChild.textContent = "Record";
  $("says").textContent = "";
  dirty = true;
}
function dropTake() {
  if (!taping) return;
  tapingOff();
  if (playing) pause();
}
// Stopping early keeps the part you played.
function stopRecording() {
  const t = taping;
  if (!t.rolling || ac.currentTime < started || pos - t.range[0] < 300)
    return dropTake();
  t.range = [t.range[0], pos, t.range[2], ix(song.bars, pos)];
  t.early = true;
  pause();
  endTake();
}
// Called when the music ends. The last note is still on its way in.
function endTake() {
  const t = taping;
  t.rolling = false;
  setTimeout(() => {
    if (taping !== t) return;
    const pcm = t.pcm || collectTake(t);
    tapingOff();
    keepTake({
      ...{ pcm, rate: t.pcm ? 44100 : ac.sampleRate, demo: !!t.pcm },
      ...{ range: t.range, speed: t.speed },
    });
  }, 420);
}
function collectTake({ blocks, start, range, speed }) {
  const rate = ac.sampleRate,
    long = LEAD + (range[1] - range[0]) / 1000 / speed + 0.4,
    pcm = new Float32Array(Math.ceil(long * rate));
  for (const [time, data] of blocks) {
    const at = Math.round((time - start + LEAD) * rate);
    if (at + data.length <= 0 || at >= pcm.length) continue;
    const from = Math.max(0, -at);
    pcm.set(
      data.subarray(from, Math.min(data.length, pcm.length - at)),
      at + from,
    );
  }
  return pcm;
}
function demoTake() {
  if (k > 1) return notifyImport("Pick a guitar part for the demo take.");
  if (deck === "training" || deck === "studio") setDeck("practice");
  pause();
  $("notice").hidden = true;
  audio();
  const range = loopRange || rangeOf(phraseList[phraseAt(pos)]),
    notes = guideGroups(range).flatMap((g) => g.notes);
  if (!notes.length)
    return notifyImport("There is nothing to play here. Pick another phrase.");
  loopRange = range;
  startTake(
    pluck(
      demoVoices(notes),
      LEAD + (range[1] - range[0]) / 1000 / speed + 0.4,
      44100,
    ),
  );
}
$("demoTake").onclick = demoTake;

/* Scoring */
// Picking makes the reading jump for a few hundredths of a second. Leave such
// specks out of the picture.
function tidy(midi) {
  const out = Float32Array.from(midi);
  for (let i = 1, from = 0; i <= midi.length; i++) {
    if (Math.abs(midi[i] - midi[i - 1]) < LEAP) continue;
    if (i - from < 5) out.fill(NaN, from, i);
    from = i;
  }
  return out;
}
function scoreTake(take) {
  const groups = guideGroups(take.range, take.speed),
    r = grade({
      ...{ pcm: take.pcm, rate: take.rate, groups },
      ...{ push: pushFor, range: hearingRange() },
    }),
    step = r.track.hop * 1000 * take.speed,
    from = take.range[0] - (LEAD + r.lag) * 1000 * take.speed,
    midi = r.track.midi;
  // Draw a pitch heard an octave off where the note really is.
  for (const n of groups.flatMap((g) => g.notes))
    for (
      let i = Math.ceil((n.at + r.lag) / r.track.hop);
      i < (n.at + r.lag + n.long) / r.track.hop;
      i++
    ) {
      const off = midi[i] - n.midi,
        turns = Math.round(off / 12);
      if (turns && Math.abs(off - turns * 12) < 4) midi[i] -= turns * 12;
    }
  return Object.assign(take, {
    ...{ lag: r.lag, score: r.score, heard: r.heard, move: r.move },
    curve: { from, step, midi: tidy(midi) },
    parts: r.parts.map((p, i) => ({
      ...{ name: p.name, score: p.score, tips: p.tips },
      ...{ first: groups[i].first, last: groups[i].last },
      ...{ from: groups[i].from, to: groups[i].to },
    })),
  });
}
async function keepTake(take) {
  scoreTake(take);
  if (!take.heard) {
    notifyImport(
      "Nothing was heard. Check that the right microphone or input is chosen, and that your guitar is loud enough.",
    );
    return;
  }
  if (!take.demo && !tested()) learnLateness(take.lag);
  Object.assign(take, {
    ...{ song: song.id || song.name, part: part[0], at: Date.now() },
    name: chosen()
      .filter((s) => s !== "A–B")
      .join(" "),
  });
  take.id = await takeShelf.save(take).catch(() => 0);
  await takesFor();
  scoresUp = !!layout;
  showTake(takeRows.find((t) => t.id && t.id === take.id) || take);
  if (deck !== "takes" && !layout)
    $("scores").scrollIntoView({
      block: "nearest",
      behavior: still.matches ? "auto" : "smooth",
    });
}
function showTake(take) {
  current = take;
  marked = null;
  if (take) {
    const j = channels.findIndex((t) => t[0] === take.part);
    if (j >= 0 && j !== fi) focus(j);
    if (!take.curve) scoreTake(take);
    // Go there first: a passage is let go when the playhead is outside it.
    loopRange = [...take.range];
    pos = take.range[0];
    setSpeed(take.speed, pos);
  } else takeOn = false;
  showScores();
  showTakes();
  dirty = true;
}
// The whole take is too high or too low: say so once, with the way out.
const movedBy = (move) =>
    "Everything sounds " +
    steps(Math.abs(move)) +
    (move > 0 ? " higher" : " lower") +
    " than the tab",
  retune = () =>
    "Tune to " +
    spell(part[2]) +
    " with the fork beside the part, or check the fret you start on.";
const percent = (v) => Math.round(v * 100) + "%",
  gradeColor = (v) =>
    v >= 0.85 ? "#5fe3c4" : v >= 0.6 ? "#ffb55a" : "#ff8a68";
let card = 0;
// On a small screen they are a sheet, which comes up when you ask for it.
function placeScores() {
  const on =
    !!current?.parts?.length && ["practice", "player", "takes"].includes(deck);
  $("scores").hidden = !on || (!!layout && !scoresUp);
  $("scoresBtn").hidden = !on || (deck === "takes" && !layout);
}
function showScores() {
  const t = current;
  placeScores();
  $("abSwitch").disabled = !t;
  $("abSwitch").setAttribute("aria-checked", String(takeOn));
  if (!t || taping) return;
  const worst = t.parts.reduce(
    (a, b, i) => (b.score < t.parts[a].score ? i : a),
    0,
  );
  card = worst;
  $("overall").textContent =
    percent(t.score) +
    " overall · " +
    percent(t.speed) +
    " speed" +
    (t.demo ? " · demo take" : "");
  $("cards").replaceChildren(
    ...t.parts.map((p, i) => {
      const b = document.createElement("button"),
        one = p.first === p.last;
      b.innerHTML = "<small></small><b></b><span></span><i></i>";
      b.children[0].textContent = one
        ? "Note " + (p.first + 1)
        : "Notes " + (p.first + 1) + "–" + (p.last + 1);
      b.children[1].textContent = percent(p.score);
      b.children[2].textContent = p.name;
      b.style.setProperty("--c", gradeColor(p.score));
      b.style.setProperty("--p", percent(p.score));
      b.onclick = () => pickCard(i);
      return b;
    }),
  );
  pickCard(worst, true);
}
function pickCard(i, first = false) {
  const t = current,
    p = t.parts[i];
  card = i;
  [...$("cards").children].forEach((b, n) => b.classList.toggle("on", n === i));
  $("advice").textContent =
    (t.move ? movedBy(t.move) + ". " + retune() + " " : "") +
    p.name +
    " · " +
    (p.tips.length
      ? p.tips.slice(0, 2).join(". ") + "."
      : p.score > 0.9
        ? "Spot on."
        : "Nearly there. Play it again for a cleaner take.");
  $("fixIt").textContent = "Practice " + p.name + "  ›";
  marked = [p.from, Math.min(p.to, t.range[1])];
  $("says").textContent = first
    ? percent(t.score) +
      " · " +
      (t.move
        ? movedBy(t.move)
        : p.name +
          " " +
          percent(p.score) +
          (p.tips[0] ? " · " + p.tips[0] : ""))
    : "";
  fitLine($("says"));
  dirty = true;
}
// A weak spot as a passage, with a little run-up
function spotRange({ from, to, name }) {
  const beat = 60000 / song.bars[ix(song.bars, from)][3],
    range = [Math.max(0, from - beat), Math.min(song.dur, to + beat * 0.5)];
  range.push(ix(song.bars, range[0]), ix(song.bars, range[1] - 1));
  range.name = ["FIX", name];
  return range;
}
$("fixIt").onclick = () => {
  if (deck === "takes") setDeck("practice");
  scoresUp = false;
  if (layout) showScores();
  loopRange = spotRange(current.parts[card]);
  const [from] = loopRange;
  repeat = true;
  pos = from;
  if (speed > 0.75) setSpeed(0.75, from);
  $("face").scrollTo({ top: 0, behavior: still.matches ? "auto" : "smooth" });
  playing ? seek(from) : toggle();
};
$("scoresBtn").onclick = () => {
  scoresUp = !scoresUp;
  if (layout) return showScores();
  $("scores").scrollIntoView({
    behavior: still.matches ? "auto" : "smooth",
    block: "nearest",
  });
};

/* The curve drawn over the guide: the live one while recording */
function heardCurve() {
  if (taping) return taping.curve;
  if (live.mode !== "off") return live.curve;
  if (!current || current.part !== part[0]) return null;
  return current.curve;
}
// Readings come once per picture. Draw a straight line over the steps between.
function join(line, memory, i, midi) {
  const { last = i, was = midi } = memory;
  for (let j = Math.max(0, last + 1); j < i && i - last < 14; j++)
    line[j] = mix(was, midi, (j - last) / (i - last));
  if (i >= 0) line[i] = midi;
  memory.last = i;
  memory.was = midi;
}
function tapingFrame() {
  if (!taping?.rolling || ac.currentTime < started) return;
  const t = taping,
    step = 10 * t.speed;
  t.curve ??= {
    ...{ from: t.range[0], step },
    midi: new Float32Array(
      Math.ceil((t.range[1] - t.range[0]) / step) + 60,
    ).fill(NaN),
  };
  let at, midi;
  if (t.pcm) {
    t.track ??= trackPitch(t.pcm, 44100, hearingRange());
    const { hop, midi: all } = t.track,
      until = Math.floor((ac.currentTime - lag - started + LEAD) / hop);
    for (let i = t.done ?? 0; i < until; i++)
      t.curve.midi[Math.round(((i * hop - LEAD) * 1000 * t.speed) / step)] =
        all[i];
    t.done = until;
    [at, midi] = [pos, all[until - 1]];
  } else {
    const heard = listen();
    if (!heard) return;
    at = t.range[0] + (heard.time - t.start - t.late) * 1000 * t.speed;
    midi = heard.midi;
    join(t.curve.midi, t, Math.round((at - t.range[0]) / step), midi);
  }
  // Say how the note that sounds now compares.
  const e = ringing(at).at(-1);
  let words = "";
  if (e && midi === midi) {
    const want =
      midiOf(e) +
      motion(e, clamp((at - e[0]) / e[1], 0, 1)).reduce((a, b) => a + b);
    let off = (midi - want) * 100;
    off -= Math.round(off / 1200) * 1200;
    words =
      Math.abs(off) < 15
        ? "On pitch"
        : Math.abs(off) < 300
          ? Math.round(Math.abs(off)) + " cents " + (off < 0 ? "flat" : "sharp")
          : pitch(Math.round(midi));
  }
  $("says").textContent =
    "Recording" + (t.pcm ? " a demo take" : "") + (words ? " · " + words : "");
}

/* Playback of a take in step with the band */
const takeHeard = () =>
  takeOn && !!current && !taping && current.part === part[0];
function playPcm(pcm, rate, when, from, pace) {
  const b = ac.createBuffer(1, pcm.length, rate),
    s = ac.createBufferSource(),
    level = gain(1);
  b.copyToChannel(pcm, 0);
  let top = 0;
  for (let i = 0; i < pcm.length; i += 7) top = Math.max(top, Math.abs(pcm[i]));
  level.gain.value = Math.min(12, 0.5 / Math.max(0.02, top));
  s.buffer = b;
  s.playbackRate.value = pace;
  s.connect(level).connect(takeThroughAmp ? route(fi) : outputFor(fi));
  const late = Math.max(0, ac.currentTime - when);
  s.start(when, Math.max(0, from + late * pace));
  s.onended = () => level.disconnect();
  takeNode = s;
}
function playTake(when, at = pos) {
  stopTake();
  if (!takeHeard()) return;
  const t = current,
    from = (at - t.range[0]) / 1000 / t.speed + LEAD + t.lag;
  if (at >= t.range[1] || from < -30) return;
  playPcm(
    ...[t.pcm, t.rate, when + Math.max(0, -from) / (speed / t.speed)],
    ...[Math.max(0, from), speed / t.speed],
  );
}
function stopTake() {
  if (!takeNode) return;
  takeNode.onended = null;
  takeNode.stop();
  takeNode = null;
}
$("abSwitch").onclick = () => {
  takeOn = !takeOn;
  $("abSwitch").setAttribute("aria-checked", String(takeOn));
  if (playing) goOn();
  dirty = true;
};

/* Takes are kept in this browser, apart from the songs. */
const takeShelf = (() => {
  let ready;
  const open = () =>
    (ready ??= new Promise((done, fail) => {
      const q = indexedDB.open("stage-live-takes", 1);
      q.onupgradeneeded = () =>
        q.result
          .createObjectStore("takes", { keyPath: "id", autoIncrement: true })
          .createIndex("song", "song");
      q.onsuccess = () => done(q.result);
      q.onerror = () => fail(q.error);
    }));
  const run = async (access, work) => {
    const task = (await open()).transaction("takes", access);
    return new Promise((done, fail) => {
      const q = work(task.objectStore("takes"));
      task.oncomplete = () => done(q.result);
      task.onerror = task.onabort = () => fail(task.error);
    });
  };
  return {
    save: ({ id, curve, pcm, ...rest }) =>
      run("readwrite", (s) =>
        s.put({
          ...rest,
          pcm: Int16Array.from(pcm, (v) => clamp(v, -1, 1) * 32767),
        }),
      ),
    of: (song) => run("readonly", (s) => s.index("song").getAll(song)),
    remove: (id) => run("readwrite", (s) => s.delete(id)),
  };
})();
async function takesFor() {
  const id = song.id || song.name;
  if (current && current.song !== id) {
    current = null;
    takeOn = false;
    showScores();
  }
  const rows = await takeShelf.of(id).catch(() => []);
  if ((song.id || song.name) !== id) return;
  takeRows = rows.reverse().map((t) => ({
    ...t,
    pcm: Float32Array.from(t.pcm, (v) => v / 32767),
  }));
  if (deck === "takes") showTakes();
}
function showTakes() {
  if (deck !== "takes") return;
  $("takeCount").textContent = takeRows.length || "";
  if (!takeRows.length) {
    const p = document.createElement("p");
    p.textContent =
      "Nothing recorded for this song yet. Press Record, or play a demo take to see how scoring works.";
    $("takeList").replaceChildren(p);
    return;
  }
  $("takeList").replaceChildren(
    ...takeRows.map((t) => {
      const row = document.createElement("div");
      row.innerHTML =
        "<b></b><span></span><button>Open</button><button>Delete</button>";
      row.classList.toggle("sel", current?.id === t.id);
      row.children[0].textContent = percent(t.score);
      row.children[0].style.color = gradeColor(t.score);
      row.children[1].textContent = t.name + " ";
      const small = document.createElement("small");
      small.textContent =
        t.part +
        " · " +
        percent(t.speed) +
        " speed · " +
        new Date(t.at).toLocaleString([], {
          dateStyle: "medium",
          timeStyle: "short",
        }) +
        (t.demo ? " · demo" : "");
      row.children[1].append(small);
      row.children[2].onclick = () => {
        takeOn = true;
        showTake(t);
      };
      const bin = row.children[3];
      bin.onclick = async () => {
        // A recording cannot be made again, so ask once.
        if (bin.textContent === "Delete") {
          bin.textContent = "Sure?";
          setTimeout(() => (bin.textContent = "Delete"), 3500);
          return;
        }
        await takeShelf.remove(t.id).catch(() => {});
        if (current?.id === t.id) showTake(null);
        await takesFor();
      };
      return row;
    }),
  );
}
