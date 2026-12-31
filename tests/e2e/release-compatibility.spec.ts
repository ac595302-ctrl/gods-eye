import { expect, test } from "@playwright/test";

test('Command Center feature-owned news widget expands into Global Feed, not External Apps',async({page})=>{
 await page.goto('/dashboard');await page.getByRole('button',{name:'Customize overview',exact:true}).click();
 await page.getByRole('button',{name:'Add widget',exact:true}).click();await page.getByRole('region',{name:'Widget catalog'}).getByRole('button',{name:/^Global Feed/}).click();
 await page.getByRole('button',{name:'Save layout',exact:true}).click();
 // The opening is timed twice: the first loads the feature's files from the test server, the second is the feature by itself.
 const open=page.locator('[data-widget-id=global-feed]').getByLabel('Open Global Feed',{exact:true}),feed=page.getByRole('dialog',{name:'Global Feed',exact:true}),surface=feed.locator('[data-global-feed-surface]');
 await page.evaluate(()=>{const state=window as unknown as {openings:number[]};state.openings=[];addEventListener('click',event=>{
  if(!(event.target as Element).closest('[data-widget-id=global-feed]'))return;const at=performance.now();
  const look=()=>document.querySelector('[role=dialog] [data-global-feed-surface]')?state.openings.push(Math.round(performance.now()-at)):requestAnimationFrame(look);requestAnimationFrame(look);},true);});
 const opening=async()=>{await open.click();await expect(surface).toBeVisible({timeout:20_000});return page.evaluate(()=>(window as unknown as {openings:number[]}).openings.at(-1)!);};
 const first=await opening();await feed.getByRole('button',{name:'Close Global Feed',exact:true}).click();await expect(feed).toHaveCount(0);const again=await opening();
 console.log(`Global Feed from the widget: first opening ${first} ms, second ${again} ms`);expect(again).toBeLessThan(1_000);await expect(feed.getByRole('heading',{name:'External Apps',exact:true})).toHaveCount(0);
});

test("retired saved provider requires an explicit replacement without losing app data", async ({
  page,
}) => {
  const calls: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/ai\/(chat|generate)/.test(request.url()))
      calls.push(request.url());
  });
  await page.addInitScript(() => {
    localStorage.setItem("gods-eye:canonical-news:auto-project:v1", "0");
    localStorage.setItem(
      "app-store",
      JSON.stringify({
        version: 14,
        state: {
          settings: {
            aiProvider: "retired-fixture",
            obsoleteModel: "fixture",
            geminiModel: "gemini-3.5-flash",
          },
          storage: {
            fixture: [
              {
                id: "retained",
                type: "text",
                timestamp: 1,
                content: "Keep this evidence",
              },
            ],
          },
          archivedStorage: {},
        },
      }),
    );
  });
  await page.goto("/dashboard");
  await page.getByTestId("sidebar-settings").click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("tab", { name: "API providers", exact: true }).click();
  await expect(settings.locator("#settings-ai-provider")).toHaveValue(
    "unconfigured",
  );
  await expect(settings.getByRole("status")).toContainText(
    "Your saved provider is no longer supported",
  );
  await expect(settings.locator("#settings-ai-provider option")).toHaveText([
    "Google Gemini",
    "Provider selection required",
    "Groq",
    "OpenRouter",
  ]);
  await settings.locator("#settings-ai-provider").selectOption("groq");
  await settings.getByRole("button", { name: "Done", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const saved = JSON.parse(localStorage.getItem("app-store")!);
        return {
          provider: saved.state.settings.aiProvider,
          obsolete: "obsoleteModel" in saved.state.settings,
          content: saved.state.storage.fixture[0].content,
        };
      }),
    )
    .toEqual({
      provider: "groq",
      obsolete: false,
      content: "Keep this evidence",
    });
  expect(calls).toEqual([]);
});

test("legacy connector shortcut has its current name and still opens External Apps", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "app-store",
      JSON.stringify({
        version: 14,
        state: {
          shortcuts: [
            {
              id: "fixture-connector",
              name: "Flash Wire",
              path: "/dashboard/flash-wire",
              icon: "Zap",
            },
          ],
        },
      }),
    );
  });
  await page.goto("/dashboard");
  await page.getByTestId("sidebar-shortcuts").click();
  // The panel's own link, not the sidebar's item of the same name.
  const shortcut = page.locator('.sidebar-flyout').getByRole("link", {
    name: "External Apps",
    exact: true,
  });
  await expect(shortcut).toHaveAttribute("href", "/dashboard/flash-wire");
  await shortcut.click();
  await expect(page).toHaveURL(/\/dashboard\/flash-wire$/);
  await expect(
    page.getByRole("heading", { name: "External Apps", exact: true }),
  ).toBeVisible();
});
