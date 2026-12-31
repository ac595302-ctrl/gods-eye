import type { ResearchCitation } from '../../../shared/externalResearch';
import { SCENE_CODE_BYTES, SCENE_HTML_BYTES, validateSceneResult, type SceneEvent, type SceneResult } from '../../../shared/researchScene';
import { sceneViewPreview, type ResearchView } from '../../../shared/researchView';
import { RESEARCH_COMPUTATION_FRAME_URL } from '../../../shared/researchRuntimePaths';
import {spatialEvidenceLayout} from '../../neural-map/runtime/spatialEvidenceLayout';

/** The program with its data. */
const SCENE_INPUT_BYTES = 64 * 1024;
/** The program draws for the width it gets, so it runs again when its column changes (25 Dec 2026: one drawing for all
 * widths had 6 px words in a narrow column). */
export const usesSceneWidth = (code: string) => /\bdata\s*\.\s*width\b|\{[^{}]*\bwidth\b[^{}]*\}\s*=\s*data\b/.test(code);
/** One bounded computation per interaction or new width; nothing runs between them. */
export interface SceneAssets { worldLandPaths?: readonly string[];worldReliefDataUrl?:string|null }
export function sceneProgramSource(code: string, citations: ResearchCitation[], surface: string, state: Record<string, unknown>, event: SceneEvent | null, assets?: SceneAssets | null, view?: ResearchView, width = 760) {
  if (new TextEncoder().encode(code).length > SCENE_CODE_BYTES) throw Error('Scene code exceeds 32 KB.');
  const references = new Set([...code.matchAll(/\b(C\d+)\b/g)].map(match=>match[1]));
  const ordered = [...citations].sort((a,b)=>Number(references.has(b.id))-Number(references.has(a.id))).slice(0,40);
  const data = { surface: surface.slice(0, 80), width: Math.round(Math.max(280, Math.min(1600, width))), labelsTruncated: false, feedReadCitationIds: view?.surface==='feed'?(view.stories||[]).filter(story=>['publisher_page_excerpt','feed_excerpt_only_publisher_unavailable'].includes(story.coverage)&&/^C\d+$/.test(story.citationId)&&citations.some(citation=>citation.id===story.citationId)).map(story=>story.citationId):[], assets: { worldLand: !!assets?.worldLandPaths?.length,worldRelief:!!assets?.worldReliefDataUrl }, citations: ordered.map(item => ({ id: item.id, provider: item.provider, title: item.title.slice(0, 260), date: item.date?.slice(0, 40), author: item.author?.slice(0, 120), hasImage: Boolean(item.image) })) };
  // Metadata is a display preview, not source evidence. Preserve IDs and shrink
  // labels explicitly before ever dropping a scene because of multilingual titles.
  let labels = 260;
  while(new TextEncoder().encode(JSON.stringify(data)).length>6000 && labels>0){labels=Math.max(0,labels-20);data.citations=data.citations.map(item=>({...item,title:item.title.slice(0,labels),author:item.author?.slice(0,Math.min(labels,40))}));}
  data.labelsTruncated=labels<260;
  // Unused space inside the 64 KB input ceiling completes price arrays; a short
  // program need not lose its 260-point source series.
  const remaining=SCENE_INPUT_BYTES-new TextEncoder().encode(code+JSON.stringify(data)+JSON.stringify(state)+JSON.stringify(event)).length-700;
  const preview=sceneViewPreview(view,references,view?.marketHistory||view?.surface==='neural'?remaining:9000);
  // Models sometimes return the complete documented scene function rather
  // than its body. Both forms execute only inside the same isolated frame.
  const program=code.trim();
  const invocation=/^function(?:\s+[A-Za-z_$][\w$]*)?\s*\(/.test(program)
    ? `(${program.replace(/;\s*$/,'')})(data,state,event)`
    : `(()=>{\n${code}\n})()`;
  const source = `const data=${JSON.stringify({...data, view:preview,...(preview?.surface==='neural'?{neuralLayout:spatialEvidenceLayout(preview)}:{})})};const state=${JSON.stringify(state)};const event=${JSON.stringify(event)};const scene=${invocation};return {kind:'json',content:JSON.stringify(scene)};`;
  if (new TextEncoder().encode(source).length > SCENE_INPUT_BYTES) throw Error('Scene computation exceeds its bounded input budget.');
  return source;
}

export function executeSceneProgram(source: string, signal: AbortSignal): Promise<SceneResult> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const frame = document.createElement('iframe');
    frame.hidden = true; frame.title = 'Isolated scene computation';
    frame.sandbox.add('allow-scripts'); frame.referrerPolicy = 'no-referrer';
    let port: MessagePort | null = null, settled = false;
    const token = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); if (port) { try{port.postMessage({type:'stop',token});}catch{/* The isolated frame may already be gone. */}port.onmessage = null; port.close(); } frame.onload = null; frame.remove(); };
    const finish = (result?: SceneResult, error?: Error) => { if (settled) return; settled = true; cleanup(); if (result) resolve(result); else reject(error || Error('Scene computation failed.')); };
    const abort = () => finish(undefined, new DOMException('Scene computation stopped.', 'AbortError'));
    const timer = setTimeout(() => finish(undefined, Error('Scene computation exceeded 1.8 seconds and was stopped.')), 1800);
    signal.addEventListener('abort', abort, { once: true });
    frame.onload = () => {
      const channel = new MessageChannel(); port = channel.port1;
      port.onmessage = message => {
        const value = message.data;
        if (!value || value.token !== token) return;
        if (value.type === 'ready') { port?.postMessage({ type: 'run', token, code: source }); return; }
        if (value.type === 'error') { finish(undefined, Error(String(value.error || 'Scene computation failed.').slice(0, 300))); return; }
        if (value.type !== 'result' || value.output?.kind !== 'json' || typeof value.output.content !== 'string') return;
        if(value.output.content.length>SCENE_HTML_BYTES+32*1024){finish(undefined,Error('Scene output exceeded its transport budget.'));return;}
        try { const result = validateSceneResult(JSON.parse(value.output.content)); if (!result) throw Error('Invalid or oversized scene output.'); finish(result); }
        catch { finish(undefined, Error('Scene returned invalid or oversized markup/state.')); }
      };
      frame.contentWindow?.postMessage({ type: 'connect', token }, '*', [channel.port2]);
    };
    frame.src = RESEARCH_COMPUTATION_FRAME_URL; document.body.append(frame);
  });
}
