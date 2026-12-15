# Artist Rocks — Summary Issue Log

Feature-scoped log, separate from other features' logs under `data/ai-build-docs/`. Append one entry per phase.

## Phase 1 — Rock count + "rocks painted" popup on Admin → Artists (2026-12-15)
**Status:** Complete (awaiting manual UI verification)
**Files changed:**
- New: `client/src/components/rock-gallery/RockGallery.jsx` (+ `.module.css`), `client/src/admin/pages/users/artist-rocks-dlg/ArtistRocksDlg.jsx` (+ `.module.css`), this file
- Changed: `server/src/routes/users.js`, `client/src/pages/all-rocks/AllRocks.jsx` (+ `.module.css`), `client/src/admin/pages/users/Users.jsx`, `client/src/admin/pages/users/user-table/UserTable.jsx` (+ `.module.css`), `server/tests/api/admin-crud.test.mjs`, `server/tests/api/auth-matrix.test.mjs`, `VERSION`

**Summary:**
- `GET /api/users` now returns `rock_count` per artist (distinct catalog rocks in `artist_link`). The Artists table shows it as a sortable "Rocks" column.
- New admin-only `GET /api/users/:id/rocks`: the artist's rocks in the same shape as `GET /api/rock-posts/allrocks` (`rock_number`, all artists on the rock, newest first).
- Clicking an artist's name or rock count opens "Rocks painted by <name>": the All Rocks grid and lightbox at a smaller row height.
- The All Rocks grid + lightbox moved into the shared `RockGallery` component (with `toRockPhotos`). The All Rocks page looks and behaves the same.
- No schema or data change, so no migration.
- **VERSION:** `0.21.8` → `0.22.0` (new feature folder).

**Issues/gotchas encountered:**
- `Dialog` closes on any Escape in the document, so the Escape that closes the lightbox also closed the popup. `RockGallery` now reports lightbox open/closed (`onLightboxChange`), and the popup ignores Escape while the lightbox is open.
- The count includes every catalog rock linked to the artist, whether or not it has a photo or a visible journey (rocks without a photo show the "no photo" stone, as on All Rocks).

**Open questions for human review:**
1. Should the popup also show each rock's journey count / link to its journey page?

## Phase 2 — Same popup on the Dashboard's "Aidens Rocks Details" (2026-12-15)
**Status:** Complete (awaiting manual UI verification)
**Files changed:**
- New: `client/src/admin/components/rocks-gallery-dlg/RocksGalleryDlg.jsx` (+ `.module.css`). Replaces `admin/pages/users/artist-rocks-dlg/ArtistRocksDlg`.
- Changed: `server/src/routes/arDetails.js`, `client/src/admin/components/ar-details/ARDetails.jsx` (+ `.module.css`), `client/src/admin/pages/users/Users.jsx`, `server/tests/api/public-reads.test.mjs`, `VERSION`

**Summary:**
- The popup is now a generic `RocksGalleryDlg` (`title`, `url`, `emptyText`), used by Admin → Artists and the Dashboard.
- Dashboard → Aidens Rocks Details: an artist's name or rock count opens "Rocks painted by <name>". The total "Rocks:" count opens "All Rocks" (`/api/rock-posts/allrocks`).
- `GET /api/ar-details` `artistsTable` rows now carry `ra_key` (additive; All Rocks ignores it).
- **VERSION:** `0.22.0` → `0.22.1`.

**Issues/gotchas encountered:**
- The dashboard's artist count counts `artist_link` rows; the Artists page counts distinct rocks. They only differ if an artist is linked to the same rock twice.

## Phase 3 — All Rocks: up to 5 rocks per row (2026-12-15)
**Status:** Complete (awaiting manual UI verification)
**Files changed:**
- Changed: `client/src/components/rock-gallery/RockGallery.jsx`, `client/src/components/content-body/ContentBody.jsx`, `client/src/pages/all-rocks/AllRocks.jsx` (+ `.module.css`), `VERSION`

**Summary:**
- `RockGallery` takes an optional `maxPerRow` (+ `minTileWidth`, default 220px): rocks per row = as many as fit at that minimum width, capped at `maxPerRow`. The row height is set so exactly that many fill each row (`rowConstraints.maxPhotos` caps it).
- All Rocks uses `maxPerRow={5}`. Its content box is widened from 1000px to 1500px through a new optional `ContentBody` `maxWidth` prop (other pages unchanged), and the gallery's own 1200px cap was removed.
- Approximate rocks per row by page width: 5 on wide screens (~1350px+), 4 / 3 / 2 as it narrows, 1 on phones.
- The admin rocks popup keeps its fixed 200px row height.
- **VERSION:** `0.22.1` → `0.22.2`.

## Phase 4 — My Rocks: "Find a rock" thumbnails open the enlarged view (2026-12-15)
**Status:** Complete (awaiting manual UI verification)
**Files changed:** `client/src/pages/follow-rocks/FollowRocks.jsx`, `VERSION`

**Summary:**
- The search results' thumbnails had the pointer cursor but no click handler. They now open the same `LightboxRock` as the "Rocks you follow" table.
- Search rows come from `/api/rock-posts/allrocks`, where `artists` is one joined string; it is passed to `LightboxRock` as a single `{ display_name }` so the caption reads the same as the table's.
- **VERSION:** `0.22.2` → `0.22.3`.
