import axios from "axios";
import { useCallback, useEffect, useRef, useState } from "react";
import Dialog from "../../../components/simple-components/dialog/Dialog";
import RockGallery, { toRockPhotos } from "../../../components/rock-gallery/RockGallery";
import styles from "./RocksGalleryDlg.module.css";

// Admin popup showing a set of rocks with the All Rocks gallery (click a
// rock for the lightbox). `url` returns rows shaped like
// GET /api/rock-posts/allrocks, e.g. /api/users/:id/rocks for one artist's.
// Keep title/url set while the dialog animates closed. onRockClick(rockNumber)
// replaces the lightbox (e.g. Rock Requests opens the rock popup instead).
export const artistRocksUrl = (raKey) => `/api/users/${raKey}/rocks`;

export default function RocksGalleryDlg({
  isOpen,
  onClose,
  title,
  url,
  emptyText = "No rocks yet.",
  onRockClick,
}) {
  const [photos, setPhotos] = useState([]);
  const [status, setStatus] = useState("loading"); // loading | ready | error

  // Dialog closes on any Escape keypress in the document, including the one
  // that closes the gallery's lightbox; that one should only close the
  // lightbox. (The ref is still true while that keypress is handled.)
  const lightboxOpenRef = useRef(false);
  const handleLightboxChange = useCallback((open) => {
    lightboxOpenRef.current = open;
  }, []);
  const handleClose = () => {
    if (!lightboxOpenRef.current) onClose();
  };

  useEffect(() => {
    if (!isOpen || !url) return undefined;
    let cancelled = false;
    setStatus("loading");
    setPhotos([]);
    axios
      .get(url)
      .then((res) => {
        if (cancelled) return;
        setPhotos(toRockPhotos(res.data));
        setStatus("ready");
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("Failed to load rocks:", err);
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, url]);

  return (
    <Dialog
      isOpen={isOpen}
      onClose={handleClose}
      title={title}
      buttonPanel={<button onClick={onClose}>Close</button>}
      closeOnOutsideClick
      className={styles.dialog}
    >
      {status === "loading" && <p className={styles.message}>Loading…</p>}
      {status === "error" && (
        <p className={styles.message}>The rocks couldn&apos;t be loaded.</p>
      )}
      {status === "ready" && photos.length === 0 && (
        <p className={styles.message}>{emptyText}</p>
      )}
      {status === "ready" && photos.length > 0 && (
        <>
          <p className={styles.count}>
            {photos.length} {photos.length === 1 ? "rock" : "rocks"}
          </p>
          <RockGallery
            photos={photos}
            targetRowHeight={200}
            spacing={14}
            onLightboxChange={handleLightboxChange}
            onPhotoClick={onRockClick ? (photo) => onRockClick(photo.key) : undefined}
          />
        </>
      )}
    </Dialog>
  );
}
