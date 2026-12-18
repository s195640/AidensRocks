import { useState } from "react";
import RockPopup from "./RockPopup";
import RockPhoto from "../rock-photo/RockPhoto";
import "./RockImage.css";

const RockImage = ({ rockNumber, totalTrips, startDate, latestDate, artists = [] }) => {
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  const handleImageClick = () => {
    setIsDialogOpen(true);
  };

  const closeDialog = () => {
    setIsDialogOpen(false);
  };

  return (
    <>
      <div className="rock-image-container" onClick={handleImageClick}>
        {/* The full a.webp, shown at 50px (sharper than a_sm on high-DPI screens). */}
        <RockPhoto rockNumber={rockNumber} compact alt="Rock" className="rock-image" />
      </div>

      {isDialogOpen && (
        <RockPopup
          rockNumber={rockNumber}
          totalTrips={totalTrips}
          startDate={startDate}
          latestDate={latestDate}
          artists={artists}
          onClose={closeDialog}
          journeyLink={false}
        />
      )}
    </>
  );
};

export default RockImage;
