import type {IntelWorkflow} from '../../../shared/intelWorkflow';
import type {ResearchProgress} from '../../../shared/researchProgress';
import type {ResearchTrace} from '../../../shared/externalResearch';

type Role=IntelWorkflow['nodes'][number]['role'];
export type RoleActivity={label:string;running:boolean;latest?:string;failed:number};
const isSearch=(trace:ResearchTrace)=>/search/.test(trace.tool)&&!/^(?:Open page|Find in page)/.test(trace.summary);
const isRead=(trace:ResearchTrace)=>/read|media/.test(trace.tool)||/^(?:Open page|Find in page)/.test(trace.summary);
const isData=(trace:ResearchTrace)=>/market|quote|history|strategy|analytics|calculate/.test(trace.tool);
const isGraph=(trace:ResearchTrace)=>/^(neural_|unified_memory|investigation_)/.test(trace.tool);
const RELATED:Partial<Record<Role,{matches(trace:ResearchTrace):boolean;one:string;many:string}>>={
 'discovery-search-scout':{matches:isSearch,one:'search',many:'searches'},
 'source-evidence-verifier':{matches:trace=>isRead(trace)&&!isGraph(trace)&&!isData(trace),one:'source read',many:'sources read'},
 'data-document-analyst':{matches:isData,one:'data read',many:'data reads'},
 'entity-relationship-mapper':{matches:isGraph,one:'map read',many:'map reads'},
};

/** Roles are instructions, so the engine doesn't report per-role steps. This only says which steps of
 * the latest run were the kind this role describes. It is matched by tool type, and never claims the
 * role ran. Roles with no matching tool show nothing rather than a guess. */
export function relatedRoleActivity(role:Role,traces:ResearchTrace[],phase?:ResearchProgress['phase']):RoleActivity|null{
 if(role==='synthesis-deliverable-compiler')return phase==='responding'?{label:'Writing the answer',running:true,failed:0}:null;
 const related=RELATED[role];
 if(!related)return null;
 const matched=traces.filter(related.matches);
 if(!matched.length)return null;
 return {label:`${matched.length} ${matched.length===1?related.one:related.many}`,running:matched.some(trace=>trace.state==='running'),latest:matched.at(-1)!.summary,failed:matched.filter(trace=>trace.state==='failed').length};
}
