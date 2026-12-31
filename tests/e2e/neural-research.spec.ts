import { expect, test } from "@playwright/test";
import {chooseEffort,expectEffort} from './helpers/effort';
test("Neural analysis uses shared reasoning choices, files, saved chats and canonical citations", async ({
  page,
}, info) => {
  const project = {
    id: "053d9a60-b20b-4ef5-92da-12aaf9ac09bb",
    name: "Memory",
    workspace: "Neural Map",
  };
  const chat = {
    id: "46b272bc-0341-4933-88c9-c4c89b717e6c",
    projectId: project.id,
    title: "Memory investigation",
    summary: "",
    turns: [],
    updatedAt: "2026-09-30T12:00:00Z",
  };
  const requests: any[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/connectors/research/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = {};
    if (path.endsWith("/engines"))
      body = {
        engines: [
          {
            id: "codex",
            installed: true,
            authenticated: true,
            models: [
              {
                id: "fixture",
                name: "Fixture",
                efforts: ["low", "medium", "high"],
                defaultEffort: "medium",
              },
            ],
          },
        ],
        scope: {
          gmail: { granted: false, labelIds: [] },
          x: { granted: false },
        },
      };
    else if (path.includes("/preferences/"))
      body = { text: "", enabled: false };
    else if (path.endsWith("/extensions"))
      body = { engine: "codex", items: [] };
    else if (path.endsWith("/plugins")) body = { servers: [], tools: [] };
    else if (path.endsWith("/attachments"))
      body = {
        id: "69e0b6bf-e69f-40cb-a6ce-437c8b8eb8ba",
        name: "evidence.md",
        size: 8,
        mime: "text/plain",
        kind: "text",
      };
    else if (path.endsWith("/feed/run")) {
      requests.push(route.request().postDataJSON());
      return route.fulfill({
        contentType: "application/x-ndjson",
        body:
          [
            {
              type: "citation",
              citation: {
                id: "C1",
                provider: "memory",
                remoteId: "a",
                title: "Alpha",
                author: "Unified Memory · revision 1",
              },
            },
            {
              type: "completed",
              runId: "fixture",
              state: "completed",
              answer: "A recorded claim, not causal proof [C1].",
            },
          ]
            .map((item) => JSON.stringify(item))
            .join("\n") + "\n",
      });
    } else if (path.endsWith("/neural/read"))
      body = {
        object: {
          id: "a",
          description: "Recorded evidence for Alpha",
          reviewStatus: "unreviewed",
          epistemicClass: "asserted_claim",
        },
        peers: [{ id: "a" }, { id: "b" }],
        graphRevision: 1,
      };
    else if (path.endsWith("/conversations"))
      body =
        route.request().method() === "GET"
          ? { projects: [project], conversations: [chat] }
          : chat;
    else if (path.includes("/conversations/")) body = chat;
    await route.fulfill({ json: body });
  });
  await page.goto("/tests/e2e/fixtures/feed-research.html?neural");
  const panel = page.locator("#neural-map-research");
  await expect(
    panel.getByRole("heading", { name: "Neural Research", exact: true }),
  ).toBeVisible();
  await panel
    .getByRole("button", { name: "Model and reasoning picker" })
    .click();
  await expect(
    page.locator(".research-catalog-popover").getByRole("group", { name: "Reasoning level" }),
  ).toBeVisible();
  await chooseEffort(page.locator(".research-catalog-popover"),'high');
  await page.locator(".research-catalog-popover").getByRole("button", { name: "Close picker" }).click();
  const files = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File(["Evidence"], "evidence.md", { type: "text/plain" }),
    );
    return transfer;
  });
  await panel
    .locator(".research-composer-box")
    .dispatchEvent("drop", { dataTransfer: files });
  await expect(panel.getByLabel("Attached files", { exact: true })).toContainText("evidence.md");
  await panel
    .getByRole("textbox", { name: "Research question" })
    .fill("What connects Alpha?");
  await panel.getByRole("button", { name: "Run research" }).click();
  await expect(panel.locator(".research-assistant-message")).toContainText(
    "recorded claim",
  );
  expect(requests[0].surface).toBe("neural");
  expect(requests[0].neuralScope).toEqual({
    sourceIds: ["source-a"],
    selectedIds: ["a"],
  });
  expect(requests[0].effort).toBe("high");
  expect(requests[0].attachmentIds).toHaveLength(1);
  // Sources is one closed section under the answer (6 Dec 2026); open it to reach the source cards.
  await panel.locator(".research-sources-section > button").click();
  await panel.getByRole("button", { name: /Alpha.*Memory/ }).click();
  await expect(
    page.getByRole("dialog", { name: "Memory citation" }),
  ).toContainText("Recorded evidence for Alpha");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await panel.getByRole("button", { name: "Saved chats and projects" }).click();
  await expect(panel.getByRole("navigation", { name: "Chat results" })).toContainText("Memory investigation");
  await panel.getByText("Manage current chat", { exact: true }).click();
  await expect(
    panel.getByRole("button", { name: "Rename", exact: true }),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Saved chats and projects", exact: true }).click();
  await page.screenshot({
    path: info.outputPath("neural-shared-research.png"),
  });
  expect(errors).toEqual([]);
});
