import { test, expect, type Page } from "@playwright/test";
const quotes = Object.fromEntries(
  ["SPY", "QQQ", "NVDA", "AAPL", "TSLA", "MSFT", "DIA", "^VIX"].map(
    (symbol) => [
      symbol,
      {
        symbol,
        c: 123.45,
        d: 1.2,
        dp: 0.98,
        h: 126,
        l: 120,
        o: 121,
        pc: 122.25,
        v: 123456,
        sourceQuality: "delayed",
        provider: "Synthetic fixture",
        receivedAt: Date.now(),
        marketTimestamp: Date.now(),
        marketState: "CLOSED",
      },
    ],
  ),
);
const calendar = Array.from({ length: 8 }, (_, i) => ({
  symbol: "FIX" + i,
  name: "Synthetic provider company " + i,
  date: "Oct 22, 2026",
  epsEst: i ? "$1.89" : "$0.00",
  noOfEsts: "10",
  time: "pre market",
  source: "Nasdaq fixture",
  retrievedAt: "2026-10-22T12:00:00Z",
}));
async function fixture(page: Page, mode = "") {
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    let json: any = { items: [], sources: [] };
    if (url.pathname === "/api/connectors/gmail/neural") json = {records:[],next:null};
    else if (url.pathname.endsWith("/quotes")) json = quotes;
    else if (url.pathname.endsWith("/movers") || url.pathname.endsWith("/news"))
      json = [];
    else if (url.pathname.includes("/calendar/")) json = calendar;
    else if (url.pathname === "/api/alt/macro")
      json = {
        provider: "FRED fixture",
        rows: ["DGS10", "DGS2", "DFF", "CPIAUCSL", "UNRATE", "PAYEMS"].map(
          (id, i) => ({
            id,
            label: [
              "10-year Treasury",
              "2-year Treasury",
              "Effective federal funds",
              "Consumer prices",
              "Unemployment",
              "Nonfarm payrolls",
            ][i],
            unit:
              i === 3
                ? "index, 1982–84 = 100"
                : i === 5
                  ? "thousand jobs"
                  : "%",
            frequency: i > 2 ? "Monthly" : "Daily",
            why: "Synthetic source-backed context for layout qualification.",
            source: "Fixture source",
            sourceUrl: "https://fred.stlouisfed.org/series/" + id,
            status: "available",
            latest: { date: "2026-10-21", value: 4.12 },
            previous: { date: "2026-10-20", value: 4.15 },
            observations: [
              { date: "2026-10-20", value: 4.15 },
              { date: "2026-10-21", value: 4.12 },
            ],
          }),
        ),
      };
    else if (url.pathname === "/api/alt/quiver")
      json = {
        status: "config-missing",
        provider: "Quiver Quantitative",
        dataset: "congresstrading",
        rows: [],
        note: "Configure Quiver Quantitative in Settings → API keys. An account with dataset access is required.",
      };
    else if (url.pathname.includes("/wikipedia"))
      json = [{ views: 12 }, { views: 13 }];
    else if (url.pathname.includes("/opensecrets")) json = { articles: [] };
    else if (url.pathname.includes("/reddit")) json = [];
    else if (url.pathname.endsWith("/analyses"))
      json = Object.fromEntries(
        ["NVDA", "AAPL", "TSLA", "MSFT"].map((symbol) => [
          symbol,
          {
            symbol,
            generatedAt: 1792670400000,
            sourceSummary: "Yahoo fixture",
            sourceQuality: "delayed",
            analystRatings: {
              totalAnalysts: 10,
              consensusKey: "buy",
              buckets: [],
            },
            institutionalHoldings: {
              institutionsPercentHeld: 0.65,
              sourceQuality: "delayed",
              rows: [],
              topHolders: [],
            },
            fundamentals: [],
            analystActions: [],
            priceTargets: {},
            diagnostics: {
              modulesLoaded: [],
              caveat: "Fixture",
              modelVersion: "fixture",
            },
          },
        ]),
      );
    else if (url.pathname.endsWith("/chart"))
      json = {
        s: "ok",
        t: [1792454400, 1792540800],
        o: [100, 102],
        h: [105, 106],
        l: [99, 101],
        c: [102, 104],
        v: [1000, 1200],
      };
    else if (url.pathname === "/api/world-memory/library/origins") json={origins:["analytics","global-feed"]};
    else if (url.pathname === "/api/world-view/sources")
      json = {
        records: [
          {
            sourceId: "fixture-source",
            label: "Synthetic reviewed import",
            sourceApp: "analytics",
            sourceKind: "document",
            updatedAt: "2026-10-22T12:00:00Z",
            topics: ["finance"],
          },
        ],
        total: 1,
        hasMore: false,
      };
    return route.fulfill({ json });
  });
  await page.goto(
    "/tests/e2e/fixtures/surface-remediation.html" +
      (mode ? "?mode=" + mode : ""),
  );
}
test("Calendar, Macro, Analysts and Tools use source records and fit narrow hosts", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1500, height: 1100 });
  await fixture(page);
  const detail = page.locator(".stock-detail-surface"),
    nav = page.getByRole("navigation", { name: "Market detail" });
  await nav.getByRole("button", { name: "Calendar", exact: true }).click();
  await expect(detail.locator(".stock-calendar-row")).toHaveCount(6);
  await expect(detail).toContainText("$0.00");
  await detail.screenshot({ path: info.outputPath("calendar-wide.png") });
  await page.getByRole("button", { name: "Next calendar page" }).click();
  await expect(detail.locator(".stock-calendar-row")).toHaveCount(2);
  await page.getByRole("button", { name: "Previous calendar page" }).click();
  await nav.getByRole("button", { name: "Macro", exact: true }).click();
  await expect(detail.locator(".stock-macro-grid article")).toHaveCount(6);
  await expect(detail).toContainText("index, 1982–84 = 100");
  await detail.screenshot({ path: info.outputPath("macro-wide.png") });
  await nav.getByRole("button", { name: "Analysts", exact: true }).click();
  await expect(detail.locator("tbody tr").first()).toBeVisible();
  await expect(detail.locator("tbody")).not.toContainText("Pending");
  await expect(detail.locator("tbody")).not.toContainText("SPY");
  await detail.screenshot({ path: info.outputPath("analysts-wide.png") });
  await nav.getByRole("button", { name: "Tools", exact: true }).click();
  await detail.getByRole("button", { name: "Prepare question" }).click();
  await expect(page.getByLabel("Fixture action")).toContainText("question:");
  await detail.getByRole("button", { name: "Open Strategies" }).click();
  await expect(page.getByLabel("Fixture action")).toContainText("strategies:");
  const download = page.waitForEvent("download");
  await detail.getByRole("button", { name: "Export JSON" }).click();
  expect((await download).suggestedFilename()).toBe(
    "stock-desk-observations.json",
  );
  await detail.screenshot({ path: info.outputPath("tools-wide.png") });
  for (const name of ["Calendar", "Macro", "Analysts", "Tools", "Alt data"]) {
    await page.setViewportSize({ width: 620, height: 1000 });
    await nav.getByRole("button", { name, exact: true }).click();
    await expect
      .poll(() =>
        detail.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      )
      .toBe(true);
    await detail.screenshot({
      path: info.outputPath(
        name.replace(" ", "-").toLowerCase() + "-narrow.png",
      ),
    });
  }
});
test("shared reasoning slider keeps labels readable, keyboard values real and model view compact", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 400, height: 520 });
  await fixture(page, "picker");
  const slider = page.getByRole("slider", { name: "Reasoning effort" });
  await expect(slider).toHaveAttribute("aria-valuetext", "medium");
  await slider.focus();
  await slider.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", "high");
  await expect(slider).toHaveCSS("outline-style", "none");
  await expect(
    page.getByRole("status").filter({ hasText: /^high$/ }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("reasoning-slider.png") });
  await page.getByRole("button", { name: "Choose model" }).click();
  await expect(page.getByLabel("Find research model")).toBeVisible();
  await page.screenshot({ path: info.outputPath("reasoning-model-list.png") });
});
test("Quiver selection retires previous ticker data and in-flight reads", async ({page}) => {
  await fixture(page,"quiver-selection");
  let reads=0,releaseOld: (()=>void)|undefined;
  await page.route("**/api/alt/quiver?**", async route=>{
    // The panel's key check is answered by the server without a provider call; it is not a read.
    if(new URL(route.request().url()).searchParams.get("probe")==="1")return route.fulfill({json:{status:'available',rows:[]}}).catch(()=>{});
    reads++;
    const symbol=new URL(route.request().url()).searchParams.get("symbol");
    if(symbol==='NVDA' && reads===2) await new Promise<void>(resolve=>{releaseOld=resolve;});
    try {await route.fulfill({json:{status:'available',rows:[{Ticker:symbol,Representative:symbol==='NVDA'?'Prior ticker disclosure':'Current ticker disclosure',TransactionDate:'2026-10-01',ReportDate:'2026-10-15',Range:'$1,001 - $15,000'}]}});} catch { /* The retired request is expected to be aborted. */ }
  });
  const panel=page.getByRole('region',{name:'Quiver alternative data'});
  await panel.getByRole('button',{name:'Load disclosures'}).click();
  await expect(panel).toContainText('Prior ticker disclosure');
  await page.getByRole('button',{name:'Select AAPL'}).click();
  await expect(panel).not.toContainText('Prior ticker disclosure');
  await expect(panel.locator('tbody tr')).toHaveCount(0);
  expect(reads).toBe(1);
  await page.getByRole('button',{name:'Select NVDA'}).click();
  await panel.getByRole('button',{name:'Load disclosures'}).click();
  await expect.poll(()=>!!releaseOld).toBe(true);
  await page.getByRole('button',{name:'Select AAPL'}).click();
  await expect(panel.getByRole('button',{name:'Load disclosures'})).toBeEnabled();
  releaseOld!();
  await panel.getByRole('button',{name:'Load disclosures'}).click();
  await expect(panel).toContainText('Current ticker disclosure');
  await expect(panel).not.toContainText('Prior ticker disclosure');
  expect(reads).toBe(3);
});
test("Social disclosures explain missing configuration without a provider run on opening", async ({
  page,
}, info) => {
  let reads = 0, probes = 0;
  await fixture(page, "social");
  await page.route("**/api/alt/quiver?**", (route) => {
    // The panel's key check (probe=1) is answered by the server without a provider call (24 Nov 2026); it is not a read.
    if (new URL(route.request().url()).searchParams.get("probe") === "1") {
      probes++;
      return route.fulfill({ json: { status: "config-missing", rows: [], note: "" } });
    }
    reads++;
    return route.fulfill({ json: { status: "config-missing", rows: [], note: "Configure Quiver Quantitative in Settings → API keys." } });
  });
  // Disclosures open from the More sources menu beside External Apps (26 Nov 2026).
  await page.getByRole("button", { name: "More sources" }).click();
  await page.getByRole("menuitem", { name: /Public disclosures/ }).click();
  const panel = page.getByRole("region", { name: "Quiver alternative data" });
  await expect(panel).toBeVisible();
  // A missing key is said at once, and nothing offers a read that cannot succeed.
  await expect(panel.getByText(/Not set up: needs a Quiver Quantitative API key/)).toBeVisible();
  await expect(panel.getByRole("button", { name: /Load disclosures/i })).toHaveCount(0);
  expect(probes).toBe(1);
  expect(reads).toBe(0);
  await page.screenshot({ path: info.outputPath("social-quiver.png") });
});

 test("source filters retain app, domain, import and connector predicates without implying a private grant", async ({page}, info) => {
   await page.setViewportSize({width:620,height:860});
   await fixture(page, "filter");
   await page.getByText(/^Preview matching sources/).click();
   await expect(page.getByRole("button",{name:/Synthetic reviewed import/})).toBeVisible();
   await page.getByRole("button",{name:"Select none",exact:true}).click();await page.getByLabel("Include Analytics",{exact:true}).check();await page.getByText("Subsection, connector & import scope",{exact:true}).click();
   await page.getByLabel("Topic / category",{exact:true}).fill("finance");
   await page.getByLabel("Source or import name",{exact:true}).fill("reviewed");
   await expect(page.getByRole("button",{name:/Synthetic reviewed import/})).toBeVisible();
   await page.getByRole("button",{name:/Synthetic reviewed import/}).click();
   await page.getByRole("button",{name:"Apply filters"}).click();
   await expect(page.getByLabel("Fixture action")).toContainText('"sourceId":"fixture-source"');
   await expect(page.getByLabel("Fixture action")).toContainText('"apps":["analytics"]');
   await expect(page.getByLabel("Fixture action")).toContainText('"topic":"finance"');
   await page.screenshot({path:info.outputPath("source-filter.png")});
 });
 test("a failed macro refresh preserves dated observations and labels the failed check", async ({page}) => {
   await fixture(page);
   await page.getByRole("navigation",{name:"Market detail"}).getByRole("button",{name:"Macro",exact:true}).click();
   await expect(page.getByLabel("Macro observations")).toContainText("2026-10-21");
   await page.route("**/api/alt/macro?refresh=1",route=>route.fulfill({json:{rows:[{id:"DGS10",status:"unavailable"}]}}));
   await page.getByRole("button",{name:"Check sources"}).click();
   await expect(page.getByLabel("Macro observations").getByRole("status")).toHaveText("Refresh unavailable · showing the previous observation.");
   await expect(page.getByLabel("Macro observations")).toContainText("2026-10-21");
 });

 test("private Gmail references stay local, use explicit grants, and return to the source", async ({page},info) => {
   await fixture(page,"private");let grants=0,opens=0;
   await page.route("**/api/connectors/gmail/neural**",route=>{
     const path=new URL(route.request().url()).pathname;
     if(route.request().method()==='POST'){grants++;return route.fulfill({json:{granted:true}});}
     if(path.endsWith('/open')){opens++;return route.fulfill({json:{messageId:'fixture-private-message'}});}
     if(route.request().method()==='DELETE'){grants=0;return route.fulfill({json:{revoked:true}});}
     return route.fulfill({json:{records:grants?[{sourceId:'fixture-private-source',label:'Synthetic private grant label',topics:['finance'],grantedAt:'2026-10-22T00:00:00Z'}]:[],next:null}});
   });
   const privateView=page.getByRole('region',{name:'Private Gmail evidence'});
   await privateView.getByRole('button',{name:'Refresh',exact:true}).click();
   await expect(privateView).toContainText('No authorized references');expect(grants).toBe(0);
   await page.getByRole('button',{name:'Confirm local Neural Map access',exact:true}).click();
   await expect(privateView.locator('article')).toContainText('Synthetic private grant label');
   expect(await privateView.getAttribute('data-html2canvas-ignore')).toBe('true');
   expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toContain('Synthetic private grant label');
   await privateView.getByRole('button',{name:'Open in Gmail',exact:true}).click();expect(opens).toBe(1);
   await expect.poll(()=>page.evaluate(()=>(window as any).surfaceFixtureStore.getState().windows.some((window:any)=>window.type==='flash-wire'))).toBe(true);
   await privateView.screenshot({path:info.outputPath('private-gmail-granted-synthetic.png')});
   await privateView.getByRole('button',{name:'Revoke',exact:true}).click();
   await expect(privateView.locator('article')).toHaveCount(0);
 });
 test("Reader preserves a real feed image independently from blocked article extraction and bounds recovery",async({page})=>{
   let original=0,recovery=0;
   await page.route('https://cdn.example.com/feed-image.jpg',route=>{original++;return route.fulfill({status:403});});
   await page.route('**/api/news/reader-media?**',route=>{recovery++;return route.fulfill({status:403});});
   await page.goto('/tests/e2e/fixtures/surface-remediation.html?mode=image');
   await expect.poll(()=>original).toBe(1);
   await expect(page.locator('.reader-feed-image')).toHaveCount(0);
   expect(original).toBe(1);expect(recovery).toBe(1);
 });
