import { z } from 'zod';
export const RESEARCH_VIEW_STORY_LIMIT=30;
import {marketHistorySchema} from '../features/stock-desk/contracts/researchHistory';
import {mapPointSchema} from './mapResearch';

/** Display-only projection of authorized host reads. Never a memory write or a grant. */
export const researchViewSchema = z.object({
  version: z.literal(1), surface: z.enum(['neural', 'map','stock','feed','sports','intel']), revision: z.number().int().nonnegative().optional(),
  stories: z.array(z.object({id:z.string().min(1).max(256),citationId:z.string().max(256),title:z.string().max(400),publisher:z.string().max(200),date:z.string().max(100),excerpt:z.string().max(900),coverage:z.string().max(100),hasImage:z.boolean()}).strict()).max(RESEARCH_VIEW_STORY_LIMIT).optional(),
  quote:z.object({symbol:z.string().max(24),citationId:z.string().max(256),price:z.number().finite(),changePercent:z.number().finite(),volume:z.number().finite().optional(),open:z.number().finite().optional(),high:z.number().finite().optional(),low:z.number().finite().optional(),source:z.string().max(200),session:z.enum(['pre','regular','post','closed','continuous']).optional(),extended:z.object({session:z.enum(['pre','post']),price:z.number().finite(),change:z.number().finite(),changePct:z.number().finite(),at:z.number().finite().optional()}).strict().optional(),/** Research views saved before 24 Nov 2026 recorded whether the quote was delayed. */delayed:z.boolean().optional(),stale:z.boolean(),receivedAt:z.number().finite(),marketTimestamp:z.number().finite().optional()}).strict().optional(),
  marketHistory:marketHistorySchema.optional(),
  capturedAt: z.number().finite(), truncated: z.boolean(), note: z.string().max(600),
  nodes: z.array(z.object({ id: z.string().min(1).max(256), citationId: z.string().max(256),
    label: z.string().max(260), detail: z.string().max(700), status: z.string().max(100), kind: z.string().max(80),
  }).strict()).max(40),
  edges: z.array(z.object({ id: z.string().max(256), source: z.string().max(256), target: z.string().max(256),
    label: z.string().max(180), status: z.string().max(100),
  }).strict()).max(80),
  points: z.array(z.object({ id: z.string().max(256), citationId: z.string().max(256), title: z.string().max(400),
    lat: z.number().finite().min(-90).max(90), lng: z.number().finite().min(-180).max(180),
    layerId: z.string().max(120), summary: z.string().max(700).optional(), source: z.string().max(200).optional(),
    date: z.string().max(100).optional(), approximate: z.boolean().optional(), image: mapPointSchema.shape.image,
  }).strict()).max(80),
}).strict();
export type ResearchView = z.infer<typeof researchViewSchema>;

export function sceneViewPreview(view?: ResearchView, preferredCitationIds: ReadonlySet<string> = new Set(),availableBytes=9000) {
  if (!view) return null;
  const budget=Math.max(9000,Math.min(18000,Number.isFinite(availableBytes)?Math.floor(availableBytes):9000));
  // The isolated program receives display data, never connector secrets/URLs or full source documents.
  const structured=(node:ResearchView['nodes'][number])=>['sports_match','sports_event','sports_race','sports_entry','sports_session','roster_player'].includes(node.kind);
  const preview={ ...view, nodes: view.nodes.map(node => ({ ...node, detail: structured(node)?node.detail:node.detail.slice(0, 160) })),
    points: view.points.map(({image:_image,...point}) => ({ ...point, summary: point.summary?.slice(0, 220) })),
    ...(view.stories?{stories:view.stories.map(story=>({...story,excerpt:story.excerpt.slice(0,360)}))}:{}), };
  const bytes=()=>new TextEncoder().encode(JSON.stringify(preview)).length;
  // Shrink display prose before dropping structural evidence. In particular a large
  // node description must not erase every recorded edge, nor hide a cited image.
  for(const limit of [100,60,24,0]){
    if(bytes()<=budget)break;
    preview.truncated=true;
    preview.nodes=preview.nodes.map(node=>({...node,detail:structured(node)?node.detail:node.detail.slice(0,limit)}));
    preview.points=preview.points.map(point=>({...point,summary:point.summary?.slice(0,limit)}));
    if(preview.stories)preview.stories=preview.stories.map(story=>({...story,excerpt:story.excerpt.slice(0,limit)}));
  }
  if(bytes()>budget){
    const linked=new Set(preview.edges.flatMap(edge=>[edge.source,edge.target]));
    preview.nodes.sort((a,b)=>Number(preferredCitationIds.has(b.citationId))-Number(preferredCitationIds.has(a.citationId))||Number(linked.has(b.id))-Number(linked.has(a.id)));
    preview.stories?.sort((a,b)=>Number(preferredCitationIds.has(b.citationId))-Number(preferredCitationIds.has(a.citationId))||Number(b.coverage==='publisher_page_excerpt')-Number(a.coverage==='publisher_page_excerpt'));
    preview.points.sort((a,b)=>Number(preferredCitationIds.has(b.citationId))-Number(preferredCitationIds.has(a.citationId)));
  }
  while(bytes()>budget){
    preview.truncated=true;
    if(preview.stories?.length)preview.stories=preview.stories.slice(0,-1);
    else if(preview.marketHistory){delete preview.marketHistory;preview.note='Market history exceeds this display preview; narrow the research range. No truncated series is plotted.';}
    else if(preview.points.length)preview.points=preview.points.slice(0,-1);
    else if(preview.nodes.length>2){
      preview.nodes=preview.nodes.slice(0,-1);
      const ids=new Set(preview.nodes.map(node=>node.id));
      preview.edges=preview.edges.filter(edge=>ids.has(edge.source)&&ids.has(edge.target));
    }
    else if(preview.edges.length)preview.edges=preview.edges.slice(0,-1);
    else if(preview.nodes.length)preview.nodes=preview.nodes.slice(0,-1);
    else break;
  }
  const ids=new Set(preview.nodes.map(node=>node.id));preview.edges=preview.edges.filter(edge=>ids.has(edge.source)&&ids.has(edge.target));
  // Restore useful display prose for the retained subset. A noisy candidate page
  // must not leave the chosen evidence with empty descriptions or clipped titles.
  const originals=new Map(view.nodes.map(node=>[node.id,node]));
  for(const node of preview.nodes){if(structured(node))continue;const old=node.detail,full=originals.get(node.id)?.detail||'';for(const limit of preferredCitationIds.has(node.citationId)?[700,160,80]:[160,80]){node.detail=full.length>limit?full.slice(0,limit-1)+'…':full;if(bytes()<=budget)break;node.detail=old;}}
  const stories=new Map(view.stories?.map(story=>[story.id,story]));
  for(const story of preview.stories||[]){const old=story.excerpt,full=stories.get(story.id)?.excerpt||'';for(const limit of preferredCitationIds.has(story.citationId)?[900,360,160]:[360,160]){story.excerpt=full.length>limit?full.slice(0,limit-1)+'…':full;if(bytes()<=budget)break;story.excerpt=old;}}
  return preview;
}
