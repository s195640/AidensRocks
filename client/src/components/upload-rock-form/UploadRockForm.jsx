import axios from "axios";
import useFormFunnel from "../../utils/useFormFunnel";
import useShownError from "../../utils/useShownError";
import { isConnectionFailure } from "../../utils/activity";
import { useState, useRef } from "react";
import { useARContext } from "../../context/ARContext";
import { useSiteSettings } from "../../context/SiteSettingsContext";
import "./UploadRockForm.css";
import { FaFacebookSquare } from "react-icons/fa";
import heic2any from "heic2any";
import ContactReqestRocks from "../contact-request-rocks/ContactReqestRocks";
import { todayLocal } from "../../utils/localDate";

// Every file goes up in pieces of this size before the submit
// (/api/upload-rock/stage-chunk), so no request runs long enough to hit
// Cloudflare's 100-second limit (524) or to be dropped when a phone puts the
// browser in the background. A piece that fails is sent again, and a failed
// Submit carries on from where it got to.
const PIECE_BYTES = 5 * 1024 * 1024;
// Waits between tries of one piece (or of the submit): five tries in all.
const RETRY_DELAYS_MS = [1000, 3000, 8000, 15000];
// A request that hasn't moved for this long has died without an error:
// give up on it and send it again.
const STALL_MS = 60 * 1000;
// No limit on how many files, only on their total size (the server checks
// it too: routes/uploadRock.js maxUploadBytes). Past SOFT_FILE_LIMIT the
// form only says it may take longer.
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
const SOFT_FILE_LIMIT = 10;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The id format the server accepts for staged files and for submits.
const newUploadId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const formatMB = (bytes) => {
  if (!bytes) return "0 MB";
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? `${Math.round(mb)} MB` : `${Math.max(mb, 0.1).toFixed(1)} MB`;
};

const listNames = (names) =>
  names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ");

// The connection dropped or stalled, or the site didn't answer in time.
const isConnectionProblem = (err) => Boolean(err.stalled) || isConnectionFailure(err.response?.status ?? 0);

// Sends a request, and again after a wait while retryIf(err) says so. Every
// try but the last is marked willRetry, so Site Health only hears about a
// connection failure if the last try fails too (utils/activity.js).
async function sendWithRetry(send, { retryIf, onRetry }) {
  for (let attempt = 0; ; attempt++) {
    const last = attempt === RETRY_DELAYS_MS.length;
    try {
      return await send(!last);
    } catch (err) {
      if (last || !retryIf(err)) throw err;
      onRetry?.();
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
}

// A POST that gives up (err.stalled) once nothing has moved for STALL_MS.
async function postWatched(url, data, { willRetry, onProgress }) {
  const controller = new AbortController();
  let timer;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), STALL_MS);
  };
  arm();
  try {
    return await axios.post(url, data, {
      headers: { "Content-Type": "multipart/form-data" },
      signal: controller.signal,
      willRetry,
      onUploadProgress: (evt) => {
        arm();
        onProgress?.(evt.loaded);
      },
    });
  } catch (err) {
    if (controller.signal.aborted) err.stalled = true;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export default function UploadRockForm({ onClose, source = null }) {
  // Site Tracking: opened -> started -> submitted (or abandoned).
  const funnel = useFormFunnel("share_your_rock", source);
  const { trackerData, rValue } = useARContext();
  const { contactEmail } = useSiteSettings();

  const [rockNumberQr] = useState(() =>
    rValue && /^\d+$/.test(rValue) ? String(rValue) : ""
  );
  const [rockNumber, setRockNumber] = useState(() =>
    rValue && /^\d+$/.test(rValue) ? String(rValue) : ""
  );
  const [location, setLocation] = useState("");
  const [date, setDate] = useState(
    () => todayLocal()
  );
  const [comment, setComment] = useState("");
  const [images, setImages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  // What the visitor sees about their files, and what Site Health gets
  // (the same, minus any file names).
  const [imageError, setImageError] = useState("");
  const [imageErrorReport, setImageErrorReport] = useState("");
  const [dialog, setDialog] = useState(null);
  useShownError("upload_files", imageErrorReport);
  useShownError("upload_submit", dialog?.type === "error" && dialog.message);
  const [showRequestForm, setShowRequestForm] = useState(false);
  const [stageLabel, setStageLabel] = useState("");
  const [stagingProgress, setStagingProgress] = useState(0);
  const fileInputRef = useRef(null);
  // Per selected file: its staging id and how much of it the server has,
  // so a failed Submit carries on instead of starting over.
  const stagedRef = useRef(new Map());
  // One id per submit until it succeeds: the server answers a repeat of it
  // from the first save (routes/uploadRock.js).
  const submissionIdRef = useRef(null);
  const isSubmitEnabled =
    rockNumber.trim() &&
    location.trim() &&
    comment.trim() &&
    images.length > 0 &&
    !loading;
  const [heicLoading, setHeicLoading] = useState(false);
  const selectedBytes = images.reduce((sum, img) => sum + img.file.size, 0);
  const countLabel = `${images.length} ${images.length === 1 ? "file" : "files"} · ${formatMB(
    selectedBytes
  )} of ${formatMB(MAX_UPLOAD_BYTES)}`;

  const showImageError = (shown, reported = shown) => {
    setImageError(shown);
    setImageErrorReport(reported);
  };

  const handleImageChange = async (e) => {
    const files = Array.from(e.target.files);

    // Filter invalid files (same as before)
    const invalidFiles = files.filter(file => {
      const isImageMime = file.type.startsWith("image/");
      const isVideoMime = file.type.startsWith("video/");
      const isHeicExt = file.name.toLowerCase().endsWith(".heic") || file.name.toLowerCase().endsWith(".heif");
      return !(isImageMime || isVideoMime || isHeicExt);
    });

    if (invalidFiles.length > 0) {
      showImageError("Only image and video files are allowed (.jpg, .png, .heic, .mp4, .mov, etc).");
      e.target.value = null;
      return;
    }

    setHeicLoading(true); // <-- SHOW HEIC LOADING SPINNER

    const processedFiles = [];
    let heicFailed = false;

    for (const file of files) {
      const isHeic =
        file.name.toLowerCase().endsWith(".heic") ||
        file.name.toLowerCase().endsWith(".heif");

      if (isHeic) {
        try {
          const convertedBlob = await heic2any({
            blob: file,
            toType: "image/jpeg",
            quality: 0.9,
          });

          const convertedFile = new File(
            [convertedBlob],
            file.name.replace(/\.(heic|heif)$/i, ".jpg"),
            { type: "image/jpeg" }
          );

          processedFiles.push(convertedFile);
        } catch (err) {
          console.error("HEIC conversion failed:", err);
          heicFailed = true;
        }
      } else {
        processedFiles.push(file); // normal image
      }
    }

    // No limit on how many files, only on the total size: keep every file
    // that still fits, in the order picked, and say which didn't.
    let total = selectedBytes;
    const kept = [];
    const tooBig = [];
    const empty = [];
    for (const file of processedFiles) {
      if (file.size === 0) {
        empty.push(file.name);
      } else if (total + file.size > MAX_UPLOAD_BYTES) {
        tooBig.push(`${file.name} (${formatMB(file.size)})`);
      } else {
        total += file.size;
        kept.push(file);
      }
    }

    const shown = [];
    const reported = [];
    if (heicFailed) {
      shown.push("Failed to convert HEIC image.");
      reported.push("Failed to convert HEIC image.");
    }
    if (tooBig.length) {
      shown.push(`These didn't fit in the ${formatMB(MAX_UPLOAD_BYTES)} limit and weren't added: ${listNames(tooBig)}.`);
      reported.push(`Some files didn't fit in the ${formatMB(MAX_UPLOAD_BYTES)} limit.`);
    }
    if (empty.length) {
      shown.push(`These files are empty and weren't added: ${listNames(empty)}.`);
      reported.push("Some files were empty.");
    }
    showImageError(shown.join(" "), reported.join(" "));

    const fileURLs = kept.map((file) => ({
      url: URL.createObjectURL(file),
      file,
    }));

    setImages((prev) => [...prev, ...fileURLs]);

    setHeicLoading(false); // <-- HIDE HEIC SPINNER
    e.target.value = null;
  };

  const handleRemoveImage = (index) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
    showImageError("");

    if (fileInputRef.current) {
      fileInputRef.current.value = null;
    }
  };

  // Sends one file in PIECE_BYTES pieces, starting from what an earlier try
  // already sent. onPosition gets how far into the file it has got.
  const stageFile = async (file, { onPosition, onRetry, onResume }) => {
    let state = stagedRef.current.get(file);
    if (!state) {
      state = { stagingId: newUploadId(), received: 0 };
      stagedRef.current.set(file, state);
    }
    onPosition(state.received);

    let resyncs = 0;
    while (state.received < file.size) {
      const offset = state.received;
      const piece = file.slice(offset, offset + PIECE_BYTES);
      const pieceData = new FormData();
      pieceData.append("stagingId", state.stagingId);
      pieceData.append("originalName", file.name);
      pieceData.append("offset", String(offset));
      pieceData.append("chunk", piece);

      try {
        const res = await sendWithRetry(
          (willRetry) =>
            postWatched("/api/upload-rock/stage-chunk", pieceData, {
              willRetry,
              onProgress: (loaded) => onPosition(offset + Math.min(loaded, piece.size)),
            }),
          // A piece is also sent again after a server error.
          { retryIf: (err) => isConnectionProblem(err) || (err.response?.status ?? 0) >= 500, onRetry }
        );
        state.received = Math.min(Number(res.data?.received) || offset + piece.size, file.size);
      } catch (err) {
        // The server has less of the file than this page thought (a piece
        // never arrived): carry on from what it has.
        const received = Number(err.response?.data?.received);
        if (err.response?.status === 409 && Number.isSafeInteger(received) && resyncs++ < 3) {
          state.received = Math.min(received, file.size);
          continue;
        }
        throw err;
      }
      onResume();
      onPosition(state.received);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setStagingProgress(0);
    if (!submissionIdRef.current) submissionIdRef.current = newUploadId();

    const files = images.map((img) => img.file);
    const totalBytes = files.reduce((sum, file) => sum + file.size, 0) || 1;
    const showRetrying = () => setStageLabel("Reconnecting...");

    // Sends every file (skipping whatever an earlier try already sent),
    // then the submit, which carries only the form fields and the list of
    // staged files.
    const sendAll = async () => {
      let before = 0;
      for (let i = 0; i < files.length; i++) {
        const label = `Uploading ${i + 1} of ${files.length}...`;
        setStageLabel(label);
        await stageFile(files[i], {
          onPosition: (position) => setStagingProgress(Math.round(((before + position) / totalBytes) * 100)),
          onRetry: showRetrying,
          onResume: () => setStageLabel(label),
        });
        before += files[i].size;
      }

      setStageLabel("Submitting...");
      setStagingProgress(0);

      const formData = new FormData();
      formData.append("rockNumber", rockNumber);
      formData.append("rockNumberQr", rockNumberQr);
      formData.append("name", name);
      formData.append("email", email);
      formData.append("location", location);
      formData.append("date", date);
      formData.append("comment", comment);
      formData.append("submissionId", submissionIdRef.current);
      formData.append(
        "fileManifest",
        JSON.stringify(
          files.map((file) => ({
            type: "staged",
            stagingId: stagedRef.current.get(file).stagingId,
            originalName: file.name,
            size: file.size,
          }))
        )
      );

      if (trackerData) {
        formData.append("trackerData", JSON.stringify(trackerData));
      }

      // Safe to send again: the server answers a repeated submissionId from
      // the first save.
      await sendWithRetry((willRetry) => postWatched("/api/upload-rock", formData, { willRetry }), {
        retryIf: isConnectionProblem,
        onRetry: showRetrying,
      });
    };

    try {
      try {
        await sendAll();
      } catch (err) {
        // The server no longer has a staged file (it keeps them 24 hours):
        // send them all again, once.
        if (err.response?.data?.code !== "RESEND_FILES") throw err;
        stagedRef.current.clear();
        await sendAll();
      }
      funnel.submitted({ rock_number: rockNumber || null, files: images.length });

      setDialog({
        type: "success",
        message: (
          <>
            Thank you for helping us remember Aiden!<br /><br />
            <strong>What to do next!</strong>
            <ol style={{ textAlign: "left", margin: "0.5rem 0 0 1.25rem" }}>
              <li>Take the rock with you to another new location and post again.</li>
              <li>Leave the rock behind where it can be found for the next person.</li>
              <li>
                Follow our Facebook:{" "}
                <a
                  href="https://www.facebook.com/groups/1733974850593785/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="social-link"
                >
                  <FaFacebookSquare size={20} className="social-icon" />
                  Aidens Rocks
                </a>
              </li>
              <li>
                Finally,{" "}
                <button
                  type="button"
                  className="link-style-btn"
                  onClick={() => setShowRequestForm(true)}
                >
                  request a new rock for your next adventure
                </button>
                .
              </li>
            </ol>
          </>
        ),
      });

      // Reset form fields after success
      setRockNumber("");
      setLocation("");
      setDate(todayLocal());
      setComment("");
      setImages([]);
      setName("");
      setEmail("");
      stagedRef.current.clear();
      submissionIdRef.current = null;
      if (fileInputRef.current) fileInputRef.current.value = null;
    } catch (err) {
      console.error("Upload failed:", err);
      const status = err.response?.status ?? 0;
      funnel.failed(err.response ? `server_${status}` : "network");
      if (isConnectionProblem(err)) {
        setDialog({
          type: "error",
          title: "Connection Lost",
          message: `The upload was interrupted: the connection dropped, or the site didn't answer in time. Your photos and details are still here, so press Submit again and it will pick up where it left off.${
            contactEmail
              ? ` If it keeps failing, try on Wi-Fi, or email us: ${contactEmail}`
              : " If it keeps failing, try on Wi-Fi."
          }`,
        });
      } else if (status >= 400 && status < 500 && typeof err.response?.data?.error === "string") {
        // The server's own reason (e.g. a bad email address, or too many
        // submissions), which never names a file.
        setDialog({
          type: "error",
          message: `${err.response.data.error}${
            contactEmail ? ` If it keeps failing, please email us: ${contactEmail}` : ""
          }`,
        });
      } else {
        setDialog({
          type: "error",
          message: `Sorry, something went wrong. The submit did not work.${
            contactEmail
              ? ` Please email us instead if it keeps failing: ${contactEmail}`
              : " Please try again later."
          }`,
        });
      }
    } finally {
      setLoading(false);
      setStageLabel("");
      setStagingProgress(0);
    }
  };

  // Close dialog handler
  const closeDialog = () => {
    setDialog(null);
    if (dialog?.type === "success") {
      onClose(); // Close form on success dialog close
    }
  };
  return (
    <>
      <div className="rock-form-overlay" onChangeCapture={funnel.onChangeCapture}>
        {heicLoading && (
          <div className="heic-spinner-overlay">
            <div className="heic-spinner"></div>
            <p className="heic-spinner-text">Converting HEIC images...</p>
          </div>
        )}

        <div className="rock-form">
          <div className="rock-form-header">
            <h2 id="upload-rock-title">Upload Your Rock</h2>
            <button
              type="button"
              onClick={onClose}
              className="close-btn"
              aria-label="Close form"
              disabled={loading}
            >
              ×
            </button>
          </div>

          <p className="upload-note">
            <strong>
              Thank you for helping us remember our baby! Provide the rock number, location, comment, and at least 1 image or video.  After you submit check the Track the Rocks page for the post.  Large videos may take a little time to upload.
            </strong>
          </p>

          <form onSubmit={handleSubmit}>
            {/* Rock Number */}
            <label htmlFor="rockNumber">
              Rock Number: <span className="required">*</span>
            </label>
            <input
              type="number"
              min="0"
              id="rockNumber"
              placeholder="Enter 0, if the rocknumber is not visable."
              value={rockNumber}
              onChange={(e) => setRockNumber(e.target.value)}
              required
            />

            {/* Name */}
            <label htmlFor="name">Name:</label>
            <input
              id="name"
              type="text"
              value={name}
              placeholder="(optional)"
              onChange={(e) => setName(e.target.value)}
            />

            {/* Email */}
            <label htmlFor="email">Email:</label>
            <input
              id="email"
              type="email"
              value={email}
              placeholder="(optional) - If provided, we may contact you!"
              onChange={(e) => setEmail(e.target.value)}
            />

            {/* Location */}
            <label htmlFor="location">
              Location: <span className="required">*</span>
            </label>
            <input
              id="location"
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              required
            />

            {/* Date */}
            <label htmlFor="date">Date:</label>
            <input
              id="date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />

            {/* Comment */}
            <label htmlFor="comment">
              Comment: <span className="required">*</span>
            </label>
            <textarea
              id="comment"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              required
            />

            {/* Images */}
            <label htmlFor="images">
              Photos/Videos: <span className="required">*</span>
            </label>
            <div className="images-input-row">
              {/* Hidden native file input */}
              <input
                id="images"
                type="file"
                multiple
                accept="image/*,video/*"
                onChange={handleImageChange}
                ref={fileInputRef}
                className="hidden-file-input"
              />

              {/* Button and count */}
              <div className="image-select-wrapper">
                <button
                  type="button"
                  className="select-images-btn"
                  onClick={() => fileInputRef.current && fileInputRef.current.click()}
                  disabled={loading}
                >
                  Select Files
                </button>
                <span className="image-count">{countLabel}</span>
              </div>
            </div>


            {/* Image previews container including error message */}
            <div className="image-preview-container">
              {/* Error message centered */}
              {imageError && (
                <p className="image-error-message">{imageError}</p>
              )}

              {images.length > SOFT_FILE_LIMIT && (
                <p className="image-soft-note">
                  {`More than ${SOFT_FILE_LIMIT} is fine. They'll all be uploaded; it may just take a little longer.`}
                </p>
              )}

              {/* Preview images */}
              <div className="image-previews-flex">
                {images.map((img, index) => (
                  <div className="image-container" key={index}>
                    {img.file.type.startsWith("video/") ? (
                      <video src={img.url} muted />
                    ) : (
                      <img src={img.url} alt={`Preview ${index}`} />
                    )}
                    <button
                      type="button"
                      className="remove-image-btn"
                      onClick={() => handleRemoveImage(index)}
                      disabled={loading}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>


            {/* Submit */}
            <div className="full-width">
              <button
                type="submit"
                className="submit-btn"
                disabled={!isSubmitEnabled}
              >
                {loading ? (
                  <>
                    {stageLabel || "Uploading"}
                    {stagingProgress > 0 ? ` ${stagingProgress}%` : ""}
                    <span className="spinner" />
                  </>
                ) : (
                  "Submit"
                )}
              </button>
              {loading && stagingProgress > 0 && (
                <div className="staging-progress-track">
                  <div
                    className="staging-progress-fill"
                    style={{ width: `${stagingProgress}%` }}
                  />
                </div>
              )}
            </div>
          </form>
        </div>
      </div>
      {/* Submit Success/Error Dialog */}
      {dialog && (
        <div className="upload-result-overlay" role="alertdialog" aria-modal="true">
          <div className="upload-result-box">
            <h3 className="upload-result-title" style={{ textAlign: "center" }}>
              {dialog.title || (dialog.type === "success" ? "Thank You!" : "Submit Failed")}
            </h3>
            <div className="upload-result-message">{dialog.message}</div>
            <button
              type="button"
              onClick={closeDialog}
              className="upload-result-close-btn"
              autoFocus
            >
              Close
            </button>
          </div>
        </div>
      )}
      {showRequestForm && (
        <ContactReqestRocks onClose={() => setShowRequestForm(false)} source="upload_form" />
      )}
    </>
  );
}
