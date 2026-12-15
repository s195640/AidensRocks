// The "Upload Your Rock" form.
import { Buffer } from "node:buffer";
import { test, expect } from "@playwright/test";
import { ACCOUNTS, MAILPIT, PASSWORD, trackErrors } from "./helpers";

const openUploadForm = async (page) => {
  await page.goto("/share-your-rock");
  await page.getByRole("button", { name: "Upload Your Rock" }).first().click();
  await expect(page.locator(".rock-form-overlay")).toBeVisible();
};

test.describe("in a US evening (UTC is already tomorrow)", () => {
  test.use({ timezoneId: "America/New_York" });

  test("[C5] the date defaults to the visitor's local today", async ({ page }) => {
    // 9:30pm New York == 01:30 UTC the next day
    await page.clock.setFixedTime(new Date("2025-09-01T21:30:00-04:00"));
    await openUploadForm(page);
    await expect(page.locator('.rock-form-overlay input[type="date"]').first()).toHaveValue("2025-09-01");
  });
});

// A valid 1x1 PNG, so the server can read each file on submit.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

test("[0.21.1] more than 10 photos: all kept with a note, sent in pieces, submitted", async ({ page }) => {
  await openUploadForm(page);
  const form = page.locator(".rock-form-overlay");
  await form.locator("#images").setInputFiles(
    Array.from({ length: 12 }, (_, i) => ({ name: `photo-${i + 1}.png`, mimeType: "image/png", buffer: PNG }))
  );
  await expect(form.locator(".image-container")).toHaveCount(12);
  await expect(form.locator(".image-count")).toHaveText("12 files · 0.1 MB of 500 MB");
  await expect(form.locator(".image-soft-note")).toContainText("More than 10 is fine.");
  await expect(form.locator(".image-error-message")).toHaveCount(0);

  const pieces = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/upload-rock/stage-chunk")) pieces.push(req.url());
  });
  // Rock 0 (number not visible) stays hidden, so the public pages other
  // tests check are unchanged.
  await form.locator("#rockNumber").fill("0");
  await form.locator("#location").fill("E2E Falls");
  await form.locator("#comment").fill("Twelve photos at once");
  await form.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.locator(".upload-result-title")).toHaveText("Thank You!");
  expect(pieces).toHaveLength(12);
});

test("the upload form opens above the navbar", async ({ page }) => {
  await openUploadForm(page);
  const navBox = await page.locator("nav").first().boundingBox();
  const onTop = await page.evaluate(
    ({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".rock-form-overlay"),
    { x: navBox.x + navBox.width / 2, y: navBox.y + navBox.height / 2 }
  );
  expect(onTop).toBe(true);
});

// Two small real photos (40x30), the kinds phones send.
const JPEG_PHOTO = Buffer.from(
  "/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAeACgDASIAAhEBAxEB/8QAGQABAQADAQAAAAAAAAAAAAAAAAYDBAUH/8QAIxAAAQQBAwQDAAAAAAAAAAAAAAECAwQFBhESIjWCshRUk//EABUBAQEAAAAAAAAAAAAAAAAAAAUE/8QAIxEAAQQBAwQDAAAAAAAAAAAAAQACAxEEBRMxEhQhUYGR4f/aAAwDAQACEQMRAD8AyAFnp7s9fy9lEs/M7OMSdN2a9e0ZiY3cvLLrxajAeiHO1D2ex4+yBsOubsjY9urIHPv4Vsml7bC/r4F8fqjAAPohCtwVuvFioGSWImPTlu1z0RU6lJIEebhty4xG41RtU42Qcd5eBavPnVPtQfohoZ23XlxU7I7ET3rx2a16Kq9SEkCCLRI4pGyB58EH6VcmqPewsLeUAA2i1//Z",
  "base64"
);
const PNG_PHOTO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAACgAAAAeCAYAAABe3VzdAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAATUlEQVR4nO3OQQ0AMQwDwUA1jIIwHCMJoRyJk9JK+5j/lJy5WW0HRNAEs54QQV8Q7JxfiWAIDsEmaIJDsAma4BDUotoOiKAJZj2hl4MfgS+4LXsEg8UAAAAASUVORK5CYII=",
  "base64"
);

// This upload's "New Rock Journey" email to the family: the one whose text
// has the unique word put in the comment.
async function journeyEmailFor(request, marker) {
  for (let i = 0; i < 100; i++) {
    const { messages = [] } = await (await request.get(`${MAILPIT}/api/v1/messages?limit=50`)).json();
    for (const m of messages.filter((msg) => msg.Subject.includes("New Rock Journey"))) {
      const mail = await (await request.get(`${MAILPIT}/api/v1/message/${m.ID}`)).json();
      if (`${mail.HTML}${mail.Text}`.includes(marker)) return mail;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("no New Rock Journey email for this upload");
}

// Deletes a journey the way Admin -> Journey does.
async function removeJourney(request, rpsKey) {
  const login = await request.post("/api/auth/login", { data: { email: ACCOUNTS.admin, password: PASSWORD } });
  const { token } = await login.json();
  return request.delete(`/api/journey-admin/${rpsKey}`, { headers: { Authorization: `Bearer ${token}` } });
}

// A visitor adds a stop to their rock's journey through the real form, end
// to end: the photos go up in pieces, the submit is accepted, the background
// job publishes the stop, it shows on Track the Rocks with both photos, and
// the family's "New Rock Journey" email has both attached. Rock 101 is a
// catalog rock with two seeded trips, like a real visitor's rock. The stop is
// deleted at the end, so any test that runs later sees the seeded two trips.
test("[0.21.8] a visitor adds a journey: saved, published with its photos, and the family emailed", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const errors = trackErrors(page);
  const marker = `journeye2e${Date.now()}`;
  const location = "E2E Journey Falls";
  const comment = `Left it by the waterfall ${marker}`;
  let rpsKey = null;
  try {
    await openUploadForm(page);
    const form = page.locator(".rock-form-overlay");
    await form.locator("#rockNumber").fill("101");
    await form.locator("#name").fill("E2E Visitor");
    await form.locator("#email").fill("journey-e2e@example.com");
    await form.locator("#location").fill(location);
    await form.locator("#date").fill("2025-10-01");
    await form.locator("#comment").fill(comment);
    await form.locator("#images").setInputFiles([
      { name: "waterfall.jpg", mimeType: "image/jpeg", buffer: JPEG_PHOTO },
      { name: "trail.png", mimeType: "image/png", buffer: PNG_PHOTO },
    ]);
    await expect(form.locator(".image-container")).toHaveCount(2);

    const submitted = page.waitForResponse(
      (res) => res.request().method() === "POST" && new URL(res.url()).pathname === "/api/upload-rock"
    );
    await form.getByRole("button", { name: "Submit", exact: true }).click();
    const response = await submitted;
    expect(response.status()).toBe(200);
    const saved = await response.json();
    rpsKey = saved.rpsKey;
    await expect(page.locator(".upload-result-title")).toHaveText("Thank You!");

    // Public once the background job has made its web copies.
    await expect
      .poll(
        async () => (await (await request.get("/api/rock-posts/101")).json()).some((stop) => stop.uuid === saved.uuid),
        { timeout: 30_000 }
      )
      .toBe(true);

    // Track the Rocks: a third trip, the newest, with both photos showing.
    await page.goto("/track-the-rocks");
    const rock = page.locator(".rock-journey-outer", {
      has: page.locator(".rock-banner", { hasText: "Aiden's Rock: 101" }),
    });
    await expect(rock.locator(".rock-banner")).toContainText("Trips: 3");
    await expect(rock.locator(".rock-banner")).toContainText("06/01/25 - 10/01/25");
    await expect(rock.locator(".rock-banner")).not.toContainText("NaN");
    const stop = rock.locator(".rock-collection", { hasText: location });
    await expect(stop.locator(".journey-number")).toHaveText("Journey: 3");
    await expect(stop.locator(".date-text")).toHaveText("10/01/2025");
    await expect(stop.locator(".comment-section")).toHaveText(comment);
    const photos = stop.locator("img.thumbnail");
    await expect(photos).toHaveCount(2);
    for (const photo of await photos.all()) {
      await expect.poll(() => photo.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
    }

    // The family's email for this upload, with both photos attached.
    const mail = await journeyEmailFor(request, marker);
    expect(mail.Subject).toBe("New Rock Journey: Rock 101");
    expect(mail.To.map((to) => to.Address)).toContain("journeys@aidensrocks.com");
    expect(mail.Attachments).toHaveLength(2);
    expect(errors).toEqual([]);
  } finally {
    if (rpsKey) {
      const removed = await removeJourney(request, rpsKey);
      if (!removed.ok()) console.warn(`Couldn't remove test journey ${rpsKey}: ${removed.status()}`);
    }
  }
});
