import { useCallback, useEffect, useState } from "react";
import { RowsPhotoAlbum } from "react-photo-album";
import Lightbox from "yet-another-react-lightbox";
import Captions from "yet-another-react-lightbox/plugins/captions";
import Counter from "yet-another-react-lightbox/plugins/counter";
import Fullscreen from "yet-another-react-lightbox/plugins/fullscreen";
import Slideshow from "yet-another-react-lightbox/plugins/slideshow";
import Thumbnails from "yet-another-react-lightbox/plugins/thumbnails";
import Zoom from "yet-another-react-lightbox/plugins/zoom";

import "react-photo-album/rows.css";
import "yet-another-react-lightbox/styles.css";
import "yet-another-react-lightbox/plugins/captions.css";
import "yet-another-react-lightbox/plugins/counter.css";
import "yet-another-react-lightbox/plugins/thumbnails.css";

import styles from "./RockGallery.module.css";
import RockPhoto from "../rock-photo/RockPhoto";
import { NO_PHOTO_SRC, rockPhotoSrc } from "../rock-photo/noPhoto";

// Turns rows shaped like GET /api/rock-posts/allrocks
// ({ rock_number, artists }) into the gallery's photos. Rows that also carry
// `trips` (a request's rocks, Admin -> Rock Requests) show it in the title.
const tripsText = (trips) => (trips == null ? "" : ` - ${trips} ${trips === 1 ? "trip" : "trips"}`);
export function toRockPhotos(rows) {
  return rows.map((r) => ({
    key: r.rock_number,
    src: rockPhotoSrc(r.rock_number),
    width: 512,
    height: 512,
    title: `Rock: ${r.rock_number} (${r.artists || "UNKNOWN"})${tripsText(r.trips)}`,
    artists: r.artists || "UNKNOWN",
  }));
}

// The catalog-photo grid + lightbox from the All Rocks page, shared with
// Admin -> Artists' "rocks painted" popup. `photos` comes from toRockPhotos.
// onLightboxChange(open) lets a host (a Dialog) ignore the Escape that
// closes the lightbox.
//
// maxPerRow: instead of a fixed targetRowHeight, fit as many rocks per row
// as the width allows with each at least minTileWidth wide, up to maxPerRow
// (all catalog photos are square, so every row then has the same count and
// the last row's tiles are the same size as the rest).
//
// onPhotoClick(photo): a click calls it instead of opening the lightbox
// (no lightbox is rendered then).
export default function RockGallery({
  photos,
  targetRowHeight = 300,
  spacing = 20,
  maxPerRow,
  minTileWidth = 220,
  onLightboxChange,
  onPhotoClick,
}) {
  const perRow = (width) =>
    Math.min(maxPerRow, Math.max(1, Math.floor((width + spacing) / (minTileWidth + spacing))));
  const rowHeight = maxPerRow
    ? (width) => {
        const n = perRow(width);
        return (width - spacing * (n - 1)) / n;
      }
    : targetRowHeight;

  const [index, setIndex] = useState(-1);
  const lightboxOpen = index >= 0;
  useEffect(() => {
    onLightboxChange?.(lightboxOpen);
  }, [lightboxOpen, onLightboxChange]);
  // Rocks whose tile found no photo, so the lightbox shows the same
  // placeholder instead of its own broken-image icon.
  const [missing, setMissing] = useState(() => new Set());
  const markMissing = useCallback(
    (rockNumber) => setMissing((prev) => (prev.has(rockNumber) ? prev : new Set(prev).add(rockNumber))),
    []
  );

  return (
    <>
      <RowsPhotoAlbum
        photos={photos}
        targetRowHeight={rowHeight}
        rowConstraints={maxPerRow ? (width) => ({ maxPhotos: perRow(width) }) : undefined}
        spacing={spacing}
        onClick={({ index, photo }) => (onPhotoClick ? onPhotoClick(photo) : setIndex(index))}
        render={{
          photo: ({ onClick }, { photo, width, height }) => (
            <div
              key={photo.key}
              className={styles.photoContainer}
              style={{ width, height }}
            >
              <RockPhoto
                rockNumber={photo.key}
                alt={photo.title}
                className={styles.photoImage}
                onClick={onClick}
                onMissing={markMissing}
              />
              <div className={styles.photoTitle}>{photo.title}</div>
            </div>
          ),
        }}
      />

      {!onPhotoClick && (
        <Lightbox
          slides={photos.map((p) => ({
            src: missing.has(p.key) ? NO_PHOTO_SRC : p.src,
            width: p.width,
            height: p.height,
            description: p.title,
          }))}
          open={lightboxOpen}
          index={index}
          close={() => setIndex(-1)}
          plugins={[Thumbnails, Fullscreen, Zoom, Counter, Slideshow, Captions]}
          thumbnails={{ position: "bottom", width: 100, height: 60, borderRadius: 4 }}
          slideshow={{ autoplay: false, delay: 3000 }}
          captions={{ descriptionTextAlign: "center", descriptionMaxLines: 2 }}
          styles={{
            container: { backgroundColor: "rgba(0, 0, 0, 0.9)" },
            slide: { padding: "10px" },
            description: { textAlign: "center" },
          }}
        />
      )}
    </>
  );
}
