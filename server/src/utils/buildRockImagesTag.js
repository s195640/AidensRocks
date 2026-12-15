const buildRockImageTag = require('./buildRockImageTag');

// Builds the {ROCK_IMAGES} HTML snippet for the "Response Email Multi"
// template (routes/pagesAdmin.js's manual "Send" test) — one
// buildRockImageTag() per rock number, wrapped in an inline-block div so
// several photos wrap into a simple grid inside an email client's limited
// CSS support (inline-block, not flex/grid, same reasoning as
// buildRockImageTag.js's own `style`-not-class note). A rock with no catalog
// photo is left out rather than leaving an empty box.
function buildRockImagesTag(rockNumbers) {
  return rockNumbers
    .map((rockNumber) => buildRockImageTag(rockNumber))
    .filter(Boolean)
    .map((tag) => `<div style="display:inline-block;margin:4px;">${tag}</div>`)
    .join('');
}

module.exports = buildRockImagesTag;
