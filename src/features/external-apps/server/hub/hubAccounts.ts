import fs from 'node:fs';
import path from 'node:path';
import type { Sealer } from './hubStore';

/** The bot keys the person pasted for Discord, Telegram and Slack, sealed with the local vault key in one file. They are
 * never returned to a page, never logged and never put in a backup. Gmail's app password is kept with the other account
 * tokens (oauthTokenStore.ts), and Bluesky's with the local keys, where its tab already saves it. */
export type HubSecrets = { discord?: { token: string }; telegram?: { token: string }; slack?: { bot: string; app: string } };
export type HubSecretApp = keyof HubSecrets;

export class HubAccounts {
  private secrets: HubSecrets = {};
  readonly problem: string | null = null;
  constructor(private readonly file: string, private readonly sealer: Sealer) {
    if (!fs.existsSync(file)) return;
    try { this.secrets = JSON.parse(sealer.open(JSON.parse(fs.readFileSync(file, 'utf8')))) as HubSecrets; }
    catch { this.problem = 'The saved bot keys could not be opened. Connect the app again.'; }
  }
  get<App extends HubSecretApp>(app: App): HubSecrets[App] { return this.secrets[app]; }
  set<App extends HubSecretApp>(app: App, value: NonNullable<HubSecrets[App]>) { this.write({ ...this.secrets, [app]: value }); }
  remove(app: HubSecretApp) { const next = { ...this.secrets }; delete next[app]; this.write(next); }
  private write(next: HubSecrets) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temporary = `${this.file}.${process.pid}.partial`;
    fs.writeFileSync(temporary, JSON.stringify(this.sealer.seal(JSON.stringify(next))), { mode: 0o600 });
    fs.renameSync(temporary, this.file);
    this.secrets = next;
  }
}
