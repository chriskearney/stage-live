import { readScore } from "./score.mjs";
import { readTab } from "./texttab.mjs";
self.onmessage = ({ data: { bytes, name } }) => {
  try {
    const score = /\.(txt|tab)$/i.test(name)
      ? readTab(new TextDecoder().decode(bytes), name)
      : readScore(bytes, name);
    self.postMessage({ score });
  } catch (e) {
    self.postMessage({
      error:
        "Could not read this chart. " +
        String(e.message || "Check the file format.").slice(0, 150),
    });
  }
};
