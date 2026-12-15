import { useState } from "react";
import { NO_PHOTO_COMPACT_SRC, NO_PHOTO_SRC, rockPhotoSrc } from "./noPhoto";

// A rock's catalog photo, or a quiet "no photo yet" stone when there isn't
// one. A photo is optional when a rock is added in Admin -> Rocks, and a
// journey can be posted for a number that isn't in the catalog yet, so the
// file may not exist. Visitors used to get the browser's broken-image icon
// (Site Health: "Broken image: /media/catalog/:n/*"). The failed load is
// still reported to Site Health (utils/activity.js listens for it), so a
// missing photo still shows up there to be added.
//
//   thumb      use the 50px a_sm.webp instead of a.webp
//   compact    the stone without words, for small sizes (default: thumb)
//   onMissing  called with the rock number when its photo turns out missing
//
// Every other prop goes to the <img> (className, onClick, style, alt...).
export default function RockPhoto({
  rockNumber,
  thumb = false,
  compact = thumb,
  alt,
  title,
  onMissing,
  ...imgProps
}) {
  const src = rockPhotoSrc(rockNumber, thumb);
  // Remembers which file failed, so an <img> reused for another rock
  // tries that rock's photo instead of keeping the placeholder.
  const [failedSrc, setFailedSrc] = useState(null);
  const missing = failedSrc === src;

  return (
    <img
      {...imgProps}
      src={missing ? (compact ? NO_PHOTO_COMPACT_SRC : NO_PHOTO_SRC) : src}
      alt={missing ? `Rock ${rockNumber}: no photo yet` : alt ?? `Rock ${rockNumber}`}
      title={missing ? "No photo yet" : title}
      onError={() => {
        if (missing) return;
        setFailedSrc(src);
        onMissing?.(rockNumber);
      }}
    />
  );
}
