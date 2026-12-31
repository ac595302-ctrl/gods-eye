import React from 'react';
import { lazy } from '../../../../platform/lazyView';
import type { ResearchCitation } from '../../../../shared/externalResearch';
import ArtifactPreview from './ArtifactPreview';
import { researchOutputUrl } from '../../../../shared/researchOutputUrl';
import ResearchInlineImage from './ResearchInlineImage';
import ResearchImageGallery, { type GalleryPicture } from './ResearchImageGallery';
import { answerPictureRun } from './answerPictures';
import { generatedImageUrl } from '../../../../shared/generatedImageUrl';
const InteractiveResearchVisual=lazy(()=>import('./InteractiveResearchVisual'));
const ResearchMarketChart=lazy(()=>import('./ResearchMarketChart'));
const ResearchDatasetBlock=lazy(()=>import('./ResearchDatasetBlock'));
import { workspaceAnswerText, documentAnswerText, composeDocumentAnswer, splitAnswerVisuals, scenePresentationText } from '../../runtime/answerVisuals';
import InlineResearchScene from './InlineResearchScene';
import ResearchExpectations from './ResearchExpectations';
import type { ChatTurn } from './ResearchPanel';
import type { ResearchView } from '../../../../shared/researchView';
import ResearchSourceMedia, { citedFeedMedia } from './ResearchSourceMedia';
import { numberOfSource, sourceOfLink, useSourceNumbers } from './sourceNumbers';
import { foldSourceLines, SOURCE_MARK } from './answerLines';
import { plainLabel } from '../../runtime/plainLabel';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';

export type AnswerSceneContext = { turn: ChatTurn; active: boolean; onActivate(): void; largeCode?: string; onEnlarge?(code: string | null): void; fallback?: React.ReactNode; /** This text does not begin the page: its drawings open near the reader. */ later?: boolean; release?: boolean };
type Props = { displayOnly?:boolean; renderDocumentGraph?: (elementId:string) => React.ReactNode; renderDocumentScene?: (code: string, context?: AnswerSceneContext) => React.ReactNode; renderDocumentImage?: (url: string, alt: string, automatic: boolean) => React.ReactNode; text: string; citations: ResearchCitation[]; onOpenCitation: (citation: ResearchCitation) => void;automaticVisuals?:boolean; visualPlacement?: 'inline' | 'workspace' | 'document'; sceneContext?: AnswerSceneContext; sourceMedia?: ResearchView; /** The answer is still arriving: a drawing shows when it is whole, not its code. */ arriving?: boolean };

/** Escaped text, explicit public links and opt-in sanitized artifacts. No raw HTML execution. */
export default React.memo(function ResearchAnswer({ displayOnly=false, renderDocumentGraph, renderDocumentImage, renderDocumentScene, text: originalText, citations, onOpenCitation,automaticVisuals=true, visualPlacement='inline', sceneContext, sourceMedia, arriving = false }: Props) {
  originalText = sceneContext ? scenePresentationText(originalText) : originalText;
  const display = visualPlacement === 'workspace' ? workspaceAnswerText(originalText) : visualPlacement === 'document' ? documentAnswerText(originalText) : {text:originalText,preparingVisual:false};
  const text = visualPlacement === 'document' && sceneContext ? composeDocumentAnswer(display.text) : display.text;
  const byId = new Map(citations.map((citation) => [citation.id, citation]));
  // The numbers of the Sources list under the answer, so a marker or link here matches its card there.
  const numbers = useSourceNumbers();
  let imageCount = 0;
  let sceneCount = 0;
  const hasAuthoredMedia = /data-scene-media|!\[[^\]\n]+\]\(/.test(originalText);
  const usedMedia = new Set<string>();
  const withMedia = (block: React.ReactNode, prose: string) => {
    const media = !displayOnly && automaticVisuals && !hasAuthoredMedia ? citedFeedMedia(prose, citations, sourceMedia).filter(item => !usedMedia.has(item.image)).slice(0, Math.max(0, 3 - usedMedia.size)) : [];
    if (!media.length) return block;
    media.forEach(item => usedMedia.add(item.image));
    return <div key={blocks.length} className="research-illustrated-paragraph"><div>{block}</div><div className="research-context-media-group">{media.map(item => <ResearchSourceMedia key={item.image} {...item} onOpen={onOpenCitation} />)}</div></div>;
  };
  const isMark = (part?: string) => Boolean(part && (SOURCE_MARK.test(part) || /^\[C\d+\]$/.test(part) && byId.has(part.slice(1, -1))));
  const chip = (key: React.Key, shown: React.ReactNode, source: ResearchCitation) => <React.Fragment key={key}>{'\u2060'}<button type="button" className="research-inline-citation" aria-label={`Open source ${shown}: ${source.title}`} title={source.title} onClick={() => onOpenCitation(source)}>{shown}</button></React.Fragment>;
  // A number stays on the line of the words it belongs to: no space, and a word joiner, stand before it.
  const joined = (parts: string[]) => parts.map((part, index) => isMark(parts[index + 1]) ? part.replace(/\s+$/, '') : part);
  const inline = (value: string): React.ReactNode => joined(value.split(/(`[^`]+`|!?\[[^\]\n]{1,300}\]\([^\s<>]{1,4000}\)|\*\*[^*]+\*\*|\*[^*]+\*|\[C\d+\]|\uE000\d+\uE000)/g)).map((part, index) => {
    if (part.startsWith('`') && part.endsWith('`')) return <code key={index}>{part.slice(1, -1)}</code>;
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={index}>{inline(part.slice(2, -2))}</strong>;
    if (part.startsWith('*') && part.endsWith('*')) return <em key={index}>{inline(part.slice(1, -1))}</em>;
    const link = part.match(/^(!?)\[([^\]]+)\]\(([^\s<>]+)\)$/);
    if (link) {
      const url = generatedImageUrl(link[3])||researchOutputUrl(link[3]);
      if (!url && link[1] && renderDocumentImage) {
        const media = renderDocumentImage(link[3], link[2], imageCount < 12);
        if (media) { imageCount++; return <React.Fragment key={index}>{media}</React.Fragment>; }
      }
      if(displayOnly&&link[1])return <span key={index}>{link[2]} · Open its source to inspect this image.</span>;
      if (url && link[1]) {const receipt=citations.find(citation=>citation.image&&researchOutputUrl(citation.image)===url),sourceUrl=receipt?.url&&researchOutputUrl(receipt.url);return <ResearchInlineImage key={`${index}:${url}`} url={url} alt={link[2]} source={receipt&&sourceUrl?{url:sourceUrl,title:receipt.title}:undefined} automatic={imageCount++ < 12} />;}
      if(displayOnly&&url){const source=sourceOfLink(numbers,link[3]);return source?<React.Fragment key={index}>{link[2]}{chip('source',source.number,source.citation)}</React.Fragment>:<span key={index}>{link[2]}</span>;}
      if (url) {
        // A cited source has one control, its number; any other address stays a link.
        const source = sourceOfLink(numbers, link[3]);
        return source ? <React.Fragment key={index}>{link[2]}{chip('source', source.number, source.citation)}</React.Fragment> : <a key={index} href={url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">{link[2]}</a>;
      }
      return <React.Fragment key={index}>{part}</React.Fragment>;
    }
    const marked = part.match(SOURCE_MARK), folded = marked && numbers?.list[Number(marked[1]) - 1];
    if (marked) return folded ? chip(index, marked[1], folded) : null;
    const citation = /^\[C\d+\]$/.test(part) ? byId.get(part.slice(1, -1)) : undefined;
    const shown = citation && (numberOfSource(numbers, citation) ?? citation.id.slice(1));
    return citation ? chip(index, shown, citation) : <React.Fragment key={index}>{part}</React.Fragment>;
  });
  const lines = foldSourceLines(text.split(/\r?\n/), numbers);
  const blocks: React.ReactNode[] = [];
  let index = 0;
  const isBlock = (line: string) => /^\s*```|^#{1,3}\s+|^\s*(?:[-*]|\d+[.)])\s+/.test(line);
  while (index < lines.length) {
    if (!lines[index].trim()) { index++; continue; }
    if (index + 1 < lines.length && lines[index].includes('|') && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[index + 1])) {
      const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').slice(0, 12).map(cell => plainLabel(cell.trim()));
      const headings = cells(lines[index]); index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) rows.push(cells(lines[index++]));
      blocks.push(<div key={blocks.length} className="research-answer-table"><table><thead><tr>{headings.map((cell, column) => <th key={column}>{inline(cell)}</th>)}</tr></thead><tbody>{rows.map((row, line) => <tr key={line}>{headings.map((_cell, column) => <td key={column}>{inline(row[column] || '')}</td>)}</tr>)}</tbody></table></div>);
      continue;
    }
    const fence = lines[index].match(/^\s*```([\w+-]*)\s*$/);
    if (fence) {
      const code: string[] = [];
      index++;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) code.push(lines[index++]);
      if (index < lines.length) index++;
      if (arriving && ['godseye-scene', 'svg', 'godseye-ui', 'godseye-expectations'].includes(fence[1])) { if (fence[1] !== 'godseye-expectations') blocks.push(<p key={blocks.length} className="research-partial-label" role="status">Drawing…</p>); continue; }
      if(displayOnly&&['godseye-market','godseye-dataset'].includes(fence[1])){blocks.push(<p key={blocks.length}>Live data is available in its owning feature. Review the report’s sources.</p>);continue;}
      if (fence[1]==='godseye-market') { blocks.push(<React.Suspense key={blocks.length} fallback={<LoadingSkeleton label="Opening the chart" shape="chart" height={180} />}><ResearchMarketChart code={code.join('\n')}/></React.Suspense>); continue; }
      if (fence[1]==='godseye-graph-ref-v1') {
        blocks.push(<React.Fragment key={blocks.length}>{renderDocumentGraph?.(code.join('\n').trim()) ?? <p>Protected graph reference unavailable.</p>}</React.Fragment>);
        continue;
      }
      if (fence[1]==='godseye-dataset') { blocks.push(<React.Suspense key={blocks.length} fallback={<LoadingSkeleton label="Reading the live dataset" shape="table" height={160} />}><ResearchDatasetBlock code={code.join('\n')} citations={citations}/></React.Suspense>); continue; }
      if (fence[1]==='godseye-expectations') { blocks.push(<ResearchExpectations key={blocks.length} code={code.join('\n')} citations={citations} onOpenCitation={onOpenCitation}/>); continue; }
      if (fence[1] === 'godseye-scene' && renderDocumentScene) {
        const bound = renderDocumentScene(code.join('\n'), sceneContext);
        if (bound) { blocks.push(<React.Fragment key={blocks.length}>{bound}</React.Fragment>); continue; }
      }
      if(displayOnly&&fence[1]!=='godseye-ui'){blocks.push(<p key={blocks.length}>This interactive artifact requires its owning editor.</p>);continue;}
      blocks.push(fence[1]==='godseye-scene'?(sceneContext && sceneCount++ < 4 ? <InlineResearchScene key={blocks.length} code={code.join('\n')} {...sceneContext} later={sceneCount > 1 || sceneContext.later} quote={splitAnswerVisuals(text).visuals.find(item=>item.language==='godseye-scene'&&item.content===code.join('\n'))?.quote} onOpenCitation={onOpenCitation}/> : <details key={blocks.length} className="research-scene-code"><summary>{visualPlacement==='document'?'Code of this drawing':'A drawing. Open the expanded workspace to see it.'}</summary><ArtifactPreview language={fence[1]} code={code.join('\n')}/></details>):fence[1]==='godseye-ui'?<React.Suspense key={blocks.length} fallback={<p className="research-partial-label" role="status">Preparing interactive view…</p>}><InteractiveResearchVisual code={code.join('\n')} citations={citations} onOpenCitation={onOpenCitation} automatic={automaticVisuals}/></React.Suspense>:<ArtifactPreview key={blocks.length} language={fence[1] || 'Code'} code={code.join('\n')} />);
      continue;
    }
    const heading = lines[index].match(/^#{1,3}\s+(.+)$/);
    if (heading) { blocks.push(<h4 key={blocks.length}>{inline(plainLabel(heading[1]))}</h4>); index++; continue; }
    const list = lines[index].match(/^\s*([-*]|\d+[.)])\s+(.+)$/);
    if (list) {
      const ordered = /^\d/.test(list[1]);
      const items: React.ReactNode[] = [];
      while (index < lines.length) {
        const item = lines[index].match(/^\s*([-*]|\d+[.)])\s+(.+)$/);
        if (!item || /^\d/.test(item[1]) !== ordered) break;
        items.push(<li key={items.length}>{withMedia(<>{inline(plainLabel(item[2]))}</>, item[2])}</li>);
        index++;
      }
      blocks.push(ordered ? <ol key={blocks.length} start={Number.parseInt(list[1], 10)}>{items}</ol> : <ul key={blocks.length}>{items}</ul>);
      continue;
    }
    const run = displayOnly?undefined:answerPictureRun(lines, index);
    if (run && run.pictures.length > 1 && (!renderDocumentImage || run.pictures.every(p => generatedImageUrl(p.url) || researchOutputUrl(p.url)))) {
      const pictures = run.pictures.flatMap<GalleryPicture>(picture => {
        const url = generatedImageUrl(picture.url) || researchOutputUrl(picture.url), credit = picture.credit && researchOutputUrl(picture.credit.url);
        const receipt = citations.find(citation => citation.image && researchOutputUrl(citation.image) === url), cited = receipt?.url && researchOutputUrl(receipt.url);
        return url ? [{ url, alt: picture.alt, credit: picture.credit && credit ? { title: picture.credit.title, url: credit } : receipt && cited ? { title: receipt.title, url: cited } : undefined }] : [];
      });
      if (pictures.length > 1) {
        const automatic = imageCount < 12; imageCount += pictures.length;
        blocks.push(<ResearchImageGallery key={blocks.length} pictures={pictures} automatic={automatic}/>);
        index = run.end; continue;
      }
    }
    // One picture says whose it is in its own caption, as each picture of a gallery does.
    const lone = run?.pictures.length === 1 && run.pictures[0].credit ? run.pictures[0] : undefined;
    const loneUrl = lone && researchOutputUrl(lone.url), loneCredit = lone && researchOutputUrl(lone.credit!.url);
    if (lone && loneUrl && loneCredit) {
      blocks.push(<p key={blocks.length}><ResearchInlineImage key={loneUrl} url={loneUrl} alt={lone.alt} source={{ url: loneCredit, title: lone.credit!.title }} automatic={imageCount++ < 12} /></p>);
      index = run!.end; continue;
    }
    const paragraph = [lines[index++]];
    while (index < lines.length && lines[index].trim() && !isBlock(lines[index]) && !(index + 1 < lines.length && lines[index].includes('|') && /^\s*\|?\s*:?-{3,}/.test(lines[index + 1]))) paragraph.push(lines[index++]);
    const prose = paragraph.join(' ');
    // Numbers without words of their own stand under a table or a drawing: a word says what they are.
    const only = /^(?:\uE000\d+\uE000)+$/.test(prose.trim());
    blocks.push(withMedia(<p key={blocks.length} className={only ? 'research-source-line' : undefined}>{only && 'Sources'}{inline(prose)}</p>, prose));
  }
  return <div className="research-answer-markdown">{blocks.map((block, index) => React.isValidElement(block) ? React.cloneElement(block as React.ReactElement<Record<string, unknown>>, { 'data-research-answer-block': index }) : block)}{display.preparingVisual&&<small className="research-partial-label" role="status">Preparing the interactive visual…</small>}</div>;
});
