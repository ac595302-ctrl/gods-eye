import type { StudioReport } from '../contracts/report';
import { isMapReport, hasGraphReport, requireIndependentContext } from '../contracts/reportScope';
import {investigationReportSchema,investigationReportText} from '../../../shared/investigationReport';
import {researchHandoffSelection} from '../../../shared/universalHandoff';
import type { ChatTurn } from '../../ask-ai/ui/research/ResearchPanel';

/** Keep final messages/media; never save reasoning or transient progress as a report. */
export function completeReportAnswer(turn: Pick<ChatTurn, 'answer' | 'messages'>) {
  const texts = [turn.answer, ...(turn.messages || [])
    .filter(message => message.kind === 'assistant' && message.phase !== 'commentary' && message.state === 'completed')
    .map(message => message.text)].filter(Boolean);
  return [...new Set(texts)].filter(text => !texts.some(other => other !== text && other.includes(text))).join('\n\n');
}

const NAVIGATION_KEYS = new Set(['evidenceNavigation', 'returnTo', 'layout', 'tacticalLayout', 'windowId', 'route', 'initialRoute', 'source', 'title', 'reportId', 'legacyReportId', 'openedFrom', 'sourceWindow', 'featureContext', 'appContext']);

const savedRecordIds = (value: Record<string, unknown>) => Array.isArray(value.memoryRecordIds) ? value.memoryRecordIds.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(0, 60) : [];

/** Explicit context is split into complete bounded attachments, not silently sliced. */
export function prepareReportContext(incoming: unknown): { question: string; chunks: string[]; text?: string } | null {
  if (!incoming || typeof incoming !== 'object') return null;
  const value = incoming as Record<string, unknown>;
  if ('graphConsumer' in value || 'graphTicket' in value) return null;
  // Include Unified Files' content.data and retained data.content.data
  // envelopes. An unsupported report must never be split into plain files.
  for (const input of [value, value.report, value.data, value.context]) {
    requireIndependentContext(input, 'chat');
    if (input && typeof input === 'object' && 'content' in input) {
      const content = input.content;
      if (content && typeof content === 'object' && 'data' in content) requireIndependentContext(content.data, 'chat');
    }
  }
  // Where a window came from is not material for a report (opened from the sidebar it used to attach that as a file).
  if (Object.entries(value).every(([key, item]) => NAVIGATION_KEYS.has(key) || item === undefined || item === null || item === '')) return null;
  const question = typeof value.question === 'string' ? value.question : typeof value.prompt === 'string' ? value.prompt : '';
  const memorySelection=researchHandoffSelection(value.universalHandoff);
  if(memorySelection)return {question:'Create a source-backed report. '+question.slice(0,3800),chunks:[]};
  // Material that is a record in Memory is read there, so that the report can cite it and is kept like any other. As an attached file
  // it made the turn a private one, and the report stayed out of Memory.
  if (savedRecordIds(value).length) {
    const brief = typeof value.brief === 'string' ? value.brief : typeof value.answer === 'string' ? value.answer : '';
    return { question: 'Create a source-backed report. ' + question.slice(0, 3800), chunks: [], text: brief.slice(0, 2900) };
  }
  let serialized: string;
  try {
    const snapshot=value.investigationSnapshot===undefined?null:investigationReportSchema.parse(value.investigationSnapshot);
    const text = typeof value.answer === 'string' ? value.answer : typeof value.context === 'string' ? value.context : snapshot?'':JSON.stringify(value);
    serialized = `${snapshot?investigationReportText(snapshot)+'\n\n':''}${text}\n\nHistorical source receipts (not current-run citation IDs):\n${JSON.stringify(value.citations || [])}`;
  } catch { throw Error('This context could not be serialized. The original material has not been changed.'); }
  if (serialized.length > 440_000) throw Error('This context exceeds eight complete attachments. Export its source data and attach the relevant documents; nothing was silently truncated.');
  const chunks: string[] = [];
  for (let offset = 0; offset < serialized.length;) {
    let end = Math.min(serialized.length, offset + 55_000);
    if (end < serialized.length && /[\uD800-\uDBFF]/.test(serialized[end - 1])) end--;
    chunks.push(serialized.slice(offset, end)); offset = end;
  }
  return { question: 'Create a source-backed report. ' + question.slice(0, 3800), chunks };
}

// The menu translates revision and sources into the receiver's exact
// expectations. An incomplete map report cannot fall back to ID-only reads.
export function reportHandoffRecords(report?: StudioReport) {
  if (!report || hasGraphReport(report)) return [];
  const rows = new Map<string, string>();
  for (const item of report.citations) {
    if (item.provider === 'memory' && item.remoteId) rows.set(item.remoteId, item.title || 'Unified Memory record');
  }
  for (const { context } of report.investigationSnapshot?.investigation.annotations ?? []) {
    if (context?.kind === 'memory' && !rows.has(context.objectId)) rows.set(context.objectId, context.title);
  }
  const pins = report.mapEvidence?.parents;
  if (isMapReport(report) && (!pins || rows.size !== pins.length || pins.some(pin => !rows.has(pin.objectId)))) return [];
  return [...rows].slice(0, 60).map(([id, displayLabel]) => {
    const pin = pins?.find(item => item.objectId === id);
    return { id, displayLabel, ...(pin ? { revision: pin.revision, sources: pin.sources } : {}) };
  });
}

/** Explicit canonical selections, not titles or text similarity, authorize the
 * research tools to read the source records behind an incoming report. */
export function reportEvidenceRecordIds(incoming: unknown): string[] {
 const value=incoming&&typeof incoming==='object'?incoming as Record<string,any>:{};
 const snapshot=investigationReportSchema.safeParse(value.investigationSnapshot);
 const ids=snapshot.success?snapshot.data.investigation.annotations.flatMap(a=>a.context?.kind==='memory'?[a.context.objectId]:[]):[];
 const handoff=value.universalHandoff;
 if(handoff?.version===1&&Array.isArray(handoff.items))for(const item of handoff.items)if(typeof item?.objectId==='string')ids.push(item.objectId);
 ids.push(...savedRecordIds(value));
 const unique=[...new Set(ids)];
 if(unique.length>200)throw Error('This report references more than 200 Memory records. Narrow the source selection.');
 return unique;
}

/** Whether a launch brings something to write about, or only says where it came from. */
export function bringsMaterial(incoming: unknown): boolean {
  if (incoming && typeof incoming === 'object' && 'legacyReportId' in incoming) return false;
  try { return prepareReportContext(incoming) !== null; } catch { return true; }
}
