# Rock Requests Found — Summary Issue Log

Feature-scoped log, separate from other features' logs under `data/ai-build-docs/`. Append one entry per phase. Builds on `rock-requests` and `request-rock-dialog`.

## Phase 1 — Journey link in the rock popup, Escape, Found column, Ready totals (2026-12-18)
**Status:** Complete (awaiting manual UI check)
**Files changed:**
- New: `client/src/utils/useEscapeLayer.js`, this file
- Changed: `server/src/routes/rockRequests.js`, `server/tests/api/admin-crud.test.mjs`, `server/tests/api/auth-matrix.test.mjs`, `client/src/components/rock-popup/RockPopup.jsx` (+ `.css`), `client/src/components/rock-popup/RockImage.jsx`, `client/src/components/rock-map/rock-journey-dialog/RockJourneyDialog.jsx` (+ `.module.css`), `client/src/components/simple-components/dialog/Dialog.jsx`, `client/src/components/rock-gallery/RockGallery.jsx`, `client/src/admin/components/rocks-gallery-dlg/RocksGalleryDlg.jsx`, `client/src/admin/pages/rock-requests/rock-requests-table/RockRequestsAdminTable.jsx` (+ `.module.css`), `VERSION`

**Summary:**
- **Rock popup → journey.** In `RockPopup`, "Total Trips: N" is a link when N > 0. It opens `RockJourneyDialog` (the map's journey dialog), portaled to `<body>`. So every admin place that opens a rock popup by number (the Rock Requests table and edit dialog) gets it. It's off (`journeyLink={false}`) in `RockImage`, the public popup opened from a RockBanner, which is already inside that rock's journey. `RockJourneyDialog` z-index 2000 → 2200, so it sits above the popup (2100).
- **Escape.** `useEscapeLayer` keeps a stack of open popups (`RockPopup`, `RockJourneyDialog`). One Escape press closes only the topmost one, so with Found dialog → rock popup → journey, each press closes one layer. It listens on document in the capture phase and stops the event, so the shared `Dialog` under a popup doesn't close on the same press. When a lightbox (journey photo) is open, the lightbox gets the Escape and nothing else does: `Dialog` now ignores an Escape that closes a lightbox (`isLightboxEscape`). Before this, closing a lightbox over a Dialog also closed the Dialog, except where a page worked around it.
- **Found column** (Rock Requests, all three tables, after Rock Numbers): the request's linked rocks (`catalog.rq_key`) that have at least one *public* journey stop (`visibleJourneySql`, the same rule the journey dialog uses, so a counted rock never opens as "not found"). `GET /api/rock-requests` returns it as `found_count`. "-" when no rocks are linked. Clicking the count opens `RocksGalleryDlg` ("Rocks sent to <name>"), filled by the new admin `GET /api/rock-requests/:rq_key/rocks` (`rock_number`, `artists`, `trips`). Each tile's title shows the trip count. Clicking a rock opens the rock popup instead of the lightbox (`RockGallery` `onPhotoClick`).
- **Ready totals:** the Pending section's breakdown line now starts with "Ready: N requests, M rocks" (requests marked Ready, and their `rocks_requested`).
- Tests: API test for `found_count` and the rocks endpoint (visible / hidden / imageless stops); the endpoint is in the auth matrix. Full regression passed (lint, API, browser).
- **VERSION:** `0.22.3` → `0.23.0` (new feature folder).

**Deploy:** no SQL. Deploy server + client.

**Open questions for human review:**
1. "Found" counts only rocks with a publicly visible stop (shown, with at least one visible photo). A rock whose only stop is hidden or still processing isn't counted. Flag if hidden stops should count.
2. The Found popup lists the rocks linked to that one request, not every request from the same person/email.
3. Escape closes one popup per press (topmost first), not all of them at once.

## Phase 2 — Found total on the Shipped section (2026-12-18)
**Status:** Complete (awaiting manual UI check)
**Files changed:** `client/src/admin/pages/rock-requests/rock-requests-table/RockRequestsAdminTable.jsx`, `VERSION`
- The Shipped section's breakdown line now starts with "Found: N rocks", the sum of `found_count` over the shipped requests shown (so it follows the search box, like the other totals).
- **VERSION:** `0.23.0` → `0.23.1`.
