import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod';
import { encryptLocalSecret, decryptLocalSecret } from '../../../../platform/workspace/server/workspaceStore';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import { researchPreferencesSchema, type ResearchPreferences } from '../../../../shared/researchControls';

export const researchWorkspaceId = z.union([z.literal('default'), z.string().uuid()]);
const stateSchema = z.record(z.string(), researchPreferencesSchema);
const envelopeSchema = z.object({ schema: z.literal('gods-eye.research-preferences.v1'), ciphertext: z.string(), iv: z.string(), tag: z.string() }).strict();
export class ResearchPreferencesStore {
  constructor(private readonly file = godsEyeDataPath('research-preferences.json')) {}
  private read(): Record<string, ResearchPreferences> {
    if (!fs.existsSync(this.file)) return {};
    const stat = fs.lstatSync(this.file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1_048_576) throw new Error('Invalid research preferences storage');
    const envelope = envelopeSchema.parse(JSON.parse(fs.readFileSync(this.file, 'utf8')));
    return stateSchema.parse(JSON.parse(decryptLocalSecret(envelope, 'research-preferences-v1')));
  }
  get(workspace = 'default'): ResearchPreferences {
    researchWorkspaceId.parse(workspace);
    return this.read()[workspace] ?? { text: '', enabled: false };
  }
  set(workspace: string, input: unknown): ResearchPreferences {
    researchWorkspaceId.parse(workspace);
    const value = researchPreferencesSchema.parse(input), state = this.read();
    if (!Object.hasOwn(state, workspace) && Object.keys(state).length >= 101) throw new Error('Research preferences capacity reached');
    state[workspace] = value;
    const encrypted = encryptLocalSecret(JSON.stringify(state), 'research-preferences-v1');
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = `${this.file}.${crypto.randomUUID()}.tmp`;
    try { fs.writeFileSync(temp, JSON.stringify({ schema: 'gods-eye.research-preferences.v1', ...encrypted }), { mode: 0o600, flag: 'wx' }); fs.renameSync(temp, this.file); }
    finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
    return value;
  }
}
