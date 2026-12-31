/**
 * A report's text as AI Assist reads and changes it: parts split at headings (levels 1 to 3) outside code fences, and the
 * fenced visuals (live datasets, market charts, interactive views) each part holds. Part 0 is the text before the first
 * heading. Changes name a part by its number in the text the preview was made from; a visual is never removed unless a
 * change says so, so rewriting a part keeps its visuals. Pure: the server and the report tab share it.
 */

export type ReportFence = { index: number; lang: string; code: string; start: number; end: number; part: number };
export type ReportPart = { n: number; level: number; heading: string; start: number; bodyStart: number; end: number };
export type ReportLayout = { lines: string[]; parts: ReportPart[]; fences: ReportFence[] };

const HEADING = /^ {0,3}(#{1,3})[ \t]+(.+?)[ \t]*#*[ \t]*$/;
const FENCE_OPEN = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*([\w-]*)/;

export function splitReport(answer: string): ReportLayout {
  const lines = answer.replace(/\r\n?/g, '\n').split('\n');
  const parts: ReportPart[] = [{ n: 0, level: 0, heading: '', start: 0, bodyStart: 0, end: lines.length }];
  const fences: ReportFence[] = [];
  let open: { mark: string; lang: string; start: number } | null = null;
  lines.forEach((line, at) => {
    if (open) {
      const close = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1][0] === open.mark[0] && close[1].length >= open.mark.length) {
        fences.push({ index: fences.length, lang: open.lang, code: lines.slice(open.start + 1, at).join('\n'), start: open.start, end: at, part: parts.length - 1 });
        open = null;
      }
      return;
    }
    const fence = FENCE_OPEN.exec(line);
    if (fence) { open = { mark: fence[1], lang: fence[2].toLowerCase(), start: at }; return; }
    const heading = HEADING.exec(line);
    if (heading) {
      parts[parts.length - 1].end = at;
      parts.push({ n: parts.length, level: heading[1].length, heading: heading[2].replace(/[*_`]/g, '').trim(), start: at, bodyStart: at + 1, end: lines.length });
    }
  });
  return { lines, parts, fences };
}

/** A visual's place in a part's text, as the model reads it. */
export const visualToken = (ref: string) => `[visual ${ref}]`;

export type ReportOperation =
  | { tool: 'revise_report_section'; section: number; heading?: string; text: string; tokens: Record<string, number> }
  | { tool: 'add_report_section'; afterSection?: number; heading: string; level: 1 | 2 | 3; body: string }
  | { tool: 'remove_report_section'; section: number }
  | { tool: 'insert_report_live_data'; afterSection?: number; fence: string; title: string }
  | { tool: 'remove_report_visual'; fence: number; label: string }
  /** A drawing (a godseye-scene program): in place of an earlier visual, or in a section after its first paragraph or at its end. */
  | { tool: 'insert_report_drawing'; replaces?: number; section?: number; at?: 'start' | 'end'; title: string; code: string };

const trimBlank = (lines: string[]) => { let a = 0, b = lines.length; while (a < b && !lines[a].trim()) a++; while (b > a && !lines[b - 1].trim()) b--; return lines.slice(a, b); };

/** The report text with these changes, each naming the parts and visuals of `answer`. */
export function applyReportOperations(answer: string, operations: readonly ReportOperation[]): string {
  const { lines, parts, fences } = splitReport(answer);
  const removedFences = new Set(operations.flatMap(op => op.tool === 'remove_report_visual' ? [op.fence] : []));
  const drawingLines = (code: string) => ['```godseye-scene', ...code.replace(/\r\n?/g, '\n').trim().split('\n'), '```'];
  const redrawn = new Map(operations.flatMap(op => op.tool === 'insert_report_drawing' && op.replaces !== undefined ? [[op.replaces, drawingLines(op.code)] as const] : []));
  const fenceLines = (fence: ReportFence) => redrawn.get(fence.index) ?? lines.slice(fence.start, fence.end + 1);
  type Built = { heading: string[]; body: string[]; removed: boolean; after: string[][] };
  const built: Built[] = parts.map(part => {
    const own = fences.filter(fence => fence.part === part.n);
    const body: string[] = [];
    for (let at = part.bodyStart; at < part.end; at++) {
      const fence = own.find(item => item.start === at);
      if (fence) { if (!removedFences.has(fence.index)) body.push(...fenceLines(fence)); at = fence.end; continue; }
      body.push(lines[at]);
    }
    return { heading: part.n === 0 ? [] : [lines[part.start]], body, removed: false, after: [] };
  });
  const endOf = (section: number | undefined) => section !== undefined && built[section] ? section : built.length - 1;
  for (const op of operations) {
    if (op.tool === 'revise_report_section') {
      const part = parts[op.section], target = built[op.section];
      if (!part || !target) continue;
      const own = fences.filter(fence => fence.part === part.n && !removedFences.has(fence.index));
      const used = new Set<number>();
      const body: string[] = [];
      for (const line of op.text.replace(/\r\n?/g, '\n').split('\n')) {
        const token = Object.entries(op.tokens).find(([text]) => line.trim() === text);
        if (token) {
          const fence = own.find(item => item.index === token[1]);
          if (fence && !used.has(fence.index)) { body.push(...fenceLines(fence)); used.add(fence.index); }
          continue;
        }
        // A visual token on a line with other words is not a place; the words stay, the token goes.
        body.push(Object.keys(op.tokens).reduce((text, token) => text.split(token).join(''), line));
      }
      for (const fence of own) if (!used.has(fence.index)) body.push('', ...fenceLines(fence));
      target.body = ['', ...trimBlank(body), ''];
      if (op.heading && part.n > 0) target.heading = [`${'#'.repeat(part.level)} ${op.heading.replace(/\s+/g, ' ').trim()}`];
    } else if (op.tool === 'add_report_section') {
      built[endOf(op.afterSection)].after.push([`${'#'.repeat(op.level)} ${op.heading.replace(/\s+/g, ' ').trim()}`, '', ...trimBlank(op.body.replace(/\r\n?/g, '\n').split('\n')), '']);
    } else if (op.tool === 'remove_report_section') {
      if (built[op.section] && op.section > 0) built[op.section].removed = true;
    } else if (op.tool === 'insert_report_live_data') {
      built[endOf(op.afterSection)].after.push(['```godseye-dataset', op.fence, '```', '']);
    }
  }
  // New drawings last: a rewritten section has its new text by now.
  for (const op of operations) {
    if (op.tool !== 'insert_report_drawing' || op.replaces !== undefined) continue;
    const target = built[endOf(op.section)], first = target.body.findIndex(line => line.trim());
    let at = target.body.length;
    if (op.at === 'start' && first >= 0 && !FENCE_OPEN.test(target.body[first])) { const gap = target.body.findIndex((line, index) => index > first && !line.trim()); if (gap > 0) at = gap; }
    target.body.splice(at, 0, '', ...drawingLines(op.code), '');
  }
  const out: string[] = [];
  for (const part of built) {
    if (!part.removed) out.push(...part.heading, ...part.body);
    for (const added of part.after) out.push('', ...added);
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

/** A short hash of a report's text: a preview made from one text is never applied to another. */
export function reportTextHash(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  return `${text.length.toString(36)}-${(hash >>> 0).toString(36)}`;
}

/** A report's headings: what AI Assist sees of a report it does not read (at most 40). */
export function reportOutline(answer: string): string[] {
  return splitReport(answer).parts.filter(part => part.n > 0).map(part => part.heading).slice(0, 40);
}
