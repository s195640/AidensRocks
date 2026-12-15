// Builds the {ROCK_IMAGE} HTML snippet for a given rock number — the site's
// catalog reference photo (routes/rocks.js's saveImage convention:
// media/catalog/<rock_number>/a.webp), NOT a rock journey's own uploaded
// photos (those live under media/rocks/<rock_number>/<uuid>/...). Shared by
// routes/pagesAdmin.js's manual "Send" test and
// utils/rock-upload/sendRockResponseEmail.js's automated send so the two
// paths can't drift apart. `style` (not a CSS class) because HTML email
// clients don't reliably support external/`<style>` CSS.
//
// A rock can be in the catalog without a photo (it's optional in Admin ->
// Rocks), and a journey can be posted for a number that isn't in the catalog
// yet. Then the snippet is empty, like rock 0's in emailTemplates.js, rather
// than a broken image in someone's inbox. The path is relative to the working
// directory, the same way saveImage writes it.
const fs = require('fs');
const path = require('path');

function hasCatalogPhoto(rockNumber) {
  const n = Number(rockNumber);
  if (!Number.isInteger(n) || n <= 0) return false;
  return fs.existsSync(path.join('media', 'catalog', String(n), 'a.webp'));
}

function buildRockImageTag(rockNumber) {
  if (!hasCatalogPhoto(rockNumber)) return '';
  return `<img src="https://aidensrocks.com/media/catalog/${rockNumber}/a.webp" alt="Rock ${rockNumber}" style="max-width:100%;border-radius:8px;" />`;
}

module.exports = buildRockImageTag;
