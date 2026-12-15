// A rock's catalog photo (routes/rocks.js saveImage): a.webp (512px) and
// the 50px thumbnail a_sm.webp.
export const rockPhotoSrc = (rockNumber, thumb = false) =>
  `/media/catalog/${rockNumber}/${thumb ? "a_sm" : "a"}.webp`;

// What RockPhoto shows when that file doesn't exist: a plain stone on a
// warm grey square, as inline SVG so it can never fail to load itself.
// Same square shape and intrinsic size as the real files, so it takes the
// photo's place without moving anything around it.
const svg = (size, body) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">` +
      `<rect width="100" height="100" fill="#ece8e1"/>${body}</svg>`
  )}`;

const stone = (cx, cy, rx, ry) =>
  `<g transform="rotate(-14 ${cx} ${cy})">` +
  `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#c8bfb1"/>` +
  `<ellipse cx="${cx - rx * 0.3}" cy="${cy - ry * 0.35}" rx="${rx * 0.37}" ry="${ry * 0.22}" fill="#d8d0c4"/>` +
  `</g>`;

// Small sizes (thumbnails), where words wouldn't be readable.
export const NO_PHOTO_COMPACT_SRC = svg(50, stone(50, 52, 30, 20));

// Larger sizes. The words sit above the bottom fifth, which the All Rocks
// tiles cover with their caption.
export const NO_PHOTO_SRC = svg(
  512,
  stone(50, 38, 24, 16) +
    `<text x="50" y="70" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" ` +
    `font-size="8" fill="#6f675b">No photo yet</text>`
);
