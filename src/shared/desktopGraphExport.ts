import type {GraphHandoffRequest,ResolvedGraphHandoff,GraphConsumer,GraphRecord,GraphRelation} from './graphHandoff';
export const graphExtensions={json:'json',csv:'zip',graphml:'graphml',xlsx:'xlsx',png:'png',svg:'svg',html:'html',pdf:'pdf'} as const;
export type NativeGraphFormat=keyof typeof graphExtensions;
export type NativeGraphTarget={kind:'export';format:NativeGraphFormat};
export type NativeGraphPreview={
  receipt:string;expiresAt:number;target:NativeGraphTarget;scope:GraphHandoffRequest['scope'];origin:GraphHandoffRequest['origin'];
  records:(Pick<GraphRecord,'revision'|'kind'|'subtype'|'title'|'reviewStatus'|'epistemicClass'>&{id:string;operator:boolean})[];
  relationships:(Omit<GraphRelation,'relationId'|'sourceObjectId'|'targetObjectId'|'sourceIds'|'originals'>&
    {id:string;sourceId:string;targetId:string})[];
  sourceMemberships:number;originalDigests:number;sensitivity:'public'|'internal';figure?:'included'|'omitted-bounded';
};
type Blocked={state:'blocked';reason:'policy'|'stale'|'unavailable'|'limit'|'integrity'|'failed'};
export interface DesktopGraphExport {
  prepare(requestId:string,selection:GraphHandoffRequest,target:NativeGraphTarget):Promise<{state:'ready';preview:NativeGraphPreview}|Blocked>;
  showOnce?(requestId:string,selection:GraphHandoffRequest,consumer:GraphConsumer):Promise<
    {state:'session';expires:number;verifier:GraphHandoffRequest;policy:string}|Blocked|{state:'cancelled'}>;
  readView?(requestId:string):Promise<{state:'view';graph:ResolvedGraphHandoff}|Blocked|{state:'cancelled'}>;
  onViewClosed?(requestId:string,callback:()=>void):()=>void;
  save(requestId:string,receipt:string):Promise<{state:'completed';result:'file-saved'}|{state:'cancelled'}|{state:'unknown'}|Blocked>;
  cancel(requestId:string):void;
}
declare global {interface Window {desktopGraphExport?:DesktopGraphExport}}
