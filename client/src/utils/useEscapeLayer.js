import { useEffect, useRef } from "react";

// Escape for stacked popups (RockPopup, RockJourneyDialog): one press closes
// only the topmost open one, so closing a rock's journey leaves the rock
// popup under it, and that popup leaves the Dialog under it.
//
// Listens on document in the capture phase, before the shared Dialog's own
// (bubble-phase) Escape listener, and stops the event when a layer takes it,
// so a Dialog underneath stays open. An open lightbox (yet-another-react-
// lightbox) handles its own Escape: then no layer takes it, and the event
// is marked so Dialog ignores it too (isLightboxEscape).
const layers = [];
const lightboxEscapes = new WeakSet();

function onEscapeCapture(e) {
  if (e.key !== "Escape") return;
  if (document.querySelector(".yarl__portal_open")) {
    lightboxEscapes.add(e);
    return;
  }
  const top = layers[layers.length - 1];
  if (!top) return;
  e.stopImmediatePropagation();
  top.current?.();
}

if (typeof document !== "undefined") {
  document.addEventListener("keydown", onEscapeCapture, true);
}

// True for an Escape keypress that closed (or was meant for) an open lightbox.
export const isLightboxEscape = (e) => lightboxEscapes.has(e);

// onClose runs on Escape while this layer is the topmost one; `active` adds
// it to the stack (newest on top) and takes it off again.
export default function useEscapeLayer(onClose, active = true) {
  const ref = useRef(onClose);
  ref.current = onClose;

  useEffect(() => {
    if (!active) return undefined;
    layers.push(ref);
    return () => {
      const i = layers.lastIndexOf(ref);
      if (i >= 0) layers.splice(i, 1);
    };
  }, [active]);
}
