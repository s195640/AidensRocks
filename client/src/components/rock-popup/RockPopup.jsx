// RockPopup.jsx
import { useState } from "react";
import { createPortal } from "react-dom";
import RockPhoto from "../rock-photo/RockPhoto";
import RockJourneyDialog from "../rock-map/rock-journey-dialog/RockJourneyDialog";
import useEscapeLayer from "../../utils/useEscapeLayer";
import "./RockPopup.css";

// journeyLink: "Total Trips" opens the rock's journey when it has any. Off
// where the popup is opened from inside a journey already (RockImage on a
// RockBanner), which would open the same journey again on top of itself.
const RockPopup = ({
  rockNumber,
  totalTrips,
  startDate,
  latestDate,
  artists = [],
  onClose,
  journeyLink = true,
}) => {
  const [showJourney, setShowJourney] = useState(false);

  useEscapeLayer(onClose);

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="rock-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="dialog-header">
          Rock: {rockNumber}
        </div>

        {/* Render artist info */}
        {artists.length > 0 && (
          <div className="dialog-artists">
            {artists.map((artist, index) => (
              <p key={index}>
                Artist: {artist}
              </p>
            ))}
          </div>
        )}

        <div className="rock-image-wrapper">
          <RockPhoto rockNumber={rockNumber} alt="Full Rock" className="dialog-rock-image" />
        </div>

        <div className="dialog-details">
          <p>
            {journeyLink && totalTrips > 0 ? (
              <button
                type="button"
                className="rock-dialog-journey-link"
                title="Show this rock's journey"
                onClick={() => setShowJourney(true)}
              >
                <strong>Total Trips:</strong> {totalTrips}
              </button>
            ) : (
              <>
                <strong>Total Trips:</strong> {totalTrips}
              </>
            )}
          </p>
          <p>
            <strong>Start Date:</strong> {startDate}
          </p>
          <p>
            <strong>Latest Date:</strong> {latestDate}
          </p>
          <button onClick={onClose}>Close</button>
        </div>

        {/* Portaled to <body> so it stacks over this popup (and any Dialog
            under it) instead of inside an ancestor's stacking context or a
            transformed Dialog. Kept inside .rock-dialog in the React tree so
            its clicks don't reach this popup's backdrop and close it too. */}
        {showJourney &&
          createPortal(
            <RockJourneyDialog rockNumber={rockNumber} onClose={() => setShowJourney(false)} />,
            document.body
          )}
      </div>
    </div>
  );
};

export default RockPopup;
