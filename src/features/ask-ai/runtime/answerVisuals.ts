import { SCENE_CODE_BYTES } from '../../../shared/researchScene';
export interface AnswerVisual { id: string; kind: 'image' | 'artifact'; language?: string; content: string; caption: string; quote: string }
export function answerSceneCode(answer:string,messages?:readonly {kind:string;phase?:string;text:string}[]){
  for(const text of [answer,...(messages||[]).filter(message=>message.kind==='assistant'&&message.phase!=='commentary').map(message=>message.text)]){
    const scene=splitAnswerVisuals(scenePresentationText(text)).visuals.find(item=>item.language==='godseye-scene');
    if(scene)return scene.content;
  }
  return null;
}
/** Scene-view presentation only. Some native replies label a complete scene
 * body as JavaScript. Preserve every body byte and the original receipt;
 * recognize only the scene event/result envelope, never generic scripts.
 * This is routing, not certification: worker and markup limits still apply. */
export function scenePresentationText(text: string) {
  // A picture written as plain SVG is a drawing too: the reader asked for the picture, not for its code. It takes the
  // same way as a scene, with the same worker, sanitizer and limits.
  text = text.replace(/(^|\n)([ \t]*```)svg[ \t]*(\r?\n)\s*(<svg\b[\s\S]*?<\/svg>)\s*?(\r?\n[ \t]*```[ \t]*)(?=\r?\n|$)/gi, (whole, prefix, fence, newline, svg, end) => {
    const code = `return {state:{},html:${JSON.stringify(svg)}}`;
    return new TextEncoder().encode(code).length > SCENE_CODE_BYTES ? whole : prefix + fence + 'godseye-scene' + newline + code + end;
  });
  if (/^\s*```godseye-scene\b/m.test(text)) return text;
  return text.replace(/(^|\n)([ \t]*```)(?:javascript|js)([ \t]*\r?\n)([\s\S]*?)(\r?\n[ \t]*```[ \t]*)(?=\r?\n|$)/g,
    (whole, prefix, fence, newline, code, end) => {
      const bodyEnvelope=/return\s*\{[^{}]*\bhtml\b[^{}]*\bstate\b[^{}]*\}\s*;?\s*$/.test(code);
      const functionEnvelope=/^\s*\(?\s*function\s*\(\s*data\s*,\s*state\s*,\s*event\s*\)\s*\{/.test(code)&&/\}\s*\)?\s*;?\s*$/.test(code)&&/return\s*\{\s*html\s*[, :][\s\S]*?\bstate\s*:/.test(code);
      if (new TextEncoder().encode(code).length > 16 * 1024 || !/data-scene-event\s*=/.test(code) || !(bodyEnvelope||functionEnvelope)) return whole;
      return prefix + fence + 'godseye-scene' + newline + code + end;
    });
}
/** Presentation only: original receipts and model output are never rewritten. */
export function splitAnswerVisuals(text: string) {
  const visuals: AnswerVisual[] = [];
  const stripped = text.replace(/(^|\n)\s*```([\w+-]*)\s*\n([\s\S]*?)\n\s*```|!\[([^\]\n]{1,300})\]\(([^\s<>]{1,4000})\)/g, (whole, prefix, language, code, caption, url, offset) => {
    // The expectations block is part of the reading flow (rendered in place), not a separate visual.
    if (language === 'godseye-expectations' || language === 'godseye-market' || language === 'godseye-dataset') return whole;
    const before = text.slice(0, offset).replace(/```[\s\S]*?```/g, '').trim();
    const quote = before.split(/\n\s*\n/).at(-1)?.slice(-600) || '';
    visuals.push({ id: 'visual-' + visuals.length, kind: url ? 'image' : 'artifact', language: url ? undefined : language || 'Code', content: url || code, caption: caption || (language === 'godseye-ui' ? 'Interactive view' : (language || 'Code') + ' artifact'), quote });
    return prefix || '';
  });
  return { text: stripped, visuals };
}
/** Streaming display only. Never mount the growing implementation of a visual
 * as chat DOM while its closing fence is still missing; receipts stay intact. */
export function workspaceAnswerText(original: string) {
  const complete=splitAnswerVisuals(original).text;
  const pending=/^\s*```(?:godseye-scene|godseye-ui|godseye-market|godseye-dataset|svg|html|javascript|js)\b[^\n]*(?:\n|$)/m.exec(complete);
  return {text:pending?complete.slice(0,pending.index).trimEnd():complete,preparingVisual:Boolean(pending)};
}
/** Retain closed visuals in reading order; hide only unfinished visual code. */
export function documentAnswerText(original: string) {
  let open: { index: number; visual: boolean } | null = null;
  const visual = /^(?:godseye-scene|godseye-ui|godseye-market|godseye-dataset|svg|html|javascript|js)$/;
  for (const match of original.matchAll(/^\s*```([\w+-]*)[^\S\r\n]*$/gm)) {
    if (open) { if (!match[1]) open = null; }
    else open = { index: match.index!, visual: visual.test(match[1]) };
  }
  return { text: open?.visual ? original.slice(0, open.index).trimEnd() : original, preparingVisual: Boolean(open?.visual) };
}
/** Presentation only: a late scene must not be buried behind a wall of prose.
 * Preserve every narrative/citation/code byte apart from surrounding spacing;
 * original message receipts are never edited. Earlier authored media wins. */
export function composeDocumentAnswer(text: string) {
  const scene = /(^|\n)[ \t]*```godseye-scene[ \t]*\r?\n[\s\S]*?\r?\n[ \t]*```[ \t]*(?=\r?\n|$)/.exec(text);
  if (!scene || scene.index < 700) return text;
  const before = text.slice(0, scene.index).trimEnd();
  if (/^\s*```|!\[[^\]]*\]\(/m.test(before)) return text;
  const sections = before.split(/\r?\n[ \t]*\r?\n/);
  const leadCount = /^#{1,3}\s/.test(sections[0]) ? 2 : 1;
  if (sections.length <= leadCount) return text;
  const lead = sections.slice(0, leadCount).join('\n\n');
  const remaining = sections.slice(leadCount).join('\n\n');
  return lead+'\n\n'+scene[0].trim()+'\n\n'+remaining+text.slice(scene.index+scene[0].length);
}
/** Hover/focus changes one answer block's style, never the owning feed/map state. */
export function focusAnswerQuote(turnId: string, quote?: string, from?: Node | null) {
  if (typeof document === 'undefined') return;
  const doc = from?.ownerDocument ?? document;
  doc.querySelectorAll('[data-visual-linked=true]').forEach(node => node.removeAttribute('data-visual-linked'));
  if (!quote) return;
  const turn = Array.from(doc.querySelectorAll<HTMLElement>('[data-research-turn]')).find(node => node.dataset.researchTurn === turnId);
  if (!turn) return;
  const plain = (text: string) => text.replace(/\[([^\]]+)\]\([^\s)]+\)/g,'$1').replace(/\[C\d+\]|[#*`]/g,'').replace(/\s+/g,' ').trim().toLowerCase();
  const needle = plain(quote).slice(0, 160);
  if (needle.length < 5) return;
  const block = Array.from(turn.querySelectorAll<HTMLElement>('[data-research-answer-block]')).find(node => { const clone = node.cloneNode(true) as HTMLElement; clone.querySelectorAll('.research-inline-citation').forEach(citation=>citation.remove()); return plain(clone.textContent || '').includes(needle); });
  block?.setAttribute('data-visual-linked', 'true');
}
