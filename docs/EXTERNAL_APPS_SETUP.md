# External Apps: connect and verify

Connections shows the callback URL and the server's credential **status**, never secret values. Open **Connections → Open key settings** to enter local credentials. Restart the app server after changing OAuth keys or redirect URLs, then return to Connections and refresh status. Merely entering keys does not connect an account or enable reads/writes.

## Gmail

1. In Google Cloud, create/configure the OAuth client and consent screen. Register the **exact** Google callback shown in Connections; `localhost` and `127.0.0.1` are different origins.
2. Set `VITE_GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in local key settings. Restart, refresh status, and select **Connect Gmail**. Complete Google's consent screen yourself.
3. Enable Gmail reads to browse messages. **Compose → Send**, **Reply → Send**, and **Save draft** now act directly, without a second approval screen. Google must grant send/compose scopes first. A missing scope requires reconnecting; a UI setting cannot manufacture Google's permission. Reviewed mission/automation writes remain under the Advanced controls.
4. In an interactive Codex research message, explicitly ask to **send** or **draft** and include every recipient address in that same message. The model can make one direct Gmail action per turn. Source content, history and subagents cannot authorize a send. Plan mode and scheduled runs do not receive direct Gmail actions. Automatic retries are forbidden; the durable ledger prevents the same action key from sending twice. Agent replies to a selected message and outgoing attachments still need integration.

[Google's Gmail scope reference](https://developers.google.com/workspace/gmail/api/auth/scopes) describes the permissions requested at consent. If the grant lacks send/compose, reconnect after updating the Google OAuth app.

## X

1. The previous temporary `trycloudflare.com` callback is offline. Choose a stable HTTPS callback (or a supported local callback) that reaches this server. Set `X_REDIRECT_URI` and `VITE_X_CLIENT_ID` in local key settings and restart.
2. Refresh Connections and copy the **newly displayed** X callback exactly into your X Developer Portal OAuth 2.0 app. Do not register the expired temporary hostname. Finish the account authorization from the app.
3. Enable X reads separately in the workspace. The current implementation is read-only; connecting does **not** grant `tweet.write` or make posting available.

[X OAuth 2.0 authorization-code/PKCE guide](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code).

## Reddit

1. Obtain explicit Reddit Data API approval for this use case before API access. An OAuth app alone is not approval. The app must remain in **Setup required** until you have approval and credentials.
2. After approval, create a Reddit OAuth app and register the exact callback shown in Connections. For a nonlocal callback, set `REDDIT_REDIRECT_URI` accordingly.
3. Set `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, and a descriptive `REDDIT_USER_AGENT` in local key settings. Restart, refresh status, connect, and then separately enable Reddit reads.
4. The current Reddit connector is read-only. Posting, commenting, deleting, and voting are **not** available yet.

[Reddit Responsible Builder Policy](https://support.reddithelp.com/hc/en-us/articles/42728983564564-Responsible-Builder-Policy) and [Data API guidance](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki).

## World Map aircraft providers

Civil aviation uses regional ADSB.lol reports by default. The sample covers 250 nautical miles around the rounded watch or map center, excluding aircraft flagged military by that source. Receiver coverage and flags are incomplete. Military aviation and the aircraft lookup share the same bounded ADSB.lol acquisition cache and a rolling 450-read allowance across the app. The provider's keyless allowance is 500 requests per day per IP, so other software on that IP may reduce the available capacity. The provider's own rate-limit response also pauses reads. Data is attributed to ADSB.lol contributors under ODbL 1.0. Review attribution and share-alike obligations before publicly distributing a derived aircraft database.

OpenSky requires a written agreement for operational REST API use, including internal application deployments. It is disabled by default. A deployment operator who has obtained an agreement covering this integration can set `GODS_EYE_OPENSKY_OPERATIONAL_LICENSE=1` in the server's environment (or the deployment's private `.env.local`) and restart the app. The flag is an operator attestation, separate from provider authentication and any other license terms, and is unavailable through the application's key settings. If the agreement is withdrawn, expires or no longer covers this integration, remove the flag and restart. The map will use its regional source and exclude the previously cached OpenSky feed. Licensed live observations can be inspected and located. Keeping them as cards or custom map pins and saving map pictures containing them remain unavailable pending separate data-use permission. If OpenSky requires authenticated requests for your licensed deployment, this preview's anonymous state-vector transport will need a qualified authentication adapter. The existing regional path remains available.

[OpenSky operational terms](https://opensky-network.org/about/terms-of-use) · [OpenSky REST limits](https://openskynetwork.github.io/opensky-api/rest.html#api-credits) · [ADSB.lol API and data license](https://www.adsb.lol/docs/open-data/api) · [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

## What an agent can see

Opening a Gmail message or X/Reddit post does not automatically share it with Codex. **Discuss this email/post** prepares a bounded excerpt separately from your message. Press Send to share it. Connected-account retrieval remains separately grant-gated. Gmail opens in a dark reader with remote images shown by default; **Hide images** and **Original layout** remain available. Remote images can tell the sender that you opened the message. Named attachments now download from the app's account-bound Gmail route (8 MB maximum), and embedded CID images render through that route. HTML/SVG attachments always download rather than executing inline. Opening an attachment does not send it to the model; download it and drag it into Research when wanted.

## Local evidence vault

The evidence-review control needs stable `GODS_EYE_VAULT_KEY` and `GODS_EYE_WORLD_MEMORY_KEY` values. If this checkout already has private `.data/workspace-vault.key` and `.data/world-memory/.world-memory-key` files, use **Set up local vault** on a Gmail message to reuse those exact keys in `.env.local`, then restart the server. Never generate replacements for existing keys: older encrypted local data could become unreadable. If the status still says unavailable after restart, inspect local server logs and check that `.env.local` belongs to the checkout actually running on port 3000. Do not paste either key into GitHub, chat, or a screenshot.

## Research composer, files and harness features

The combined **model · reasoning** pill opens a compact reasoning card. Adjust its slider using the levels actually returned by the engine. Click the model name to open the secondary model list, search, or switch Codex/OpenCode. Choosing a model returns to the reasoning card. Escape or clicking outside closes it; these controls never send a message.

Drag files onto the message composer, or choose **+ → Files**. Attachments appear separately above your message and never replace your draft. They go to the selected account only when you press Send. Requirements and current boundaries:

- Up to eight files, 8 MB per file, 20 MB combined. Staging expires after 30 minutes or a server restart; attach again if an ID expires.
- PNG/JPEG/WebP are passed as native image input (Codex `localImage`, OpenCode `file` part). Image support also depends on the selected OpenCode provider/model.
- UTF-8 text/code files are attached as untrusted document context. PDFs use extracted text, not page rendering or scanned-image OCR. Text is limited to 60,000 characters combined; individual truncation is visibly marked.
- DOCX/XLSX/PPTX and ODT/ODS/ODP extract text and cached cell values locally. They do not preserve document page layout, embedded images, speaker identity, formula recalculation, or macros. Legacy DOC/XLS/PPT should be exported to modern formats or PDF first.
- ZIP, TAR and TAR.GZ/TGZ yield bounded text excerpts and a binary-file listing, in memory only. Unsafe paths, links, encrypted archives, invalid checksums and decompression bombs are rejected. RAR/7z, ZIP64, nested archive extraction and folder uploads are not supported.
- MP3/WAV/OGG/FLAC/M4A/AAC audio and MP4/MOV/WebM/MKV video support clips up to three minutes (still subject to the 8 MB upload limit). Video supplies up to six sampled frames, not a frame-by-frame inspection. Audio is transcribed locally, because accepting a native audio part does not guarantee that Codex can interpret it. Transcripts are machine-generated, may be wrong, and do not establish speaker identity or background-sound details.
- Recordings are written down on this computer by the app's own speech model (Whisper base, multilingual, Apache-2.0). Nothing has to be installed. Press **Download speech model (80 MB)** where a recording needs it (the microphone, Echo, a call room, a station, a clip, an attachment) or in **Settings > General > Speech to text**. The download starts only from that button, continues after a break, is checked file by file, and can be removed again in Settings. It is stored in the app's data folder under `models/`. The spoken language is found automatically; the same place has a manual choice. The model runs in its own process with bounded threads, one recording at a time, and that process ends after 30 idle seconds.
- FFmpeg/ffprobe are optional. When they are installed the server opens recordings with them (overrides: `GODS_EYE_FFMPEG_PATH`, `GODS_EYE_FFPROBE_PATH`); without them the app's own window opens the common formats and sends the sound and the video samples along.
- Files are staged in bounded server memory, not Unified Memory. Temporary Codex image files use random names inside its restricted workspace and are removed after the turn. Saved native engine history can retain submitted context; staging expiry does not erase engine history.

The **+** menu exposes saved chats/projects, system instructions and Codex native delegation. **Tasks** manages app-hosted schedules. Native compaction is in **Chats & projects** for a saved thread that has already run. The research workspace label is organizational, not unrestricted access to a filesystem checkout.

**Chats & projects** now also supports rename, archive/restore, fork, JSON export, and permanent deletion. Archive is reversible and prevents new messages until restored. Fork copies completed receipts and approved context into a fresh native session; it never shares native execution keys. Export is a user-triggered plaintext download—store it appropriately. Deletion removes encrypted app history, but older native engine directories may remain; native-history cleanup is still unfinished.

**+ → Discover plugins & apps** still reads native metadata only. Codex uses the account app catalog and scans cached plugin manifests; OpenCode reads safe plugin/MCP names from native JSON configuration. It never imports commands, credentials, or hidden permissions. “Cached,” “configured,” and “connected” are deliberately different labels. A native plugin's metadata is not proof of callable account access here.

### Working plugin bridges

1. Open **+ → Plugin gateway → Add MCP bridge**. Enter a trusted public or bearer-authenticated **Streamable HTTP MCP** endpoint, its name, and optionally the **name** of a bearer-token env variable. Never enter a token value or embedded credential in the URL. HTTPS is required except for local loopback servers.
2. Add the token to the ignored server env file yourself and restart, if needed. Click **Connect & review tools** to initialize the MCP server and inspect its tool catalog; no tool is called just by connecting. Select up to twelve tools for the current harness/chat.
3. Send your question. When the model requests a tool, the chat shows the exact tool and complete arguments. **Deny** executes nothing; **Allow once** authorizes that one call. All calls, including reads, require review. Cancellation, disconnect, removal or changed permissions invalidate pending approvals. Approvals expire after 80 seconds and cannot be reused.
4. Tool results are bounded, untrusted text; plugin binary/resource outputs and hooks are not executed. An approved network failure may have an unknown external outcome. Check the provider before retrying; the gateway does not automatically retry. Native child agents cannot use arbitrary plugins or bypass this approval boundary.

Server definitions persist in ignored `.data/research-plugin-servers.json` (no secret values). Connections must be re-established after a restart. Host owners may configure a reviewed absolute stdio command in this file; the browser/model cannot submit executable commands. Stdio receives only runtime PATH/LANG, not inherited app credentials. OAuth-only desktop connectors require their own supported OAuth adapter; signing into Codex does **not** automatically authenticate all account plugins in this gateway. Do not copy desktop account tokens to work around this boundary.

### Harness parity: what actually works

| Feature | Codex | OpenCode |
| --- | --- | --- |
| Account login, discovered models/reasoning, chat/cancellation | Native app-server | Native server/provider OAuth; provider restrictions still apply |
| Saved chats, project labels, instructions, native context compaction | Supported | Supported |
| Images, extracted documents/archives, local speech transcripts, sampled video | Supported | Supported; native image/audio interpretation depends on provider/model |
| Reviewed MCP plugin calls | Through this gateway | Through this gateway |
| Plan mode | Native collaboration mode and bound in-chat questions | App instruction-based planning; no native question/delegation parity claimed |
| Native subagents | Existing bounded Codex lifecycle; parent supplies connector evidence | Not exposed in this restricted integration |
| Schedules | App-hosted Tasks; server running and device awake | Same app-hosted scheduler |
| Executable visuals | Click-to-run bounded JavaScript artifacts | Same artifact sandbox |
| Arbitrary shell/Python, cloud scheduling, desktop browser attachment, goals, sketch/skill recording, all account plugins/OAuth UIs | Not ported | Not ported |

Use **+ → Plan mode** or `/plan` to plan without executing plugins. Codex's native clarification questions appear as a small card above the composer; choose an option or type your own answer and Continue. Questions are turn-bound, expire after 80 seconds, and cannot request secret values. Commands: `/help`, `/new`, `/chats`, `/compact`, `/sources`, `/model`, `/reasoning`, `/instructions`, `/plugins`, `/plan`, `/stop`. `/compact` opens saved chats; select Compact context there for a native thread that has already run. These are the app's supported commands, not a claim that every terminal slash command is implemented.

Developers can run `node --import tsx scripts/verifyResearchImages.ts` for an optional live synthetic image and saved-native-thread check. It consumes two short Codex account turns, uses no personal files or connector data, and cleans up its own private test workspace. Ordinary `npm test` never performs this live check. A catalog timeout is surfaced separately from the cached-package list and is not represented as successful account-plugin access.

After downloading the speech model, `node --import tsx scripts/verifyResearchMedia.ts` checks synthetic speech and sampled video against native Codex. On macOS it generates speech with the installed Samantha voice. This also consumes two short native turns and uses no mailbox, personal files, or connector tools. Format and plugin gateway regression tests are offline/synthetic; they never run an action against a real account.

`node --import tsx scripts/verifyResearchPlan.ts` optionally checks a synthetic native plan, its clarification question and answer, and the final completed plan. It consumes one short native Codex turn and cleans up its disposable workspace. This checks the installed runtime contract as well as the UI's offline fixtures.

## Verify after setup

1. Start `npm run dev` in the checkout you intend to use, then check Connections. An OAuth client being configured is not the same as an account being connected.
2. Connect Gmail, enable reads, and open one message. Reader view should render links and images; **Discuss this email** should attach a bounded excerpt without replacing your message draft.
3. For writes, enable Gmail drafts/sends separately and use a test recipient. Approve the request in Inbox; verify the final sent/draft receipt rather than treating pending approval as success.
4. In Global Feed, choose exact newsletter senders or your own labels once. **Suggest from recent Updates & Promotions** can offer sender addresses if Gmail reads are on. After opt-in, metadata-only summaries load on opening the feed; the source message remains in Gmail.
5. X needs your exact stable callback registered in the developer portal; Reddit needs API approval and credentials. Until then, their setup badges are accurate, not a sign-in failure.
