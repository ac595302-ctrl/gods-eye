import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { spawnSync } from "node:child_process";
const desktop = path.dirname(fileURLToPath(import.meta.url)),
  assets = path.join(desktop, "assets");
await fs.mkdir(assets, { recursive: true });
const browser = await chromium.launch(
  process.env.GODS_EYE_ASSET_BROWSER_CHANNEL === "chromium"
    ? {}
    : { channel: "chrome" },
);
try {
  const page = await browser.newPage({
    viewport: { width: 640, height: 360 },
    deviceScaleFactor: 2,
  });
  await page.goto(new URL("./installer-background.html", import.meta.url).href);
  await page.screenshot({ path: path.join(assets, "installer@2x.png") });
  // Render the code-native centered launch artwork at native icon resolution.
  const iconPage = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
  await iconPage.goto(new URL('./icon.html', import.meta.url).href);
  await iconPage.locator('img').evaluate(image => image.decode());
  await iconPage.screenshot({ path: path.join(assets, 'icon.png'), omitBackground: true });
} finally {
  await browser.close();
}
if (process.platform === "darwin") {
  const temporary = await fs.mkdtemp(path.join(assets, "icon-"));
  const iconset = temporary + ".iconset";
  await fs.rename(temporary, iconset);
  try {
    for (const size of [16, 32, 128, 256, 512])
      for (const scale of [1, 2]) {
        const pixels = size * scale;
        const target = path.join(
          iconset,
          `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`,
        );
        const result = spawnSync(
          "sips",
          [
            "-z",
            String(pixels),
            String(pixels),
            path.join(assets, 'icon.png'),
            "--out",
            target,
          ],
          { stdio: "pipe" },
        );
        if (result.status !== 0) throw Error("Icon conversion failed.");
      }
    const result = spawnSync(
      "iconutil",
      ["-c", "icns", iconset, "-o", path.join(assets, "icon.icns")],
      { stdio: "pipe" },
    );
    if (result.status !== 0) throw Error("Icon packaging failed.");
  } finally {
    await fs.rm(iconset, { recursive: true, force: true });
  }
}
console.log("Installer assets prepared without altering the supplied artwork.");
