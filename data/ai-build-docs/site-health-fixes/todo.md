# Site Health Fixes — To-Do

From a review of the prod Site Health errors copied 2026-12-14 (90 days, New and Known): 31 groups, 394 occurrences. Two things were 75% of it: rock 405's missing catalog photo (216, real) and an automated "Windows Chrome/146" client on the home page (80, noise). Worked **item by item** with the user, in this order. Every item changes existing behavior, so each one needs the user's go-ahead before starting (CLAUDE.md). Log: `summary-issue-log.md`.

## 1. Broken rock photo on Track the Rocks — done (0.21.0)

- [x] **Data.** Rock 405 had public journey stops but no catalog row, so `/media/catalog/405/a.webp` didn't exist. Track the Rocks lists rocks by latest stop, so it was on page 1 for every visitor (216 times, 151 visitors). The user added rock 405 to the catalog; `a.webp` and `a_sm.webp` serve 200 (checked 2026-12-14).
- [x] **Code.** A rock without a catalog photo shows a "no photo yet" stone instead of a broken image, on the public pages and in the admin tables (which used to hide it), and rock emails leave the photo out.
- [x] **Manual, prod:** rock 405 is in the catalog, and its photo has been live since 2026-12-14. New catalog rows start as `available`, but 405 is already traveling, so the user set it to `assigned` in Admin → Rocks (2026-12-15).

## 2. Phone uploads time out or drop — done (0.21.1)

Site Health #21, #22, #30, #31. All photos up to 80 MB went in one `/api/upload-rock` request. The server's work after receiving them is quick (disk writes, `sharp`/`ffprobe` metadata, one transaction), so the time was the upload itself: Cloudflare gives up after 100 s without a response (524), and iOS kills long requests when Safari goes to the background.

- [x] Every file is staged through `/api/upload-rock/stage-chunk` in 5 MB pieces, each tried up to 5 times; the submit carries only the form fields. Each piece says where it goes (offset), so a re-sent piece is skipped, a cut-off one rewritten, and a gap answered with what the server has. Pressing Submit again after a failure carries on from where it got to.
- [x] The submit is safe to send twice (`submissionId` + a marker file): it is retried on a connection failure and never saves a journey twice.
- [x] **10 files is a soft limit** (the user's call, 2026-12-14: "keep as much as we can"). Past 10 the form only says it may take longer. The real limit is 500 MB per upload, all files together: the form keeps every file that fits and lists the rest, the server refuses more (413), and one staged file can no longer grow past 500 MB (was 2 GB). Prod data, 738 uploads: typically 5 MB, largest 74 MB, largest video 56 MB.
- [x] A clearer message for connection failures ("Connection Lost": status 0 / 408 / 502–504 / 520–527, or a stalled request). A 4xx shows the server's own reason.
- [x] New Rock Journey email: photos attached up to 15 MB, the rest counted with a pointer to Admin → Journey (Gmail refuses over 25 MB; one 6-photo journey was already 19 MB).
- [x] Piece rate limit 300 → 1,000 per 15 min per visitor.
- [x] **Manual, prod:** the 2026-11-13 16:52 524 (QR 624). Checked by the user on 2026-12-15: rock 624's 11/13 stop is on prod. The upload saved even though the visitor was shown "Submit Failed", which 0.21.1's short submit prevents.

## 3. Server hardening — server side done (0.21.2)

Site Health #17–20 (503s, 2026-12-02 10:44–10:49), #23–24 (500s, 2026-11-23 08:08), #28. The app never sends a 503, `/api/location` can't return a 500, and no server-side group was recorded, so these came from Cloudflare/nginx or a moment when Node was down.

What the checks found (2026-12-14):
- Both prod servers: restart count 0 since the 2026-10-26 deploy, so Node hadn't crashed.
- Cloudflare Security Events: nothing for `/api/pages` in 30 days, and test requests with the same browsers got 200.
- #17–20 were one visitor in the Threads in-app browser, whose other requests reached the server in the same minutes. Most likely their app or connection. #23–24 came from a suspected bot (Chrome 139). Neither needs a fix.
- #28 (an `/api/ar-details` 500) was never recorded on the server. Most likely a moment the database didn't answer; errors from such a moment are now held and recorded.
- Media is on GlusterFS, kept in sync on both nodes, so a failover keeps every photo.

- [x] `db/pool.js`: a connection that dropped while idle (Postgres restart, network blip) stopped the server. Now it's logged and recorded ("Database connection lost", at most once a minute). The same goes for a connection a route has checked out for a transaction.
- [x] `connectionTimeoutMillis` 10 s: a missing database fails fast instead of hanging until Cloudflare's 524.
- [x] Errors while the database is down are held (up to 200, for a day) and recorded once it's back, with the time they happened.
- [x] An uncaught exception is recorded ("Server crash") before the server stops and Docker restarts it. With the database down, it's saved on that node and recorded after the restart. Unhandled rejections, which the server survives, now show as "Unhandled error" instead of "Server crash".
- [x] `GET /api/health` returns 200 `{ status, database, media, version }`, or 503 naming what failed. The old `/health` only answers inside Docker.
- [ ] **Manual:** add an uptime monitor (e.g. UptimeRobot) on `https://aidensrocks.com/api/health` that alerts on anything but 200.
- [ ] **Manual:** mark #17–20 and #24 Known in Site Health. #23 (an `/api/location` 500) is Fixed in 0.21.7 instead (item 5).
- [ ] **Later, optional:** a keepalived health check that calls each node's own `/api/health`, so the shared address moves when a node's app or database is down, not only when the machine is. keepalived is set up from environment variables only (`osixia/keepalived`), so this needs a config file mounted on both nodes.

## 4. Music player crash (styled-components error 17) — done (0.21.3)

Site Health #9: 4 times, 4 visitors, all Windows Chrome 145 on the home page, about every two weeks at 17:30 (2026-10-24 to 12-06). That pattern and the old browser version look automated (see the suspected bots in item 5), but a real visitor's extension could cause the same. styled-components is only used by `react-modern-audio-player`; error 17 means its `<style>` tag has no stylesheet (removed or blocked by an extension or injected CSP). The player's error boundary is `variant="hidden"` (`Footer.jsx`), so visitors lost the player, not the page.

- [x] The player is wrapped in `<StyleSheetManager disableCSSOMInjection>` (`ARAudioPlayer.jsx`). Its styles are written as text, as in development, so a missing stylesheet can't throw. styled-components is now a direct client dependency at `^5.3.11`, the same copy the player uses; no package changes.
- [x] Crash titles name the part that crashed: "Music player crashed: …", "Map crashed: …", "Page crashed: …". The categories are Player crash, Map crash and Page crash. A crash in a part is its own group; page crashes keep their fingerprint.
- [ ] **Manual:** after deploy, mark #9 Fixed in 0.21.3. It keeps its "Page crashed" title; a new player crash would show as a new "Music player crashed" group.

## 5. Noise in Site Health — done in 0.21.4–0.21.7; the suspected-bot flag waits (the user's call)

- [x] **#1 Broken audio, song 2 (80):** the 25 latest are an identical "Windows Chrome/146" (real visitors are on 157–158), a new visitor each time, no clicks, no play, error seconds after load. The 0.20.8 `preload="none"` never took effect: the player library always mounts a hidden waveform (even with `progress: "bar"`) that calls `audio.load()`, and Chrome and Safari treat an explicit `load()` as overriding `preload="none"`. So every page view downloaded song 2, which is first in the playlist. Now:
  - 0.21.4 made `load()` do nothing on the player's `<audio>`. The browser tests then showed the hidden waveform still downloaded the whole song with `fetch()` and decoded it to draw itself, on every full page load. **0.21.6:** the waveform's own `load()` does nothing (`PlayGuard.jsx`), which stops both downloads, so the song is fetched only when play is pressed.
  - Pressing play after a failed load loads the song again (`PlayGuard.jsx`). Before, play stayed dead until the page was reloaded.
  - `<audio>` errors are reported only after something asked it to play (`utils/activity.js`).
  - Song 2 in the dev media copy is a valid MP3 (64 kbps, 8.85 MB) that starts with a 2.6 MB tag, most likely embedded cover art.
- [x] **#2 Map tiles (6):** the delayed tile report now checks `mediaBlocked` too, like broken photos (0.20.16).
- [x] **#8, #25 Safari extensions:** `webkit-masked-url:` counts as an extension, stack frames of any scheme are read (a stack with only extension frames isn't ours), and extension messaging errors are matched by message (`runtime.sendMessage`, `No Listener: tabs:`, plus Chrome's two).
- [x] **Connection drops (#10, #12–16, #26, #27):** about 8 page loads where every request failed at once, split into one group per endpoint.
  - Two or more requests with no answer on one page are now one "Connection lost: several requests failed at once" report, listing the requests.
  - One on its own is reported as before.
  - The menu, site settings, page text and music list are tried once more after 2 s (`utils/getWithRetry.js`).
- [ ] **Manual, after deploy:**
  - Deploy the 0.21.7 server before its client, or both together. A 0.21.7 page talking to an older server would save visits and uploads with no IP or location.
  - Mark #1 Fixed in 0.21.6, and #2, #8 and #25 Fixed in 0.21.4.
  - Mark #16, #23 and #27 Fixed in 0.21.7. They were the old tracker's `/api/location` and `/api/ip` requests, which no page makes from 0.21.7 on, and a page from an older version doesn't reopen a Fixed group. This replaces Known for those three.
  - Mark the other connection drops Known, not Fixed: a single dropped request still lands in its own group.
- [x] **Legacy Tracker (0.21.7):** every page load asked `/api/ip` and `/api/location` (`components/tracker/Tracker.jsx`). The page then sent the answers back with the visit count (`/api/rock-count`, `counter_tracking`) and with each upload (`journey_tracking`, `metadata.txt`). 3 of the 31 groups (#16, #23, #27) were these two requests. Approved 2026-12-15 ("yes start").
  - The server reads both from the request (`ipAndGeo` in `utils/activity/requestInfo.js`), as Activity already does. An IP or location a page sends is ignored. The page still sends what only it knows (screen, language, time zone, referrer).
  - Nothing changes for visitors. The Admin dashboard's Statistics and Visitors by Day show the same data.
- [ ] **Later:** remove `/api/ip` and `/api/location` (`routes/misc.js`) and their lines in `auth-matrix.test.mjs`. They're kept for pages loaded before the 0.21.7 deploy; any later release can remove them.
- [ ] **Suspected bots:** `BOT_RE` only catches user agents that say they're bots (here: fake Chrome 40, 139, 145, 146). Possible: flag browsers far behind the newest Chrome seen, hidden by default behind an "Include suspected bots" toggle. A device that can't update would be hidden too. **The user's call, 2026-12-15:** wait, then look again 2–3 weeks after the 0.21.7 deploy and decide based on what's left.
- [x] **Song pictures (0.21.5):** each `song.mp3` started with its cover picture (2.6 MB in Our Greatest Baby, folder 2), which had to download before the song could start. The site never shows it: the player's picture is `sm.webp`, made from the image uploaded with the song. Approved 2026-12-15, including deleting the leftover folders.
  - Admin → Music saves `song.mp3` without the picture (`utils/music/songFile.js`). The original upload in `o/` keeps it. The other tags (title, artist, lyrics) and every byte of the audio stay the same.
  - `npm run clean-song-files` does the same for existing songs and deletes folders left behind by deleted songs. Before 0.10.4, deleting a song kept its files. There are 3 songs (folders 2, 4, 5). Folders 1 and 3 were leftovers; 3 was "Want To Be".
  - Dev, 2026-12-15: 8.85 → 6.25, 4.63 → 4.45 and 6.90 → 4.82 MB. Same audio bytes and length. Folders 1 and 3 (29 MB) deleted.
- [ ] **Manual, prod, after deploying 0.21.5, on ONE node** (the media folder is shared):
  - `docker exec server npm run clean-song-files` previews. Check it lists songs 2, 4 and 5 and only leftover folders 1 and 3. Then run `docker exec server npm run clean-song-files -- --apply`.
  - In Cloudflare (Caching → Purge Cache → Custom Purge), purge `https://aidensrocks.com/media/music/2/song.mp3` and the same for `4` and `5`. Until then some visitors may get the old copy, which is harmless (same audio).

## Before deploy

- [x] **One full regression on 0.21.8** (2026-12-15): lint, API 549, browser 91. Includes a new end-to-end browser test of a visitor adding a journey: form → Thank You → published on Track the Rocks with its photos → the family's email (`client/e2e/upload.spec.js`). See the log.
- [ ] **Deploy checklist** (prod goes from 0.20.19 straight to 0.21.8; this replaces the per-item steps above):
  - New files are untracked in git and must go out with the code. Without them the server can't start and the client won't build:
    - `client/src/components/rock-photo/RockPhoto.jsx`, `client/src/components/rock-photo/noPhoto.js`, `client/src/utils/getWithRetry.js`;
    - `server/scripts/cleanSongFiles.js`, `server/src/routes/health.js`, `server/src/utils/errors/crashHandler.js`, `server/src/utils/keyedLock.js`, `server/src/utils/music/songFile.js`, `server/src/utils/rock-upload/pickEmailAttachments.js`;
    - not needed on prod, but belong in the repo: 4 new test files in `server/tests/api/` and this folder.
  - No SQL, `.env`, nginx or compose changes. Deploy the server before the client, or both together, on both nodes.
  - After the deploy, on ONE node: `docker exec server npm run clean-song-files` (preview: songs 2, 4, 5; leftover folders 1 and 3 only), then `docker exec server npm run clean-song-files -- --apply`.
  - After the deploy, Site Health. "Fixed" records the version the server is running, so mark groups only after the deploy (it records 0.21.8; the per-item versions above don't matter).
    - Fixed (a recurrence reopens it and alerts): #1, #2, #3, #8, #9, #16, #21, #22, #23, #25, #27, #29, #30, #31.
    - Known (visitor mistakes, dropped connections, one-offs): #4–7, #10–15, #17–20, #24, #26, #28.
    - A new "Connection lost: several requests failed at once" group will appear over time: mark it Known.
  - Optional: purge the 3 song URLs in Cloudflare after the cleanup; add an uptime monitor on `https://aidensrocks.com/api/health`.
  - Prod data checks are done: rock 405 is set to `assigned`, and rock 624's 11/13 upload saved.

## 6. Visitor friction (optional)

- [ ] **#4/5 Verify link:** tokens are single-use and each resend cancels the older link (`utils/auth/tokens.js`). Say "already verified, sign in" for a used link on a verified account; offer "send a new link" when expired.
- [ ] **#6/7 Passwords:** 8+ characters with upper, lower, number and special (`utils/auth/password.js` + client `passwordRules.js`). NIST SP 800-63B advises against composition rules. The user's call.
- [ ] **#11 Rock search:** `type="number"` turns "#405" into "" on iPhone, then a native alert (`TrackTheRocks.jsx`). Numeric keyboard on a text field, strip non-digits, inline message.
- [ ] **Site Health hygiene:** mark visitor-mistake and connection-drop groups Known, not Fixed (they reopen); consider leaving Known groups out of the Dashboard's red error count.
- #29 (one broken journey photo, rock 476): public journeys only list `show = TRUE` images, so most likely it was hidden while that page was open. Nothing to do unless it recurs.
