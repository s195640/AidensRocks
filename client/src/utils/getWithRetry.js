import axios from "axios";
import { isConnectionFailure } from "./activity";

const RETRY_AFTER_MS = 2000;

// A GET the page needs to draw itself: the menu, the page's text, site
// settings, the music list. If the connection fails (no answer, or a gateway
// error while the server restarts), it's tried once more after a moment, so
// a short blip doesn't leave the page without its menu or text. Any other
// failure (a 500, a 404) isn't retried. Only a failure of the second try is
// reported to Site Health (willRetry, utils/activity.js).
export async function getWithRetry(url, config = {}) {
  try {
    return await axios.get(url, { ...config, willRetry: true });
  } catch (err) {
    if (axios.isCancel(err) || !isConnectionFailure(err.response?.status ?? 0)) throw err;
    await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
    return axios.get(url, config);
  }
}
