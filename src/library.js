const picker = $("scoreFile");
const openButton = $("openScore");
let importing = false;
let dismiss;
function notifyImport(message, stay = false, action = null) {
  clearTimeout(dismiss);
  const box = $("notice"),
    button = (text, act) => {
      const b = document.createElement("button");
      b.textContent = text;
      b.onclick = () => {
        box.hidden = true;
        act?.();
      };
      box.append(b);
    };
  const words = document.createElement("span");
  words.textContent = message;
  box.replaceChildren(words);
  if (action) button(...action);
  if (action || stay) button("Close");
  box.hidden = false;
  $("face").scrollTop = 0;
  if (!stay) dismiss = setTimeout(() => (box.hidden = true), 6500);
}
const readable = /\.(gp[345x]?|txt|tab)$/i;
async function fingerprint(file, data) {
  if (!crypto.subtle)
    return file.name + "-" + file.size + "-" + file.lastModified;
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
}
async function readScoreFile(file, scriptURL) {
  let worker, timer;
  try {
    const data = await file.arrayBuffer();
    return await new Promise((resolve, reject) => {
      worker = new Worker(scriptURL);
      timer = setTimeout(
        () =>
          reject(
            Error("This tab took too long to read. Try a smaller arrangement."),
          ),
        20000,
      );
      worker.onerror = () =>
        reject(Error("The tab reader stopped. Try a different file."));
      worker.onmessage = ({ data }) =>
        data.error ? reject(Error(data.error)) : resolve(data.score);
      worker.postMessage({ bytes: new Uint8Array(data), name: file.name }, [
        data,
      ]);
    });
  } finally {
    clearTimeout(timer);
    worker?.terminate();
  }
}
// Goes up when tabs are read better than before. A song that is already here is
// then read once more when you open its file again.
const READER = 2;
const count = (n, word) => n + " " + word + (n === 1 ? "" : "s");
async function openFiles(list) {
  if (!list.length || importing) return;
  const files = [...list].filter((f) => readable.test(f.name)),
    many = files.length > 1;
  if (!files.length)
    return notifyImport(
      "Choose Guitar Pro files (.gp3–.gp5, .gpx, .gp) or text tabs (.txt, .tab).",
    );
  importing = true;
  openButton.disabled = true;
  pause();
  let scriptURL,
    index = -1,
    added = 0,
    renewed = 0,
    known = 0,
    stored = true;
  const failed = [];
  for (const [n, file] of files.entries())
    try {
      notifyImport(
        many
          ? "Reading " + (n + 1) + " of " + files.length + " · " + file.name
          : "Reading " + file.name + "…",
      );
      if (!file.size || file.size > 8388608)
        throw Error("Choose a non-empty tab up to 8 MiB.");
      const id = await fingerprint(file, await file.arrayBuffer());
      index = tracksBySong.findIndex((s) => s.id === id && !s.gone);
      const old = tracksBySong[index];
      if (old && (!old.mine || old.reader === READER)) {
        known++;
        continue;
      }
      scriptURL ??= URL.createObjectURL(
        new Blob([await window.decodeImporter()], { type: "text/javascript" }),
      );
      const score = await readScoreFile(file, scriptURL);
      Object.assign(score, { id, mine: true, reader: READER });
      const kept = await shelf.save(score).then(
        () => true,
        () => false,
      );
      stored &&= kept;
      // In a big batch only the card stays in memory until the song is opened.
      const entry = many && kept ? shelf.card(score) : score;
      if (old) {
        tracksBySong[index] = entry;
        if (index === si) load(si);
        renewed++;
        continue;
      }
      index = tracksBySong.push(entry) - 1;
      addEntry(entry, index);
      added++;
    } catch (err) {
      failed.push([file.name, err.message]);
    }
  if (scriptURL) URL.revokeObjectURL(scriptURL);
  picker.value = "";
  openButton.disabled = false;
  importing = false;
  if (added) navigator.storage?.persist?.().catch(() => {});
  if (added || renewed || known) {
    $("filterSongs").value = "";
    $("filterSongs").dispatchEvent(new Event("input"));
  }
  const visit = stored
    ? ""
    : " This browser would not store them, so they last until you close the page.";
  if (many) {
    if (!$("library").open) openSongs();
    notifyImport(
      (added ? "Added " + count(added, "song") + ". " : "") +
        (renewed ? "Read " + count(renewed, "song") + " again. " : "") +
        (known ? count(known, "song") + " already here. " : "") +
        (failed.length
          ? "Could not read " + failed.map(([name]) => name).join(", ") + "."
          : "Pick one from the list.") +
        visit,
      failed.length > 0,
    );
    return;
  }
  if (failed.length) return notifyImport("Import failed. " + failed[0][1]);
  setBand(false);
  await load(index);
  $("library").close();
  const news = tuneNews();
  notifyImport(
    tracksBySong[index].name +
      " · " +
      count(tracksBySong[index].tracks.length, "part") +
      ". " +
      (tracksBySong[index].warnings?.join(" · ") || "Press Play to start.") +
      visit +
      (news ? " " + news : ""),
    false,
    news ? ["Tune now", openTuner] : null,
  );
}
openButton.onclick = () => picker.click();
picker.onchange = () => openFiles(picker.files);
window.addEventListener("dragover", (event) => {
  if (event.dataTransfer.types.includes("Files")) event.preventDefault();
});
window.addEventListener("drop", (event) => {
  event.preventDefault();
  openFiles(event.dataTransfer.files);
});
restoreShelf();

// Removing takes a second click, since the file has to be found again to undo it.
function forgetReset() {
  clearTimeout(forgetTimer);
  $("forget").hidden = !song?.mine;
  $("forget").textContent = "Remove";
}
$("forget").onclick = async () => {
  if ($("forget").textContent === "Remove") {
    $("forget").textContent = "Click again to remove";
    forgetTimer = setTimeout(forgetReset, 4000);
    return;
  }
  const { id, name } = song;
  try {
    await shelf.remove(id);
  } catch {}
  removeEntry(si);
  $("library").close();
  load(0);
  notifyImport(name + " removed. Your file is untouched.");
};

$("agent").onclick = () => {
  pause();
  $("library").close();
  $("copyPrompt").textContent = "Copy prompt";
  $("handoff").showModal();
};
$("copyPrompt").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("prompt").value);
    $("copyPrompt").textContent = "Copied";
  } catch {
    $("prompt").select();
    $("copyPrompt").textContent = "Selected · copy text";
  }
};
