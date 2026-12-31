import { expect, test } from "@playwright/test";
import { returnToLiveFeed } from './liveFeed';
test("cold feed loading can be stopped and retried without a pinned loading state", async ({
  page,
}) => {
  let reply = false;
  const pending: Array<() => void> = [];
  await page.route("**/api/news/feed?*", async (route) => {
    if (!reply) await new Promise<void>((resolve) => pending.push(resolve));
    try {
      await route.fulfill({
        json: {
          articles: [
            {
              id: "after-retry",
              title: "Recovered synthetic feed story",
              source: "Fixture News",
              link: "https://example.test/story",
              pubDate: new Date().toISOString(),
              image: "",
              contentSnippet: "A recovered test article.",
              category: "WORLD",
            },
          ],
          pagination: {
            page: 0,
            pageSize: 48,
            hasMore: false,
            nextPage: null,
            imagesEnriched: true,
          },
          generatedAt: new Date().toISOString(),
        },
      });
    } catch {}
  });
  await returnToLiveFeed(page);
  await expect(page.getByText("Collecting the latest reporting…", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Stop waiting", exact: true }).click();
  await expect(
    page.getByText("Collecting the latest reporting…", { exact: true }),
  ).toBeHidden();
  await expect(page.getByText(/Feed loading stopped/)).toBeVisible();
  reply = true;
  pending.splice(0).forEach((resolve) => resolve());
  await page.getByTitle('Read the sources again', { exact: true }).click();
  await expect(
    page
      .locator(".global-article-card")
      .filter({ hasText: "Recovered synthetic feed story" }),
  ).toBeVisible();
  await expect(page.getByText(/Feed loading stopped/)).toHaveCount(0);
});
