import { useContext, useEffect, useLayoutEffect } from "react";
import { audioPlayerDispatchContext } from "react-modern-audio-player";

// Invisible helper mounted inside the audio player (via
// AudioPlayer.CustomComponent, which injects `audioPlayerState`).
//
// The library mounts a wavesurfer waveform even with progress "bar" (it's
// 0 px high and invisible then) and loads every song into it. Given no
// peaks, wavesurfer downloads the whole song with fetch() and decodes it to
// draw them, and it calls audio.load(), which Chrome and Safari treat as
// overriding preload="none". So the first song was downloaded on every page
// view. The waveform is never shown, so its load() does nothing here, and a
// song is downloaded only when play is pressed. This is a layout effect: the
// library calls load() from a normal effect in the same commit, and layout
// effects run before those.
//
// react-modern-audio-player calls audio.play() without handling the returned
// promise, so when the browser refuses to start playback (iOS Safari:
// NotSupportedError "The operation is not supported." when the source can't
// be loaded, NotAllowedError when not tied to a tap) it becomes an unhandled
// rejection and the player is left showing "playing" with no sound. Wrap
// play() on this audio element to catch that and flip the player back to
// paused so the visitor can simply tap play again. AbortError (a play()
// interrupted by pause() or a track change) is a normal race and is ignored.
//
// A song that failed to load stays failed: play() alone never fetches it
// again. So pressing play after a failure loads it afresh first.
const PlayGuard = ({ audioPlayerState }) => {
  const dispatch = useContext(audioPlayerDispatchContext);
  const audioEl = audioPlayerState?.elementRefs?.audioEl;
  const waveform = audioPlayerState?.elementRefs?.waveformInst;

  useLayoutEffect(() => {
    if (!waveform) return undefined;
    waveform.load = () => {};
    return () => {
      delete waveform.load; // back to WaveSurfer.prototype.load
    };
  }, [waveform]);

  useEffect(() => {
    if (!audioEl) return undefined;
    const originalPlay = audioEl.play;
    audioEl.play = function play(...args) {
      if (this.error) this.load();
      const result = originalPlay.apply(this, args);
      if (!result?.catch) return result;
      return result.catch((err) => {
        if (err?.name === "AbortError") return;
        console.warn("Audio playback failed:", err);
        if (audioEl.paused) dispatch?.({ type: "CHANGE_PLAYING_STATE", state: false });
      });
    };
    return () => {
      audioEl.play = originalPlay;
    };
  }, [audioEl, dispatch]);

  return null;
};

export default PlayGuard;
