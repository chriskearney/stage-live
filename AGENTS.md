# Stage Live for coding agents

Stage Live is a browser-based Guitar Pro player. Users can run the single HTML file offline or build a personal copy from a folder of tabs.

## Set up a player

1. Use an existing checkout or clone https://github.com/chriskearney/stage-live into a new folder. Preserve local changes. Check Node.js (22 or 24) and npm.
2. From the repository root, run `npm ci`, `npm test` and `npm run build`.
3. Open `dist/Stage-Live.html` in a browser if requested. It includes Glass Circuit, Low Orbit, Copper Rain and Fault Lines. Play is user initiated.
4. If the user wants more songs, use the Guitar Pro files or folder they select. When no path was provided, ask for one. No credentials or hosting are needed.

## Build a personal library

- Run `node inspect.mjs "/path/to/tabs"` for JSON with titles, section markers, instrumentation, timings and conversion warnings. Without arguments it inspects the included scores.
- Run `npm run library -- "/path/to/tabs"` to produce `dist/My-Stage.html`. Multiple file and directory arguments are supported. Only immediate files in a selected folder are considered. Duplicate files are skipped by content.
- A picture named `headstock.svg` (210 by 124 units) beside the tabs becomes the lettering on the headstock of the personal file. Without one it says Stage Live.
- The personal file embeds chart data. Keep the user's files and personal build local. Never put personal charts, recordings or generated HTML in a source commit. Do not rewrite the input scores. Report a failed import and identify the failing file instead of presenting a stale build.
- Verify the new titles in the song selector, then play an imported part. Return the full local path to the user. If they only want to try a tab once, **Open tabs** or drag and drop in the player is enough. It takes many files at once and keeps them in the browser.
- Audio recordings can accompany a score. The player does not transcribe audio.

## Modify the code

- `src/score.mjs` converts alphaTab playback timing. `src/worker.mjs` handles browser imports. `catalog.mjs` selects the source files for builds.
- Each track contains a name, type, tuning from lowest to highest string and events. An event contains start and duration in milliseconds, string index or MIDI note, fret, velocity and optional articulation data. A negative velocity marks palm muting.
- `src/fingering.js` plans hand shapes. `findGrips` looks for runs of strokes that one chord shape can play, so a chord keeps its fingers while it is strummed or picked apart. In each planned frame, `slots` is what sounds under every finger and `grip.slots` all that the hand keeps down. `handNow` turns both into what the two drawings of the neck show. `src/performance.js` animates the models. `src/player.js`, `src/acoustics.js` and `src/techniques.js` handle playback.
- `src/texttab.mjs` reads plain text tabs into the same score object as `src/score.mjs`.
- `src/human/` holds ES modules for the realistic player, in metres. `guitar.js` has the string physics and the instruments, `strat.js` the electric one from measured outlines (`shape.js`, `craft.js` and `decal.js` help it, `heads.js` has the other headstocks), and `wood.js` tells how far a point is from neck and body. `timeline.js` turns planned frames into finger contacts, `fretting.js` moves the fretting hand between them, `grip.js` solves a hand position in which no finger passes through the neck, a string or another finger, and `picking.js` does the same for the picking hand. `hand.js` has the joints and `flesh.js` how thick the fingers are around them. `marks.js` draws the numbers on the nails and the rings on the strings. `player.js` drives the skeleton and `stage.js` ties them together. `src/human.js` connects them to the shared scripts. Ask `neckNow()` there for the neck of the part on show: parts with the same tuning share one. Quarter-tone songs and Jam use the robot hands. View 5 picks a focus shot from the notes around the playhead.
- `src/shelf.js` files the song list by artist and keeps opened tabs in IndexedDB. A saved song starts as a card with `stub` set; `load` fetches its notes.
- `src/neckmap.js` draws the upright neck map from the same planned fingers and `Neck` string physics as the 3D view. Keep the two in step with `drawGuide` in `src/deck.js`.
- `src/practice.js` has loops, riffs, speed, count-in, the coach text and recording sync.
- `src/deck.js` switches between the five views (`setDeck`), opens the drawers, picks phrases and draws the fingers over the neck. An element with `data-in="practice player"` shows in those views only. `src/display.js` draws the tab and its pitch line, `src/training.js` the drills and the dial, `src/studio.js` the amp, `src/tape.js` the reels and meters.
- `src/style.css` has the look with the machine. `src/clean.css` lays the flat one over it (`data-skin="clean"` on the root). `src/small.css` and `src/fold.js` are for phones, foldables, tablets and low windows: the script in the head of the page names the layout (`tall`, `low`, or the half-folded `stand` and `book`), the style sheet arranges everything on one grid, and `fold.js` moves the few parts that need another place. A desk has no layout name, so rules under `[data-layout]` leave it alone.
- The camera follows from the view. In Player, `angle` is the one you chose: 0 Full, 1 Frets, 2 Pick, 3 Behind neck, 4 Player's eyes, 5 to 8 the focus shots. View 9 is the neck from the front for Practice, view 10 the whole guitar for the others and view 11 the headstock for the tuner. Split renders twice per frame, each picture with its own camera and `area`.
- `src/input.js` opens the guitar's input and keeps the last seconds of it in `ears`. `src/tuner.js` shows the tuner, `src/tuning.mjs` has the tunings and their words. `src/live.js` lets you play the part yourself (`live.mode` is `off`, `wait`, `along` or `coach`), `src/coach.js` runs the coach, `src/progress.mjs` keeps what you can play. `src/follow.mjs` does the hearing: `Ear` tells when and what you struck, `Follower` compares that with the notes that are due. It is measured, not guessed: after a change run `npm run test:live` and compare the numbers it prints.
- `src/takes.js` records and keeps takes in IndexedDB. `src/pitch.mjs` hears pitch, `src/grade.mjs` compares it with the notes and words the advice, and `src/phrases.mjs` cuts a part into named phrases. The `.mjs` files in `src` have no browser code, so test them in Node.
- Browser scripts share a scope. Keep `src/order.json` synchronized when adding scripts. Edit source and rebuild. Avoid network dependencies in the generated player.
- After changes run `npm test`, `npm run build`, then `npm run test:browser`, `test:human`, `test:audio`, `test:takes`, `test:live` and `test:small` with Chrome installed (`BROWSER_CHANNEL=msedge` uses Edge). They work offline. The takes test feeds made-up recordings in as the microphone, and in the live test a made-up guitarist plays into the page. The small test goes through every view on the screens of a phone and a foldable, `BROWSER=webkit` does so in Safari's engine. For extra import checks run `node tests/browser.mjs "file.gp5"` with a permitted test file.
- `npm run site` puts the page, a manifest, icons and a service worker into `dist/site`, for the Home Screen of a phone. `npm run test:site` checks that it installs, updates and works offline, with a server that only this computer can reach, and `BROWSER=webkit` does so in Safari's engine. `.github/workflows/publish.yml` publishes it on GitHub Pages after every push to `main`.
- Preserve MIT and third-party notices. Ship only `dist/Stage-Live.html` from a normal build as a public release.
