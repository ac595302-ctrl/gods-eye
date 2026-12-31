import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { ResearchEngineId } from '../../../../shared/externalResearch';
import { godsEyeDataPath } from '../../../../server/dataDirectory';

export interface EngineAccessSwitch { read(): boolean; write(enabled: boolean): void }

/** App preferences only. Native credentials and provider tokens are never read or written here. */
export function createEngineAccessStore(file = godsEyeDataPath('research-engine-access.json')) {
  const read = (): Record<ResearchEngineId, boolean> => {
    try {
      const bytes = fs.readFileSync(file);
      if (bytes.length > 1024) return { codex: false, opencode: false };
      const value: unknown = JSON.parse(bytes.toString('utf8'));
      if (!value || typeof value !== 'object' || Array.isArray(value)) return { codex: false, opencode: false };
      const flags = value as Record<string, unknown>;
      return { codex: flags.codex === true, opencode: flags.opencode === true };
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT'
        ? { codex: true, opencode: true } : { codex: false, opencode: false };
    }
  };
  return {
    forEngine(id: ResearchEngineId): EngineAccessSwitch {
      return {
        read: () => read()[id],
        write(enabled) {
          const next = { ...read(), [id]: enabled };
          fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
          const temporary = `${file}.${crypto.randomUUID()}.tmp`;
          try {
            fs.writeFileSync(temporary, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
            fs.renameSync(temporary, file);
          } finally {
            try { fs.unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
          }
        },
      };
    },
  };
}
