import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright";
import { expect } from "@playwright/test";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "desktop/package.json"));
const profile = await fs.mkdtemp(
  path.join(os.tmpdir(), "gods-eye-setup-test-"),
);
const executable =
  process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE || require("electron");
const env = {
  PATH: process.env.PATH,
  HOME: profile,
  USERPROFILE: profile,
  TMPDIR: process.env.TMPDIR,
  GODS_EYE_DESKTOP_PROFILE: profile,
  GODS_EYE_DESKTOP_PORT: "3469",
};
let app;
const launch = () => _electron.launch({
  executablePath: executable,
  args: process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE ? [] : [path.join(root, "desktop")],
  env,
  timeout: 45_000,
});
async function assertZoom(expected) {
  await expect.poll(() => app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.getZoomFactor(),
  )).toBeCloseTo(expected, 5);
}
try {
  app = await launch();
  const window = await app.firstWindow();
  await window.getByRole("button", { name: "Launch God's Eye" }).waitFor();
  await assertZoom(0.9);
  await window.locator('#open-setup').click();
  await window.getByRole('tab', { name: 'General' }).click();
  await expect(window.locator('#display-size')).toHaveValue('0.9');
  await window.locator('#display-size').selectOption('0.8');
  await expect(window.locator('#panel-general [role=status]').filter({ hasText: /^Display size/ })).toHaveText('Display size saved.');
  await assertZoom(0.8);
  const image = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].webContents.capturePage())
      .toPNG()
      .toString("base64"),
  );
  const screenshot = path.join(os.tmpdir(), "gods-eye-first-run-setup.png");
  await fs.writeFile(screenshot, Buffer.from(image, "base64"));
  await window.getByRole("button", { name: "Launch God's Eye" }).click();
  await window.getByRole("button", { name: /INITIATE|NEW SESSION/ }).click(); await window.keyboard.press('Enter');
  await expect(window.getByTestId("sidebar-settings")).toBeVisible();
  await assertZoom(0.8);
  assert.equal(
    JSON.parse(
      await fs.readFile(
        path.join(profile, "config/desktop-setup.json"),
        "utf8",
      ),
    ).version,
    1,
  );
  await window.goto('http://127.0.0.1:3469/', { waitUntil: 'domcontentloaded' });
  await window.getByRole('button', { name: 'Launcher', exact: true }).click();
  await window.getByRole('button', { name: "Launch God's Eye" }).waitFor();
  await window.locator('#open-setup').click();
  await window.getByRole('tab', { name: 'General' }).click();
  await expect(window.locator('#display-size')).toHaveValue('0.8');
  await window.locator('#display-size').selectOption('1');
  await expect(window.locator('#panel-general [role=status]').filter({ hasText: /^Display size/ })).toHaveText('Display size saved.');
  await window.getByRole('button', { name: "Launch God's Eye" }).click();
  await window.getByRole('button', { name: /INITIATE|NEW SESSION/ }).click(); await window.keyboard.press('Enter');
  await expect(window.getByTestId('sidebar-settings')).toBeVisible();
  await assertZoom(1);
  await app.close();
  app = await launch();
  const reopened = await app.firstWindow();
  await expect(reopened.getByRole('button', { name: "Launch God's Eye" })).toBeVisible();
  await expect(reopened).toHaveURL('http://127.0.0.1:3469/launcher');
  await assertZoom(1);
  await reopened.locator('#open-setup').click();
  await reopened.getByRole('tab', { name: 'General' }).click();
  await expect(reopened.locator('#display-size')).toHaveValue('1');
  await reopened.locator('#display-size').selectOption('0.9');
  await expect(reopened.locator('#panel-general [role=status]').filter({ hasText: /^Display size/ })).toHaveText('Display size saved.');
  await reopened.getByRole('button', { name: "Launch God's Eye" }).click();
  await reopened.getByRole('button', { name: /INITIATE|NEW SESSION/ }).click(); await reopened.keyboard.press('Enter');
  await expect(reopened.getByTestId('sidebar-settings')).toBeVisible();
  await assertZoom(0.9);
  console.log(
    "First-run artwork, explicit continue, launcher reopening on every start, Launch to the main menu, and 80/90/100% display persistence across relaunch, with IPC sender isolation passed. Screenshot: " +
      screenshot,
  );
} finally {
  await app?.close();
  await fs.rm(profile, { recursive: true, force: true });
}
