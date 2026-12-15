import { useEffect } from "react";
import { useARContext } from "../../context/ARContext";

// What the browser knows about the visit, sent with the visit count
// (Counter.jsx, POST /api/rock-count) and with a rock upload. The visitor's
// IP address and rough location aren't here: the server reads them from the
// request itself (ipAndGeo in server/src/utils/activity/requestInfo.js).
// Before 0.21.7 this asked /api/ip and /api/location on every page load.
const Tracker = () => {
  const { setTrackerData } = useARContext();

  useEffect(() => {
    setTrackerData({
      timestamp: new Date().toISOString(),
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      language: navigator.language || navigator.userLanguage,
      screen: {
        width: window.screen.width,
        height: window.screen.height,
        colorDepth: window.screen.colorDepth,
      },
      window: {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
      },
      referrer: document.referrer || "Direct",
      cookiesEnabled: navigator.cookieEnabled,
      onlineStatus: navigator.onLine,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  }, [setTrackerData]);

  return null;
};

export default Tracker;
