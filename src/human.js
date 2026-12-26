// Glue between the shared player scripts and the human view (src/human/*.js are ES modules).
let human = null,
  humanWait = true, // until it is unpacked, or cannot be
  humanOn = true,
  xray = false,
  humanTime = 0,
  padsUntil = 0, // the picture follows the Jam pads until then
  split = true, // the player and the hand side by side
  splitLine = 0; // where the line between them is drawn
// Every view but Player shows the guitar alone, whichever hands are chosen.
const humanSuits = () =>
    !bandView &&
    (tuning() || (k < 2 && !song?.micro)) &&
    (humanOn || deck !== "player"),
  humanFits = () => !!human && humanSuits(),
  // It is on its way. No other guitar stands in for it.
  humanComing = () => humanWait && humanSuits();
const stacked = () => stage.clientWidth <= 600 && stage.clientHeight > 420,
  splitFits = () =>
    deck === "player" && humanFits() && (stage.clientWidth > 600 || stacked()),
  // Posture shows the arm beside the back of the neck.
  postureOn = () => deck === "player" && angle === 5 && humanFits(),
  splitOn = () => (split || postureOn()) && splitFits(),
  // The player gets the room the guitar needs, the close-up the rest.
  splitAt = () => {
    const half = postureOn();
    return Math.round(
      stacked()
        ? hh * (half ? 0.5 : 0.46)
        : Math.min(ww * (half ? 0.5 : 0.42), hh * 1.2),
    );
  };
// The neck of the part being followed. Parts with the same tuning share one.
function neckNow() {
  if (!humanFits()) return null;
  const on = guitarOnStage();
  human.setTrack(on, guitarOf(on) === "acoustic");
  return human.neck;
}
async function startHuman() {
  const names = [
    "human.glb",
    ..."skin.jpg suit.jpg suit_n.jpg shoes.jpg hair.png brow.png lash.png eyes.jpg".split(
      " ",
    ),
  ];
  const files = Object.fromEntries(
    await Promise.all(names.map(async (n) => [n, await window.humanFile(n)])),
  );
  const stageView = new HumanStage(renderer, {
    motion,
    ringFor,
    ratio,
    plucks: fingerBass,
  });
  await stageView.load(files);
  human = stageView;
  window.humanStage = stageView;
  dirty = true;
}
function humanDraw() {
  const now = performance.now(),
    dt = Math.min(60, now - humanTime);
  humanTime = now;
  neckNow();
  if (jam) padsUntil = now + 1200;
  // With the last pad let go, the camera takes its time to get back.
  const pads = now < padsUntil;
  human.t = human.part === jam?.part ? padTime() : pos;
  human.playing = playing || pads;
  human.bench.shade(skinned ? 0 : 0x33190a);
  human.prepare(playing ? 3 : 9);
  human.update(human.t, {
    live: playing || jam ? 1 : 0.55,
    pins: $("fingerGuide").classList.contains("on"),
    xray,
    flat: view === 11 ? "whole" : view > 9,
  });
  const two = splitOn(),
    at = two ? splitAt() : 0,
    // Left edge and lower edge, width and height of either picture
    [first, second] = stacked()
      ? [
          [0, hh - at, ww, at],
          [0, 0, ww, hh - at],
        ]
      : [
          [0, 0, at, hh],
          [at, 0, ww - at, hh],
        ];
  if (two && at !== splitLine)
    stage.style.setProperty("--split", (splitLine = at) + "px");
  if (two)
    human.render(view === 5 ? 5 : 0, { ...aside, dt, pane: 1, area: first });
  const gliding = two && human.moving;
  human.render(two && view === 5 ? 3 : view, {
    ...{ az, el, zoom, panX, panY, dt, w: ww, h: hh },
    ...{ spans: view === 10 && neckReach(), whole: wholeNeck, flip: flipped },
    ...{ head: neckHead(), foot: neckFoot(), area: two && second },
    // On a small screen every inch goes to the frets in use.
    ...{ least: layout ? 0.32 : 0.42, centred: !!layout },
    ...(view === 12 ? pegRoom() : {}),
  });
  if (view === 5) postureCue();
  human.moving ||= gliding || pads;
  // Keep drawing while the camera is still travelling.
  if (human.moving) lastFrame = "";
  if (view === 6 && human.kind !== kindShown) focusButtons();
}
// Posture says what the arm does now, each time for long enough to be read.
let armWords = [],
  armWordsAt = 0;
function postureCue() {
  const next = human.cue(),
    now = performance.now(),
    badge = $("badge");
  if (!playing || (next[0] !== armWords[0] && now - armWordsAt > 1700)) {
    armWords = next;
    armWordsAt = now;
  }
  const line = document.createElement("small");
  line.textContent = armWords[1];
  badge.replaceChildren(armWords[0], line);
  badge.hidden = false;
}
/* One-click focus: view 6 picks the angle from the music, 7 to 9 fix it. */
const focusIds = ["focusHand", "focusBend", "focusRun", "focusChord"];
let kindShown = "";
function focusButtons() {
  kindShown = human?.kind;
  focusIds.forEach((id, i) => {
    $(id).classList.toggle("on", view === i + 6);
    $(id).classList.toggle(
      "now",
      view === 6 && i > 0 && ["bend", "run", "chord"][i - 1] === kindShown,
    );
  });
}
function focusOn(i) {
  if (deck !== "player") setDeck("player");
  humanOn = true;
  if (!humanFits()) return;
  angle = i;
  reset(); // drop any orbit, pan or zoom
  human.recentre();
}
focusIds.forEach((id, i) => ($(id).onclick = () => focusOn(i + 6)));
startHuman()
  .catch((e) => {
    console.error(e);
    humanOn = false;
  })
  .finally(() => {
    humanWait = false;
    dirty = true;
  });
function humanButtons() {
  const fits = humanFits();
  $("look").hidden = !human || bandView || k > 1 || !!song?.micro;
  $("look").classList.toggle("on", humanOn);
  for (const id of ["behind", "eyes", "posture", "xray", "focus"])
    $(id).hidden = !fits;
  const two = splitOn() && !bandView;
  $("split").hidden = !splitFits();
  $("split").classList.toggle("on", two && split);
  stage.classList.toggle("split", two);
  stage.classList.toggle("over", two && stacked());
  stage.classList.toggle("posture", postureOn());
  stage.classList.toggle("beside", postureOn() && !two && ww > WIDE * hh);
  if (fits) $("hands").hidden = true;
  else if (k < 3) $("hands").hidden = false;
  focusButtons();
}
$("split").onclick = () => {
  setBand(false);
  split = true;
  keep("split", "on");
  angle = 6;
  reset();
};
$("look").onclick = () => {
  humanOn = !humanOn;
  dirty = true;
};
$("xray").onclick = () => {
  xray = !xray;
  $("xray").classList.toggle("on", xray);
  dirty = true;
};
