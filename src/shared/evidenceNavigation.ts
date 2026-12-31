import {z} from 'zod';
import {investigationContextSchema,investigationLaunch,type InvestigationContext} from './investigationContext';
import {sourceMetadataAnchor} from './worldMetadataAnchor';
import {retainedNewsPassageSchema} from './readerSource';
export const evidenceNavigationSchema=z.object({context:investigationContextSchema,objectId:z.string().min(1).max(180).optional(),passage:retainedNewsPassageSchema.optional(),location:z.object({lat:z.number().min(-90).max(90),lng:z.number().min(-180).max(180),basis:z.enum(['recorded','approximate'])}).strict().optional()}).strict();
export type EvidenceNavigation=z.infer<typeof evidenceNavigationSchema>;
export function evidenceNavigation(context:InvestigationContext,metadata?:unknown,objectId?:string):EvidenceNavigation{
 const anchor=sourceMetadataAnchor(metadata);return evidenceNavigationSchema.parse({context,...(objectId?{objectId}:context.kind==='memory'?{objectId:context.objectId}:{}),...(anchor.coordinate?{location:{...anchor.coordinate,basis:'recorded'}}:{})});
}
export function evidenceDestination(value:EvidenceNavigation,view:'source'|'graph'|'map'|'timeline'){
 const data={evidenceNavigation:value};
 if(view==='source'){if(value.context.kind==='memory')return{type:'database',title:'Unified Memory',data:{objectId:value.context.objectId,...data}};const target=investigationLaunch(value.context);return {...target,data:{...target.data,...data}};}
 if(view==='graph')return value.objectId?{type:'neural-map',title:'Neural Map',data:{...data,initialEntityId:value.objectId,initialEntityLabel:value.context.title,initialIncludeNeighbours:true}}:null;
 if(view==='map')return value.location?{type:'world-map',title:'World Map',data:{...data,focus:{...value.location,title:value.context.title}}}:null;
 return{type:'timeline',title:'Global Feed · Timeline',data};
}
