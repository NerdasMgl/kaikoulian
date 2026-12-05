// Dress each physical label with paper from the same book or plaque.
// The original artwork stays intact beneath the live typesetting.
(() => {
  const shelf = document.getElementById('shelf-art');
  if (!shelf) return;
  const width = 851;
  const height = 1848;
  const layer = document.createElement('div');
  layer.className = 'shelf-paper';
  layer.setAttribute('aria-hidden', 'true');

  // Ink extents in the approved original artwork, measured from the upper left.
  const spineRows = [
    [[172,396,200,531],[262,393,291,528],[360,384,387,522],[445,408,471,491],[530,384,557,520],[615,381,643,516],[701,368,728,524]],
    [[194,721,221,848],[288,717,316,844],[385,715,413,841],[483,712,511,838],[581,708,609,836],[678,705,705,832]],
    [[214,1036,241,1160],[325,1033,352,1156],[441,1017,468,1162],[560,1010,584,1165],[678,1021,706,1146]],
    [[187,1347,215,1473],[278,1345,305,1470],[366,1342,393,1467],[456,1340,483,1464],[545,1337,572,1462],[635,1356,662,1430],[726,1331,753,1456]]
  ];
  const plaques = [[390,578,528,612],[388,890,526,923],[388,1205,527,1239],[390,1512,532,1545]];

  function swatch(style, side, [x,y,w,h]) {
    style.setProperty('--' + side + '-size', (100*width/w) + '% ' + (100*height/h) + '%');
    style.setProperty('--' + side + '-position', (100*x/(width-w)) + '% ' + (100*y/(height-h)) + '%');
  }
  function addPatch([x,y,w,h], left, right, direction) {
    const patch = document.createElement('i');
    Object.assign(patch.style, {
      left: (100*x/width) + '%', top: (100*y/height) + '%',
      width: (100*w/width) + '%', height: (100*h/height) + '%'
    });
    swatch(patch.style, 'left', left);
    if (right) {
      swatch(patch.style, 'right', right);
      patch.className = 'shelf-paper-blend';
      if (direction) patch.style.setProperty('--blend-direction', direction);
    }
    layer.append(patch);
  }
  function paperBetweenMargins([x1,y1,x2,y2]) {
    const x = x1-5, y = y1-4, w = x2-x1+10, h = y2-y1+8;
    // Both strips follow the original vertical grain, highlights and shadows.
    // Cross-fading between them also follows the curvature of the spine.
    addPatch([x,y,w,h], [x-8,y,8,h], [x+w,y,8,h]);
  }
  spineRows.flat().forEach(paperBetweenMargins);
  plaques.forEach(paperBetweenMargins);

  // The horizontal navigation labels can borrow clear paper above or below.
  addPatch([44,40,181,93], [44,6,181,37], [44,132,181,37], '180deg');
  addPatch([665,61,119,45], [665,104,119,9]);
  addPatch([196,1726,160,47], [196,1776,160,19]);
  addPatch([532,1726,166,48], [532,1776,166,19]);
  shelf.prepend(layer);
})();
