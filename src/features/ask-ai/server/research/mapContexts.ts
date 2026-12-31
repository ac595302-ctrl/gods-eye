import crypto from 'node:crypto';
import { MAP_RESEARCH_MAX_BYTES, mapContextUploadSchema, type MapResearchSnapshot, type MapSituationPin } from '../../../../shared/mapResearch';

/** Operator-provided UI state is evidence, never a grant, instruction, or fetch URL. */
export class MapResearchContexts {
  private readonly entries = new Map<string, { snapshot: MapResearchSnapshot; situation?: MapSituationPin; expires: number }>();
  put(raw: unknown) {
    const upload = mapContextUploadSchema.parse(raw);
    if (Buffer.byteLength(JSON.stringify(upload)) > MAP_RESEARCH_MAX_BYTES) throw new Error('Map context exceeds the snapshot budget.');
    const { situation, ...snapshot } = upload;
    for (const [key, entry] of this.entries) if (entry.expires <= Date.now()) this.entries.delete(key);
    while (this.entries.size >= 4) this.entries.delete(this.entries.keys().next().value!);
    const id = crypto.randomUUID(); this.entries.set(id, { situation, snapshot: { ...snapshot, notices: [`Captured by host: ${new Date().toISOString()}`, ...snapshot.notices].slice(0,12) }, expires: Date.now() + 15 * 60_000 });
    return id;
  }
  get(id: string) { const entry = this.entries.get(id); if (!entry || entry.expires <= Date.now()) { this.entries.delete(id); return null; } return entry.snapshot; }
  /** A situation belongs only to the Send that captured it. A failed run needs a new selection. */
  forTurn(id: string) {
    const snapshot = this.get(id);
    if (!snapshot) return null;
    const situation = this.entries.get(id)?.situation;
    if (situation) this.remove(id);
    return { snapshot, situation };
  }
  remove(id: string) { this.entries.delete(id); }
}
