import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { timeOfDay } from './opencodeTurn';

/**
 * OpenCode's public list of models, kept by the app between its private servers.
 *
 * Each server started with an empty cache folder, and then used the list built into the program. That list is as old
 * as the program: on 20 Dec 2026 it offered models the provider had already ended, so no message was answered. The
 * servers now share one folder here. OpenCode renews the list in it when it starts, and its next start reads it.
 */
const LIST = join('opencode', 'models.json');
const ANSWERED = 'answered.json';
const ANSWERED_LIMIT = 20;
/** A model the provider refused as ended is offered last for this long; a limit with no stated end, for this long. */
const ENDED_MS = 60 * 60_000;
const LIMIT_MS = 10 * 60_000;
export interface ModelBlock { until: number; note: string }
const answeredSchema = z.array(z.string().max(300)).max(ANSWERED_LIMIT);

export class OpenCodeCatalogue {
  private answeredModels: string[] | undefined;
  private readonly blocks = new Map<string, ModelBlock>();
  /** `ownList`: the person's own OpenCode list, copied once so that the first start already has a current one. */
  constructor(readonly directory: string, private readonly ownList?: string) {}

  /** Makes the folder; returns when the list in it was written, or 0 when there is none yet. */
  async prepare(): Promise<number> {
    await mkdir(join(this.directory, 'opencode'), { recursive: true, mode: 0o700 });
    const written = await this.written();
    if (written || !this.ownList) return written;
    await copyFile(this.ownList, join(this.directory, LIST)).catch(() => undefined);
    return this.written();
  }
  async written(): Promise<number> {
    const file = await stat(join(this.directory, LIST)).catch(() => null);
    return file && file.size > 2 ? file.mtimeMs : 0;
  }

  /** Models that answered in this app, the latest first: what a new chat starts on. */
  async answered(): Promise<readonly string[]> {
    if (!this.answeredModels) {
      let saved: string[] = [];
      try { saved = answeredSchema.parse(JSON.parse(await readFile(join(this.directory, ANSWERED), 'utf8'))); } catch { /* none saved yet */ }
      this.answeredModels ??= saved;
    }
    return this.answeredModels;
  }
  async markAnswered(model: string): Promise<void> {
    this.blocks.delete(model);
    const before = await this.answered();
    if (before[0] === model) return;
    this.answeredModels = [model, ...before.filter(id => id !== model)].slice(0, ANSWERED_LIMIT);
    await writeFile(join(this.directory, ANSWERED), JSON.stringify(this.answeredModels), { mode: 0o600 }).catch(() => undefined);
  }
  /** The provider has ended this model. */
  markEnded(model: string, now = Date.now()) { this.blocks.set(model, { until: now + ENDED_MS, note: 'Not offered now' }); }
  /** A limit with a stated end is the provider's count for all its free models; any other is this model's own. */
  markLimited(model: string, free: boolean, opensAt: number | undefined, now = Date.now()) {
    const until = opensAt && opensAt > now ? opensAt : now + LIMIT_MS;
    this.blocks.set(free && opensAt ? freeModels(model) : model, { until, note: opensAt ? `Limit reached until ${timeOfDay(until, now)}` : 'Limit reached' });
  }
  block(model: string, free: boolean, now = Date.now()): ModelBlock | undefined {
    return [this.blocks.get(model), free ? this.blocks.get(freeModels(model)) : undefined].find(block => block && block.until > now);
  }
}
const freeModels = (model: string) => `${model.slice(0, model.indexOf('/'))}/*free`;
