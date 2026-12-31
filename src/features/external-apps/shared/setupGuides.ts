/** How to connect each app, step by step, in plain words (owner, 19 Dec 2026: "really intuitive, like step-by-step
 * checklists", "links to follow", no card and no new account where none is needed). The checklist on the page and the
 * setup helper read the same steps, so the helper cannot describe a step the person does not see.
 * Addresses were checked on 19 Dec 2026. `facts` are for the helper only. */
export type SetupStep = { title: string; text: string; link?: { label: string; url: string } };
export type SetupGuide = { app: string; name: string; price: string; does: string; steps: SetupStep[]; facts: string[] };

export const SETUP_GUIDES = {
  gmail: {
    app: 'gmail', name: 'Gmail', price: 'Free. No card. You can stop it at any time.', does: 'New mail and newsletters. Reply from here.',
    steps: [
      { title: 'Turn on 2-Step Verification', text: 'Google asks for this before it lets you make a password for one app. If your phone already confirms a Google sign-in, this is on.', link: { label: 'Open Google’s page', url: 'https://myaccount.google.com/signinoptions/twosv' } },
      { title: 'Make a password only for God’s Eye', text: 'Google gives you 16 letters. Your real password stays with you, and you can delete this one at any time.', link: { label: 'Open Google’s page', url: 'https://myaccount.google.com/apppasswords' } },
      { title: 'Paste the 16 letters', text: 'God’s Eye checks them with Google, then keeps them sealed on this computer.' },
      { title: 'Choose what to read', text: 'You can change this later.' },
    ],
    facts: ['Google calls the 16 letters an “app password”. Spaces between them do not matter.', 'App passwords are not offered for most work and school accounts, or when Advanced Protection is on. Then the page says that the setting is not available.', 'If the page does not open, 2-Step Verification is off.', 'Changing the Google password ends every app password; make a new one then.', 'God’s Eye never sees the real Google password.'],
  },
  discord: {
    app: 'discord', name: 'Discord', price: 'Free. No card.', does: 'Read and send in your servers, through your own bot.',
    steps: [
      { title: 'Make your bot', text: 'Discord asks for a name. “God’s Eye” is fine. Then press Create.', link: { label: 'Open Discord’s page', url: 'https://discord.com/developers/applications?new_application=true' } },
      { title: 'Let it read messages', text: 'Choose your new app, go to Bot, and turn on Message Content Intent. Then press Save Changes.', link: { label: 'Open the Bot page', url: 'https://discord.com/developers/applications/select/bot' } },
      { title: 'Paste its key', text: 'On the same page, press Reset Token, then Copy. God’s Eye keeps the key sealed on this computer.' },
      { title: 'Add it to your server', text: 'Discord shows the servers you manage. Choose one and press Authorize.' },
    ],
    facts: ['The person needs the Manage Server permission in the server to add a bot.', 'A bot cannot read private messages between the person and other people. Discord does not allow any app to do that. It can read messages that people send to the bot itself.', 'A bot sees only channels that its role may see. For a private channel, add the bot to the channel in its settings.', 'Discord shows the key once. If it is lost, press Reset Token again.'],
  },
  telegram: {
    app: 'telegram', name: 'Telegram', price: 'Free. No card.', does: 'Chats and groups with your own bot.',
    steps: [
      { title: 'Ask BotFather for a bot', text: 'Send /newbot to BotFather, Telegram’s own helper. It asks for a name, then for a username that ends in “bot”.', link: { label: 'Open BotFather', url: 'https://t.me/BotFather' } },
      { title: 'Paste the key it gives you', text: 'The key looks like 123456789:AA… God’s Eye keeps it sealed on this computer.' },
      { title: 'Write to your bot', text: 'Open your bot and press Start. For a group, first send /setprivacy to BotFather, choose your bot and Disable, then add the bot to the group.' },
    ],
    facts: ['A bot sees only chats with the bot and groups it was added to. It cannot read the person’s other Telegram chats.', 'If the bot was in a group before /setprivacy was changed, remove it from the group and add it again.', 'Telegram keeps new messages for a bot for up to 24 hours while the computer is off.'],
  },
  slack: {
    app: 'slack', name: 'Slack', price: 'Free. No card.', does: 'Channels and messages in your workspace.',
    steps: [
      { title: 'Make the app in Slack', text: 'The page is already filled in for God’s Eye. Choose your workspace, press Next, then Create.', link: { label: 'Open Slack’s page', url: 'https://api.slack.com/apps' } },
      { title: 'Install it', text: 'On the app’s page, go to Install App and press Install to Workspace. Some workspaces ask an administrator first.' },
      { title: 'Paste the bot key', text: 'After the install, copy the Bot User OAuth Token. It starts with xoxb-.' },
      { title: 'Paste the connection key', text: 'Go to Basic Information, then App-Level Tokens. Press Generate, add connections:write, and copy the key. It starts with xapp-.' },
      { title: 'Invite it to a channel', text: 'In Slack, write /invite @God’s Eye in each channel you want here.' },
    ],
    facts: ['The two keys are different. xoxb- lets the app read and write; xapp- lets it receive new messages without a public web address.', 'Only channels the app was invited to appear here.', 'A workspace administrator may have to allow the install.'],
  },
  bluesky: {
    app: 'bluesky', name: 'Bluesky', price: 'Free. No card.', does: 'Posts, replies and messages.',
    steps: [
      { title: 'Make an app password', text: 'Press Add App Password and give it a name. Tick “Allow access to your direct messages” to see messages here too.', link: { label: 'Open Bluesky’s page', url: 'https://bsky.app/settings/app-passwords' } },
      { title: 'Paste it with your handle', text: 'Your handle looks like name.bsky.social. God’s Eye checks both with Bluesky.' },
    ],
    facts: ['Without the direct-message tick, posts and replies work and messages do not. Make a new app password to change that.', 'An app password can be deleted on the same page at any time.'],
  },
  youtube: {
    app: 'youtube', name: 'YouTube', price: 'Free. No card.', does: 'Works now. A free key adds live status and search.',
    steps: [
      { title: 'Make a Google project', text: 'Any name works. Google asks nothing about payment for this.', link: { label: 'Open Google’s page', url: 'https://console.cloud.google.com/projectcreate' } },
      { title: 'Turn on YouTube for it', text: 'Choose the project at the top, then press Enable.', link: { label: 'Open the YouTube page', url: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com' } },
      { title: 'Make a key and paste it', text: 'Press Create credentials, then API key. Copy the key and paste it here.', link: { label: 'Open the key page', url: 'https://console.cloud.google.com/apis/credentials' } },
    ],
    facts: ['YouTube channels and videos play without any key.', 'The free key allows about 10,000 units a day; one search costs 100.'],
  },
  x: {
    app: 'x', name: 'X', price: 'Paid by use. Light use is about $54 a month.', does: 'Your timeline, search and messages.',
    steps: [
      { title: 'Open a developer account', text: 'X asks for a card and lets you set a spending limit.', link: { label: 'Open X’s page', url: 'https://developer.x.com/en/portal/dashboard' } },
      { title: 'Make an app and copy its two keys', text: 'In User authentication settings, choose Web App and paste the return address shown here. Then copy the Client ID and the Client Secret.' },
      { title: 'Sign in with X', text: 'X asks you to allow God’s Eye. You can end this in your X settings at any time.' },
    ],
    facts: ['X charges for each post that is read. The estimate is 54 dollars a month for light use, 344 for normal use and 1,376 for heavy use; it is this app’s own estimate.', 'X pages and posts can be opened in the app’s X tab without this.'],
  },
  'google-files': {
    app: 'google-files', name: 'Google Drive files', price: 'Free. No card.', does: 'Open a file from Google Drive in Report Studio and save it back.',
    steps: [
      { title: 'Make a Google project', text: 'Any name works. If you made one for Gmail or YouTube, use that one and go to the next step.', link: { label: 'Open Google’s page', url: 'https://console.cloud.google.com/projectcreate' } },
      { title: 'Turn on two services', text: 'Choose your project at the top and press Enable on both pages: Google Drive API, then Google Picker API.', link: { label: 'Open the Drive page', url: 'https://console.cloud.google.com/apis/library/drive.googleapis.com' } },
      { title: 'Make the app’s ID and paste it', text: 'Press Create client and choose Web application. Under Authorized redirect URIs, add the return address below. Then copy the Client ID and the Client Secret.', link: { label: 'Open the ID page', url: 'https://console.cloud.google.com/auth/clients' } },
      { title: 'Choose a file', text: 'Google’s page opens in your browser. The files that you choose there open in Report Studio.' },
    ],
    facts: ['The app can open and save only files that the person chose on Google’s page, and files it made itself. It cannot list or search the rest of the Drive. The permission is called drive.file.', 'If Google says that the app is being tested, add your own address under Audience, Test users. While an app is in testing, Google ends each sign-in after 7 days. Publish app on the same page ends that; for this permission Google asks only for its basic check.', 'The connection is separate from Gmail and from the Drive backup: each can be another account.', 'A Google Doc, Sheet or Slides file is read as an Office file and written back into the same file. Comments in it can be lost, and the app asks first.', 'To take the right back: Sign out here, and remove the app at myaccount.google.com/connections.'],
  },
  'microsoft-files': {
    app: 'microsoft-files', name: 'OneDrive files', price: 'Free. Microsoft may ask for a card to check who you are.', does: 'Open a file from OneDrive in Report Studio and save it back.',
    steps: [
      { title: 'Register the app', text: 'Press New registration. Any name works. Under Supported account types, choose Any Entra ID Tenant + Personal Microsoft accounts. Then press Register.', link: { label: 'Open Microsoft’s page', url: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade' } },
      { title: 'Give the return address', text: 'Open your app there, go to Authentication and add the platform Mobile and desktop applications. Paste this address.' },
      { title: 'Paste the app’s ID', text: 'On the Overview page, copy the Application (client) ID. There is no password to copy.' },
      { title: 'Sign in', text: 'Microsoft’s page opens in your browser and asks if this app may read and change your files.' },
    ],
    facts: ['Microsoft has no permission for single files in a personal OneDrive. After the sign-in the app could open every file there. It reads only the folders the person opens in the list and the files the person chooses.', 'Microsoft lets only an account with a directory register an app. A personal account gets one with a free Azure account, which may ask for a card.', 'Some companies let only an administrator allow a new app.', 'To take the right back: Sign out here, and remove the app at account.live.com/consent/Manage, or at myapps.microsoft.com for a work account.'],
  },
  opencode: {
    app: 'opencode', name: 'OpenCode', price: 'Free with the free models.', does: 'Built in. Add your own model keys to use more models.',
    steps: [
      { title: 'Choose a provider', text: 'OpenRouter has free models and one key for most paid ones. Make a key on its page.', link: { label: 'Open OpenRouter', url: 'https://openrouter.ai/settings/keys' } },
      { title: 'Add the key to OpenCode', text: 'Open the OpenCode tab, choose Providers, then paste the key there.' },
    ],
    facts: ['Claude, Gemini, GPT and other models can be added to OpenCode with a key of that company.', 'Local models work too: install Ollama or LM Studio, start a model, and OpenCode finds it as a provider.', 'OpenCode’s own free models share one limit. When it is reached they say when they open again.', 'OpenCode Go is 10 dollars a month and Go Plus is 40. Neither is needed.'],
  },
  codex: {
    app: 'codex', name: 'Codex', price: 'Part of your ChatGPT plan.', does: 'Built in. Uses the ChatGPT sign-in on this computer.',
    steps: [
      { title: 'Sign in once', text: 'Open the Codex tab and press Sign in. Your browser opens ChatGPT’s own page.' },
      { title: 'Use a model on this computer (optional)', text: 'Start a model in Ollama or LM Studio, then choose it in Codex. It costs nothing and works without the internet.', link: { label: 'Open Ollama', url: 'https://ollama.com/download' } },
    ],
    facts: ['Codex can use local models through Ollama or LM Studio: codex --oss --local-provider ollama, or a model provider in ~/.codex/config.toml with base_url http://localhost:11434/v1.', 'A model with a large memory need is slow on a computer with 16 GB of memory.'],
  },
  agents: {
    app: 'agents', name: 'Agent access', price: 'Free.', does: 'Let Claude, Codex, Gemini or OpenCode use God’s Eye.',
    steps: [
      { title: 'Choose your AI app', text: 'The app must be on this computer.' },
      { title: 'Choose what it may do', text: 'Reading is safe to start with. Everything that changes something waits for your yes.' },
      { title: 'Add it', text: 'God’s Eye writes one setting for that app. Then close the app and open it again.' },
    ],
    facts: ['The other app can work with God’s Eye only while God’s Eye is open.', 'ChatGPT on the web, Grok and other web pages cannot reach an app on this computer.', 'The ChatGPT desktop app reads the same setting as Codex.'],
  },
} satisfies Record<string, SetupGuide>;
export type SetupGuideId = keyof typeof SETUP_GUIDES;
export const setupGuide = (app: string): SetupGuide | null => Object.prototype.hasOwnProperty.call(SETUP_GUIDES, app) ? SETUP_GUIDES[app as SetupGuideId] : null;

/** Text that looks like a key or an app password. It belongs in the step's field and must not go to a model. */
export const looksLikeSecret = (text: string) => [
  /\bxox[abposr]-[\w-]{10,}/i, /\bxapp-[\w-]{10,}/i, /\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/, /\b[A-Za-z0-9_-]{22,30}\.[A-Za-z0-9_-]{5,8}\.[A-Za-z0-9_-]{25,}\b/, /\bgek_v1\.[\w.-]+/,
  /\bsk-[\w-]{16,}/, /\bAIza[\w-]{30,}/, /\bghp_\w{20,}/, /\b[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}\b/, /\b[A-Za-z0-9+/_-]{40,}\b/,
].some(pattern => pattern.test(text)) || [...text.matchAll(/(?<![a-z])(?=([a-z]{4}(?: [a-z]{4}){3})(?![a-z]))/gi)]
  // Google shows an app password as four groups of four letters. A sentence can hold four such words too, but they are words.
  .some(match => match[1].toLowerCase().split(' ').filter(word => FOUR_LETTER_WORDS.has(word)).length < 2);
const FOUR_LETTER_WORDS = new Set(('this that with from have what when will your they them then than here were been some just only into over does step open page make take show name sign more most next last back down upon like want need help menu list text code copy mail send read find link left side says said tell told goes same such very much many each both even ever also once also know look used uses work done save turn keep kept give gave come came went long time part able else once type word line form user apps view edit icon blue dark test real free cost paid plan bots chat role join').split(' '));
