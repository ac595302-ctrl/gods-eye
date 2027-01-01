[![Install](../docs/public/tabs/install.svg)](README.md) [![Install with an agent (current)](../docs/public/tabs/agent-active.svg)](AGENTS.md) [![Docs](../docs/public/tabs/docs.svg)](../docs/public/README.md) [![Gallery](../docs/public/tabs/gallery.svg)](../docs/public/GALLERY.md) [![History](../docs/public/tabs/history.svg)](../docs/public/HISTORY.md) [![Vision](../docs/public/tabs/vision.svg)](../docs/public/VISION.md) [![About me](../docs/public/tabs/about.svg)](../docs/public/ABOUT.md) [![Donations](../docs/public/tabs/donations.svg)](../docs/public/DONATIONS.md)

# Install God's Eye Preview with a coding agent

Howdy!

I'm Alejandro Contreras Martinez, a finance sophomore at Texas A&M, Class of 2029, with a minor in artificial intelligence. Thanks for trying God's Eye. This started as a solo Gemini project in Google AI Studio. I do most of the work with ChatGPT and Codex. I've also used Gemma, Claude Code, Cursor and Grok Build.

The best way to help is to use it. Pick a story you already follow and see if you learn something new. If you like it, give the repo a star, share it with a friend or post what you think. If you fork it, [I'd love to see what you build](https://linktr.ee/godseye.alco). And if the app gets in your way, please tell me where.

There's a [Donations page](../docs/public/DONATIONS.md) if you'd like to help with AI costs. That's entirely optional. There's no expectation to give, now or later, and nothing offered in return.

Gig 'em!<br>
Alejandro Contreras Martinez

## For the installing agent

Share the welcome above. Use clear, everyday technical English throughout setup. Explain what each tool does the first time you name it. Tell the person what you're about to change, what they'll see and what you verified. Do the work you can on their computer. When they need to sign in or approve a cost, give them one step at a time and wait for the result. Keep keys out of chat.

For example, “I'm checking for Node.js 24. It runs the local service that handles your files and search. Once it's ready, I'll open the desktop Launcher. You can try the app before connecting any accounts.”

If something fails, explain which feature is affected, what still works and what you'll try next. Don't paste a terminal log in place of an explanation.

This guide is an installation runbook for a local coding agent with access to the user's computer and repository. Follow [the platform installation instructions](./README.md) for the Electron build. This is a desktop preview, and the goal is to leave it running locally on the user's machine.

The user can also follow the instructions without an agent. If the user has a GitHub-connected agent, a useful prompt is:

> Install God's Eye on my computer from the GitHub repository I selected. Read INSTALL/AGENTS.md and INSTALL/README.md first. Use the documented platform-specific Electron setup, launch the app, and guide me through only the optional providers I want. Let me enter all credentials and approve any billing myself. Verify that the local app opens.

### 1. Prepare the correct installation

1. Identify the user's operating system and processor, and whether the agent has a local terminal on that machine. A remote GitHub/Codespaces agent can inspect the code and prepare a build, but the user needs a local session or the resulting installer to run Electron on their own computer.
2. Use the GitHub repository the user authorized. If they have already cloned it, use that checkout. Otherwise, copy its clone URL from GitHub and clone to a new folder. Do not assume write access, fork, push or publish anything. Authenticate a private GitHub repository through the user's existing GitHub sign-in or the official browser-based GitHub CLI flow if needed. [Clone instructions](https://docs.github.com/en/repositories/creating-and-managing-repositories/cloning-a-repository) · [GitHub CLI authentication](https://cli.github.com/manual/gh_auth_login)
3. Read [INSTALL/README.md](./README.md), the platform helpers it specifies, and the repository's `package.json` and `desktop/package.json`. Use the supported Node.js version and lockfiles. Run the applicable local installer/build path and diagnose failures from its actual output.
4. Preserve any existing God's Eye installation and saved profile. If upgrading, follow the documented backup and upgrade path. Avoid overwriting user data or changing settings in unrelated checkouts. Do not upload local profiles, backups or logs.
5. Launch the actual Electron app. Verify that its launcher renders and that **Launch God's Eye** opens the workspace. Record the platform, version or source revision, and any observed error. A successful dependency install or browser-only development preview is insufficient for verifying Electron.
6. If native platform signing, OS restrictions, missing prerequisites or permissions stop installation, provide the specific error and use the platform guide's documented recovery path. Let the user make any required operating-system security decision.

### 2. Set up the launcher

When the preview opens, choose **Setup**, then the checklist. Open the desired connection, complete its provider steps in the user's own browser, and paste the resulting key into the app's masked field. Choose **Save**. Setup also has engine, key and general settings tabs. The **Launch God's Eye** button remains available with incomplete configuration.

Google Maps unlocks the World Map basemaps. Codex or OpenCode enables AI-assisted research. The remaining connections are optional and can be added later. Local tools and available public data remain usable without a fully configured account.

**Credentials and spending belong to the user.** The installing agent should navigate to the official pages and explain the fields, but let the user enter their passwords, API keys, recovery codes and payment details. Store provider secrets through God's Eye's own Setup or External Apps connection fields. Never place secrets in Git, prompts, issue reports, screenshots, terminal history, a shared `.env` file or diagnostic output. Do not create paid accounts, add payment methods, purchase credits, enable auto-recharge, raise quotas, grant account access or start paid/model requests as part of installation. A user who wants any paid service can complete its consent and billing actions personally.

## Provider setup, in the same order as the launcher

Choose the services you actually need. Each provider can change its pricing, terms, interface and quotas, so confirm the official pages before enabling it.

### Google Maps — World Map

1. Open [Google Cloud project creation](https://console.cloud.google.com/projectcreate) and create a project for God's Eye, or select your own existing project.
2. If you want Google Maps, review its usage pricing and personally link an acceptable billing account in [Cloud Billing](https://console.cloud.google.com/billing). Set quotas and cost controls before use. A billing alert ordinarily notifies you and should not be treated as a hard spending cap. See [Google Cloud budgets](https://cloud.google.com/billing/docs/how-to/budgets) and [Maps pricing](https://developers.google.com/maps/billing-and-pricing/pricing).
3. In the selected project, enable the [Maps JavaScript API](https://console.cloud.google.com/apis/library/maps-backend.googleapis.com) and [Map Tiles API](https://console.cloud.google.com/apis/library/tile.googleapis.com). Wait for both services to become available.
4. Open [Credentials](https://console.cloud.google.com/apis/credentials), choose **Create credentials**, then **API key**. Restrict the key to the two enabled Maps APIs.
5. In God's Eye, expand **Setup → Google Maps key**. It provides the current application address for website restrictions. Copy that exact origin pattern into the Google key's allowed websites where applicable. Keep restrictions enabled, and if a specific map surface cannot load under the chosen restriction, consult Google's documentation and the in-app configuration before broadening it.
6. Paste the key in the launcher and save. Once the user has consented to Maps usage, open World Map and verify it displays data. The key configuration status alone does not prove an external API request succeeded.

[Official Maps JavaScript setup](https://developers.google.com/maps/documentation/javascript/get-api-key) · [Map Tiles setup](https://developers.google.com/maps/documentation/tile/get-api-key) · [API key security](https://developers.google.com/maps/api-security-best-practices)

### Choose an AI engine

The desktop app runs without either command line tool. If the user wants AI research, ask which account they already use. **Set up one engine.** The agent doing the installation can be different from the engine God’s Eye will use.

| Engine | Check the executable first | Install with npm if missing | Interface used by the app |
| --- | --- | --- | --- |
| OpenAI Codex CLI | `codex --version` | `npm install -g @openai/codex` | `codex app-server` |
| OpenCode CLI 1.x | `opencode --version` | `npm install -g opencode-ai@1` | `opencode serve` |

Run checks as the person who will open the desktop app. A browser login, editor extension or desktop chat app alone does not confirm the executable is available. The app starts the server itself. If npm is missing, use a supported install method for the chosen CLI or set up Node.js with npm for that user. The packaged app’s runtime is private to the app.

**Check costs first.** [OpenCode Go](https://opencode.ai/docs/console/go/) requires a paid subscription. OpenCode CLI can also use [available free models or another configured provider](https://opencode.ai/docs/console/models/). Free allowances can run out. An API key may bill separately from a chat subscription. Explain the selected model’s billing before sending a prompt. Leave billing and plan changes to the user.

### OpenAI Codex CLI

1. If you already have a working Codex CLI, check its version with `codex --version`. Otherwise use the official installation appropriate to your operating system. The launcher also shows this npm command:

   ```sh
   npm install -g @openai/codex
   ```

2. Open your own terminal and run:

   ```sh
   codex login
   ```

   Alternatively, run `codex` and select the ChatGPT sign-in option. Complete authentication in your own browser. Subscription availability, plan limits and usage-based API access depend on your OpenAI account. Choose an existing authorized sign-in method and review its terms.
3. Return to God's Eye's **Setup → Codex or OpenCode** row, choose **Check again**, and confirm Codex appears as installed and signed in with accessible models. If detected but unsigned, the launcher offers **Sign in**. Use the terminal path when the launcher cannot initiate login.
4. If installing succeeded but the app cannot find Codex, verify it is installed for the same OS user and the installed executable is visible to the app's runtime. Relaunch the app when necessary. Checking status does not require a model-generation request. AI usage begins when the user chooses a research action.

[Official Codex CLI documentation](https://learn.chatgpt.com/docs/codex/cli) · [Codex repository and installation](https://github.com/openai/codex) · [Authentication options](https://developers.openai.com/codex/auth)

### OpenCode CLI 1.x

This preview uses the [server interface documented for OpenCode 1.18.30](../src/features/ask-ai/server/agentSessions/openCodeAgentDriver.ts). If `opencode --version` reports 2.x, leave that installation in place. Explain that compatibility is unverified and offer Codex or a separate 1.x installation.

1. Check `opencode --version` first. To keep a new install on the compatible major version, run

   ```sh
   npm install -g opencode-ai@1
   ```

2. Start the interactive provider authentication flow:

   ```sh
   opencode auth login
   ```

3. Choose your authorized AI provider and authentication method. The provider may require its own credentials, browser consent, subscription or API billing. Enter credentials directly into the provider's or CLI's own prompt.
4. Back in **Setup → Codex or OpenCode**, use **Check again**. Confirm OpenCode is installed, connected, and has models listed. You can connect a compatible free or already-authorized provider and leave the other ones unavailable. Model catalog discovery is distinct from making a paid request.

[OpenCode 1.x upstream documentation](https://github.com/anomalyco/opencode/blob/v1.18.30/README.md) · [OpenCode provider authentication](https://opencode.ai/docs/cli/providers/) · [Current upstream installation documentation](https://opencode.ai/docs/)

### NASA FIRMS — active fires on World Map

1. Open [NASA's map-key request page](https://firms.modaps.eosdis.nasa.gov/api/map_key/).
2. Request your own free map key using your email and retrieve the key NASA sends.
3. In **Setup → NASA fires key**, paste and save the key. Use the fires layer only when needed and respect the provider's transaction limits.

[NASA FIRMS API guidance](https://firms.modaps.eosdis.nasa.gov/content/academy/data_api/firms_api_use.html)

### Finnhub — Stock Desk

1. Open [Finnhub registration](https://finnhub.io/register) and read the plan and terms. Use the free personal-use plan when eligible, or keep the service disabled.
2. Sign in to [your Finnhub dashboard](https://finnhub.io/dashboard) and find the API key.
3. In **Setup → Finnhub key**, paste and save the key. The free plan covers selected data and has endpoint and rate limits. Availability of a symbol, historical series or data category depends on the plan. An unavailable result should be treated as a coverage limit.

[Official Finnhub API documentation](https://finnhub.io/docs/api)

### YouTube — Watch and video metadata

1. Select your Google Cloud project, or [create a separate one](https://console.cloud.google.com/projectcreate). You can reuse the Maps project.
2. Open the [YouTube Data API v3 page](https://console.cloud.google.com/apis/library/youtube.googleapis.com), select your project and enable it.
3. Open [Credentials](https://console.cloud.google.com/apis/credentials), create an API key and restrict it to the YouTube Data API v3.
4. In **Setup → YouTube key**, paste and save the key. Video metadata/search access depends on the project's API quota, which is separate from viewing ordinary public videos. Review the quota before running searches.

[Official YouTube Data API startup and quota guide](https://developers.google.com/youtube/data/getting-started)

### Google Cloud Vision — Lens picture research

1. If you want web-image discovery in Lens, select your Google Cloud project and review the [Cloud Vision pricing](https://cloud.google.com/vision/pricing). This is an optional usage-metered service.
2. Personally configure billing if needed and set applicable cost controls or quota limits. Then enable the [Cloud Vision API](https://console.cloud.google.com/apis/library/vision.googleapis.com).
3. Create a separate [API key](https://console.cloud.google.com/apis/credentials), restricted to the Vision API.
4. Paste and save it in **Setup → Google Vision key**. Image submissions are a deliberate provider action. Confirm permission before sending private images.

[Official Cloud Vision project setup](https://cloud.google.com/vision/docs/setup)

### Cloudflare Radar — internet outages on World Map

1. Sign in to your Cloudflare account and open [API tokens](https://dash.cloudflare.com/profile/api-tokens).
2. Create a custom token for God's Eye. Add the permission **Account → Radar → Read** and limit the token's resources as applicable.
3. Copy the generated token into **Setup → Cloudflare Radar token** and save it. This token needs read permission for Radar data.

[Official Cloudflare Radar token setup](https://developers.cloudflare.com/radar/get-started/first-request/) · [API token administration](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/)

## Optional accounts and Codex plugins

### Bluesky — account search, timeline and replies

1. Launch God's Eye and open **External Apps → Connections → Bluesky**. Open the app's connection guide.
2. In your own browser, sign into [Bluesky](https://bsky.app/) and open [App passwords](https://bsky.app/settings/app-passwords). The settings menu may place it under Privacy and security.
3. Add an app password named `God's Eye`. Leave direct-message access off unless you specifically want it.
4. Enter your Bluesky handle (for example, `name.bsky.social`) and the generated app password into the in-app form. Complete the connection and check its status. Use an app password, not your main account password.
5. To revoke access, disconnect in God's Eye and remove the generated app password on the Bluesky settings page.

[Official Bluesky FAQ on app passwords](https://bsky.social/about/blog/5-19-2023-user-faq)

### X (Twitter) — optional paid API

You can open X pages without API access. Account timeline and search through the X API require your own developer account and may cost money. Set this up only if you choose to accept the charges.

1. In God's Eye's **Setup → Optional add-ons → X (Twitter) account**, open the X connection guide. It is also available in **External Apps → Connections**. Leave the guide open so you can copy its exact callback/return address.
2. Visit the [X Developer Console](https://developer.x.com/en/portal/dashboard). Review [current pay-per-use pricing](https://docs.x.com/x-api/getting-started/pricing), billing and spending limits. The user must choose whether to add any payment method or buy credits and should set a spending limit before any paid use.
3. Create an app in the developer console. Open its user authentication settings and enable OAuth 2.0 using the **Web App** application type. Paste the return address shown in God's Eye exactly into the allowed callback URL. Avoid guessing the local port or adding an unrestricted callback. If the console requires other website or policy fields, supply accurate values for your own app.
4. Open the app's **Keys and Tokens** section and find its OAuth 2.0 Client ID and Client Secret. Enter the two fields in God's Eye, then choose the X sign-in button.
5. Complete the browser consent yourself and grant only the account access you intend. Return to God's Eye and confirm connection status. The app's X search and timeline make external API calls, so do not run them solely to establish installation readiness.

[Official X Developer Console documentation](https://docs.x.com/fundamentals/developer-portal) · [OAuth 2.0 user authentication with PKCE](https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token) · [Pricing](https://docs.x.com/x-api/getting-started/pricing)

### Codex plugins for Intel Search

1. Configure and sign into Codex on the same computer first. To discover plugins, open the Codex desktop application's plugin directory, or enter `codex` from your terminal and run the `/plugins` slash command inside Codex.
2. Inspect a plugin's publisher, available tools and permissions. Choose **Install plugin** and complete any requested service authorization yourself. Local plugins and cloud-hosted workspaces can have different availability.
3. In God's Eye, open **Setup → Optional add-ons → Codex plugins for Intel Search**. Open **Select plugins**. Refresh the list after installing a plugin or changing its connection.
4. Choose the individual plugins Intel Search may use. God's Eye displays compatible read-only tools and their available actions. The scope is optional and can be turned off in the same setting or changed in Intel Search. Only authorize services you are comfortable sharing the relevant question, context, tool inputs and search terms with.
5. The plugin's provider may impose limits and charges of its own. The installation agent should not start an Intel Search request simply to test the plugin.

[Official Codex plugin guide](https://learn.chatgpt.com/docs/plugins)

## Finish and hand off

Use **Launch God's Eye** to enter the application. Check that the UI opens, and that the selected connection rows report their actual configuration status. Give the user a brief account of the installed version or revision, the application location, the connections they configured, any connection or platform that remains unavailable, and the local start/update instructions from [INSTALL/README.md](./README.md). Keep credentials, tokens, account details and private screen captures out of the handoff.

Official provider documentation was checked on 31 December 2026. The account-console links are the ones used in the launcher or connection guides. Some require sign-in and their authenticated screens were not verified. Provider availability, account eligibility, platform compatibility and optional service costs may vary.

[Project home](../README.md)
