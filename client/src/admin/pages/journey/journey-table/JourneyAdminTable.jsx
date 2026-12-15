import { useMemo, useState } from "react";
import Table from "../../../../components/simple-components/table/Table";
import { FaEdit, FaTrash } from "react-icons/fa";
import Dialog from "../../../../components/simple-components/dialog/Dialog";
import RockPhoto from "../../../../components/rock-photo/RockPhoto";
import { formatLocalDateTime } from "../../../../utils/localDate";
import styles from "./JourneyAdminTable.module.css";

const JourneyAdminTable = ({
  posts,
  handleToggleShow,
  handleDelete,
  handleEdit,
  openImageDialog,
  openImagesLightbox,
}) => {
  const [commentDialog, setCommentDialog] = useState({ open: false, text: "" });
  const [searchTerm, setSearchTerm] = useState("");

  const rockTotals = useMemo(() => {
    const totals = {};
    posts.forEach((p) => {
      totals[p.rock_number] = (totals[p.rock_number] || 0) + 1;
    });
    return totals;
  }, [posts]);

  const _data = posts.map((u) => ({
    ...u,
    _coordinates:
      u.latitude && u.longitude
        ? `${Math.trunc(u.latitude * 1e2) / 1e2}, ${Math.trunc(
          u.longitude * 1e2
        ) / 1e2}`
        : "",
    _comment:
      u.comment && u.comment.length > 150
        ? `${u.comment.substring(0, 150)} (...)`
        : u.comment,
    _rockTotal: rockTotals[u.rock_number] || 0,
  }));

  const searchedData = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return _data;
    return _data.filter((u) =>
      [u.rock_number, u.location, u.comment, u.name, u.email].some((field) =>
        String(field ?? "").toLowerCase().includes(term)
      )
    );
  }, [searchTerm, posts]);

  const unprocessedData = searchedData.filter((u) => !(u.latitude && u.longitude));
  const processedData = searchedData.filter((u) => u.latitude && u.longitude);

  const defaultSort = { key: "date", direction: "desc" };

  const columns = useMemo(
    () => [
      { key: "image", label: "Image", defaultWidth: 50, sortable: false },
      { key: "rock_number", label: "Rock", defaultWidth: 60, sortable: true },
      {
        key: "rock_total",
        label: "Rock Total",
        defaultWidth: 80,
        sortable: true,
        sortValue: (row) => row._rockTotal,
      },
      { key: "location", label: "Location", sortable: true },
      {
        key: "coordinates",
        label: "Coordinates",
        sortable: true,
        sortValue: (row) => row._coordinates,
      },
      { key: "date", label: "Date", defaultWidth: 120, sortable: true },
      {
        key: "comment",
        label: "Comment",
        sortable: true,
        sortValue: (row) => row._comment,
      },
      { key: "name", label: "Name", sortable: true },
      { key: "email", label: "Email", sortable: true },
      { key: "show", label: "Show", defaultWidth: 50, sortable: true },
      {
        key: "email_sent",
        label: "Email Sent",
        defaultWidth: 80,
        sortable: true,
      },
      {
        key: "email_dt",
        label: "Email Date",
        defaultWidth: 120,
        sortable: true,
      },
      {
        key: "total_images",
        label: "Images",
        defaultWidth: 80,
        sortable: true,
      },
      { key: "actions", label: "Actions", defaultWidth: 80, sortable: false },
    ],
    []
  );

  const renderCell = (post, colKey) => {
    switch (colKey) {
      case "image":
        // Rock 0 ("number unknown") has no catalog picture to show.
        if (!(Number(post.rock_number) > 0)) return null;
        return (
          <div style={{ display: "flex", justifyContent: "center", alignItems: "center" }}>
            {/* The "no photo yet" stone (it used to be hidden) flags a post
                for a rock that has no catalog photo, or isn't in the catalog. */}
            <RockPhoto
              rockNumber={post.rock_number}
              thumb
              alt=""
              className={styles.thumb}
              onClick={() => openImageDialog(post.rock_number)}
              style={{ cursor: "pointer" }}
            />
          </div>
        );

      case "total_images":
        return (
          <div style={{ display: "flex", justifyContent: "center", alignItems: "center" }}>
            {post.total_images > 0 ? (
              <button
                className={styles.imageButton}
                onClick={() => openImagesLightbox(post)}
                style={{ fontSize: "0.65rem" }}
              >
                Images {post.total_images}
              </button>
            ) : (
              "-"
            )}
          </div>
        );

      case "coordinates":
        return post._coordinates;

      case "rock_total":
        return post._rockTotal;

      case "comment":
        return (
          <div
            onClick={() =>
              setCommentDialog({ open: true, text: post.comment || "" })
            }
            style={{ cursor: "pointer" }}
          >
            {post._comment || "-"}
          </div>
        );

      case "date":
        return post.date ? post.date.replace("T", " ").slice(0, 16) : "-";

      case "show":
        return (
          <div style={{ display: "flex", justifyContent: "center" }}>
            <input
              type="checkbox"
              checked={post.show}
              onChange={() => handleToggleShow(post.rps_key, post.show)}
              className={styles.checkboxCell}
            />
          </div>
        );

      case "email_dt":
        return post.email_dt ? formatLocalDateTime(post.email_dt) : "-";

      case "email_sent":
        return (
          <div style={{ display: "flex", justifyContent: "center" }}>
            <input
              type="checkbox"
              checked={!!post.email_sent}
              disabled
              readOnly
              className={styles.checkboxCell}
            />
          </div>
        );

      case "actions":
        return (
          <div style={{ display: "flex", gap: "12px", justifyContent: "center" }}>
            <FaEdit
              size={20}
              style={{
                color: "#5bc0de",
                cursor: "pointer",
                transition: "transform 0.2s",
              }}
              onClick={() => handleEdit(post)}
              onMouseEnter={(e) => (e.currentTarget.style.transform = "scale(1.2)")}
              onMouseLeave={(e) => (e.currentTarget.style.transform = "scale(1)")}
            />
            <FaTrash
              size={20}
              style={{
                color: "red",
                cursor: "pointer",
                transition: "transform 0.2s",
              }}
              onClick={() => handleDelete(post.rps_key)}
              onMouseEnter={(e) => (e.currentTarget.style.transform = "scale(1.2)")}
              onMouseLeave={(e) => (e.currentTarget.style.transform = "scale(1)")}
            />
          </div>
        );

      default:
        return post[colKey] ?? "-";
    }
  };

  return (
    <>
      <div className={styles.sectionHeadingRow}>
        <h3 className={styles.sectionHeading}>
          Unprocessed (No Coordinates)
        </h3>
        <input
          type="text"
          placeholder="Search rock #, location, comment, name, email..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className={styles.searchInput}
        />
      </div>
      {unprocessedData.length === 0 ? (
        <p className={styles.emptyMessage}>No unprocessed journey entries.</p>
      ) : (
        <Table
          columns={columns}
          data={unprocessedData}
          renderCell={renderCell}
          fontSize={"0.65rem"}
          defaultSort={defaultSort}
        />
      )}

      <h3 className={styles.sectionHeading}>Processed</h3>
      <Table
        columns={columns}
        data={processedData}
        renderCell={renderCell}
        fontSize={"0.65rem"}
        defaultSort={defaultSort}
      />

      <Dialog
        isOpen={commentDialog.open}
        onClose={() => setCommentDialog({ open: false, text: "" })}
        title="Full Comment"
        buttonPanel={<button
          className={styles.closeButton}
          onClick={() => setCommentDialog({ open: false, text: "" })}
        >
          ✕
        </button>}
      >
        <div className={styles.commentText}>
          {commentDialog.text || "(No comment)"}
        </div>
      </Dialog>
    </>
  );
};

export default JourneyAdminTable;
