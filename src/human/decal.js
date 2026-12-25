// The lettering on the headstock. A personal build can bring its own picture
// (headstock.svg next to the tabs, see build.mjs); everyone else gets ours.
export function drawDecal(g, X, Y, px, done) {
  const art = globalThis.headstockArt;
  if (art) {
    const img = new Image();
    img.onload = () => {
      g.drawImage(img, 0, 0, g.canvas.width, g.canvas.height);
      done();
    };
    img.src = "data:image/svg+xml," + encodeURIComponent(art);
    return;
  }
  const face = 'italic 800 100px "Barlow Condensed"',
    write = () => {
      g.save();
      g.translate(X(702), Y(-40.5));
      g.rotate(-0.2);
      g.lineJoin = "round";
      g.font = face.replace("100", Math.round(12.5 * px));
      g.lineWidth = 1.1 * px;
      g.strokeStyle = "#14100b";
      g.strokeText("Stage Live", 0, 0);
      g.fillStyle = "#c39b48";
      g.fillText("Stage Live", 0, 0);
      g.restore();
      done();
    };
  // The lettering of the page itself, so wait until it is there.
  document.fonts.load(face).then(write, write);
}
