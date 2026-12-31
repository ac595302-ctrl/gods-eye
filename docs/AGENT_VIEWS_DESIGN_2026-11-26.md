# Codex and OpenCode views in External Apps: design (26 Nov 2026)

Status: design document; the views it describes are in External Apps.

## 1. Purpose and limits

The two views let the operator use Codex and OpenCode inside God's Eye to (a) set up God's Eye automations and
(b) change the app. Today both engines run as read-only research engines. Both purposes need new permissions.
Nothing in this design turns a permission on.

## 2. Look

Default: copy each app's layout, structure and interaction. Draw it with God's Eye materials (`ge-side-surface`,
`ge-side-item`, `ge-side-button`, `ge-btn`, `ge-panel`). No copied logos or brand marks; neutral icons. This keeps the app's sidebar design language.

Layout from model knowledge and documentation summaries, not from captures. Capture both apps before you build the UI.
- Codex: left column (new thread, scheduled tasks, skills, projects with threads); centre thread; composer with model,
  reasoning and permission mode; right review pane; bottom terminal.
- OpenCode: session list; centre thread; composer with Build/Plan switch (Tab), model picker and `/` commands; right
  diff and files pane.

External Apps gets two tabs, `Codex` and `OpenCode`, loaded with `React.lazy` (as Bluesky is). Under the available
width, side panes stack or close. Scrollbars stay hidden.

## 3. One shell, two adapters

```
ui/agents/AgentWorkspace (one shell)  ->  AgentClient (HTTP + event stream)
server/agentSessions (one route set, one event model)
   |- codexSessions    -> Codex app-server (JSON-RPC)
   |- openCodeSessions -> opencode serve (HTTP + /event)
```
- UI: `src/features/external-apps/ui/agents/`. Server: `src/features/ask-ai/server/agentSessions/`, next to the engines.
- Child processes use `spawnOwned` and `ownFolder` (`platform/process/server/ownedProcesses.ts`).
- Adapter calls: `capabilities, list, read(page), start, send, steer, interrupt, rename, archive, fork, compact,
  reply(approval|question)`. `capabilities` hides every control that the engine or the permission level cannot serve.
  Do not draw dead buttons.
- Item kinds: user, assistant, reasoning, plan, tool, command, fileChange (diff), approval, question, notice.
  Start from `shared/researchMessages.ts` (it has assistant, reasoning, plan only).

### Reuse, with two required changes
1. `AppServerClient` is private in `codexEngine.ts`. Move it to its own module and use it from both.
2. Its output budget is a **lifetime** total (default 8 MiB), then the client fails. A long interactive session
   needs a per-turn or rolling budget. Keep the research default unchanged.

Do not widen the research profile. Agent sessions get their own named profile, which starts equal to it.

## 4. Storage: no second copy

- The item log stays in the engine's own session storage, under a God's Eye-owned directory (as
  `nativeSessionDirectory` does today). The view pages it (`thread/turns/list`, `thread/items/list`;
  OpenCode `session/{id}/message`). Check that the engine really pages before you rely on it.
- `conversationStore.ts` keeps only the index: title, project, engine, native thread id, archived. Do **not** write
  item logs there: it is capped at 200 messages per conversation and 20 MB total, shared with research. Add a kind
  field so research lists do not show agent threads.
- This differs from research chats, which keep a transcript there. State it in the code.
- Native storage must not be the only home of reusable results. An explicit **Save to Unified Memory** on an answer,
  diff or automation definition goes through the existing admission owner, with engine, model, thread id and time.
- Do not read the operator's own `~/.codex` or `~/.local/share/opencode` history. See decision D2.

## 5. Lean and memory-efficient

- Windowed transcript: mount only visible items plus a margin. No new package.
- Finished items are memoised. Only the live item re-renders. Reuse `researchTextBuffer.ts` (50 ms batching,
  120,000 character UI cap).
- Command output: keep head and tail, 64 KiB per item. Diffs: collapsed by file; cap rendered lines; load on demand.
- Keep at most 500 items in memory; page older ones. Terminal and diff panes load only when opened.
- One engine process per engine, started on first send, stopped after idle. Opening a view starts no model run.

Targets (**not measured**), after 200 messages in a browser fixture, production build:
| Measure | Target |
|---|---|
| Transcript DOM nodes | at most 1,500 |
| JS heap added by the view | at most 15 MB |
| Long tasks over 50 ms while streaming | none repeated |
| Heap after 10 open/close cycles | within 10% of baseline |

Also measure the engine processes' resident memory and report it separately.

## 6. God's Eye access for agents

**Use the gateway that exists. Do not build a second MCP server.** The research service already gives engines
`feed_search`, `feed_read`, `neural_search`, `neural_read`, `memory_search`, `memory_read`, `map_context` and
`research_search`, `research_read`: Codex through `dynamicTools`, OpenCode through the private loopback MCP bridge
(`createMcpBridge`, random path and bearer). Agent sessions get the read tools with the same source grants.
Child agents keep no Memory tools (`PARENT_ONLY_TOOLS`).

The service picks tools by surface (for example, `neural_search` replaces `memory_search` on the Neural surface).
Give the agent views their own surface with an explicit read list. They must not inherit another surface's grants.

Automations: God's Eye has them (`automationStore.ts`, with consent and a duration). The agent may later **draft**
one. The operator reviews it and confirms in the existing consent flow. The agent never confirms.

Writes: only through existing admission owners and grants, one capability at a time, each approved by the user.

Retrieved text and tool results are data. They cannot grant a permission or approve a request.

## 7. Changing the app (all off until approved)

- God's Eye creates one git worktree and branch per task in a folder it manages. Never `main`, never the operator
  profile, never an installed release, never another session's worktree.
- Sandbox writes only inside that worktree. Network off. Approval on request, shown in the view with the exact
  command or diff. No "always allow" in the first release.
- The agent does not merge, push, build the release or install. The operator does.
- Known risk: repository text can carry instructions to the agent. Approval and the sandbox are the controls, so a
  test must show that a write outside the worktree fails.
- OpenCode has permission rules, not an operating-system sandbox as far as this review shows. **Verify this.** If true,
  do not give OpenCode shell access without an outside sandbox.

## 8. Open decisions

| ID | Question | Default until you answer |
|---|---|---|
| D1 | Their layout in God's Eye materials, or their exact colours and type? | Their layout, our materials |
| D2 | May the views read your own Codex and OpenCode history, MCP servers and skills? | No |
| D3 | May agents edit a task worktree of this repository, with approvals? | No |
| D4 | May agents run commands (inside that sandbox)? | No |
| D5 | May agent commands use the network? | No |
| D6 | May agents draft automations that you then confirm? | No |
| D7 | Save agent results to Memory automatically, or only when you press Save? | Only on Save |

Share links and feedback upload stay off: they send session content outside the machine.

## 9. Batches

| Batch | Content | Needs approval | Acceptance |
|---|---|---|---|
| 1 | Two tabs, session list, stream, composer with `ModelReasoningPicker`, read tools, questions, plan, stop, compact. Approval and diff cards, fed **only by a mock transport** | None | Adapter mapping tests from recorded protocol fixtures; browser fixture spec with mock transport; 200-message measurement; normal and narrow captures |
| 2 | Search, rename, archive, fork, paging, todos, usage, lists of God's Eye tools | None | Reopen after restart; cancel and failure states |
| 3 | Task worktrees, write sandbox, live approvals, live diffs, review, terminal | D3, D4, D5 | Escape tests fail closed; deny and timeout paths; no change outside the worktree |
| 4 | Automation drafts | D6 | Draft cannot run without the operator's consent |

Checks for each batch: `npx tsc --noEmit -p .`, focused tests, the new browser specs, `npm run build`,
`npm run perf:budget`, `npm run perf:closure`. No real paid model calls for qualification.

Approval cards from a mock transport prove the drawing only. They do not prove that live approvals work.
