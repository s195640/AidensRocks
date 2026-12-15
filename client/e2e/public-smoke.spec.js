// Every public route renders without script errors, and the navbar is
// built from the published pages.
import { test, expect } from "@playwright/test";
import { trackErrors } from "./helpers";

const ROUTES = [
  "/", "/share-your-rock", "/photos", "/birthdays", "/honoring-aiden",
  "/track-the-rocks", "/all-rocks", "/map", "/sudc",
  "/login", "/sign-up", "/forgot-password",
];

for (const route of ROUTES) {
  test(`renders ${route} without errors`, async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto(route);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("nav").first()).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("navbar lists the published pages", async ({ page }) => {
  await page.goto("/");
  const nav = page.locator("nav").first();
  for (const label of ["Home", "Share Your Rock", "Photos", "Track The Rocks", "Map", "SUDC"]) {
    await expect(nav.getByText(label, { exact: true }).first()).toBeAttached();
  }
});

test("an unknown path redirects home", async ({ page }) => {
  await page.goto("/definitely-not-a-page");
  await expect(page).toHaveURL(/\/$/);
});

test("[S16] hidden albums never reach the Photos page", async ({ page }) => {
  await page.goto("/photos");
  await expect(page.getByText("Visible Album").first()).toBeVisible();
  await expect(page.getByText("Hidden Album")).toHaveCount(0);
});

// [0.21.3] Site Health #9: some browsers (an extension, an injected content
// policy, some automated browsers) leave <style> tags with no stylesheet
// behind them. styled-components, inside the music player, threw "error 17"
// on that, and the player's error boundary hid the player.
test("[0.21.3] the music player still shows when style tags have no stylesheet", async ({ page }) => {
  const errors = trackErrors(page); // the crash logs "...JUIaE#17" here
  await page.addInitScript(() => {
    Object.defineProperty(HTMLStyleElement.prototype, "sheet", { configurable: true, get: () => null });
    Object.defineProperty(Document.prototype, "styleSheets", { configurable: true, get: () => [] });
  });
  await page.goto("/");
  await expect(page.locator(".play-button").first()).toBeVisible();
  // ...and styled: its rules are written into the page as text.
  const styledText = await page.locator("style[data-styled]").evaluateAll((els) => els.map((el) => el.textContent).join(""));
  expect(styledText.length).toBeGreaterThan(0);
  await page.waitForLoadState("networkidle");
  expect(errors).toEqual([]);
});
