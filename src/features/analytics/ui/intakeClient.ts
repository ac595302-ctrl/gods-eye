import type {IntakeDetail,IntakeSource,IntakeUnit} from '../contracts/intake';
async function request<T>(path:string,body?:unknown,signal?:AbortSignal):Promise<T>{const response=await fetch('/api/analytics'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',headers:body===undefined?{}:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal});const value=await response.json();if(!response.ok)throw Error(value.error||'Source operation could not complete.');return value;}
export const intakeClient={
 profile:(id:string,signal:AbortSignal)=>request<{profile:import('../contracts/sourceProfile').SourceProfile}>('/sources/'+encodeURIComponent(id)+'/profile',undefined,signal),
 matches:(id:string,candidateId:string,signal?:AbortSignal)=>request<{matches:import('../../../shared/researchIdentity').ResearchIdentityMatch[]}>('/sources/'+encodeURIComponent(id)+'/matches/'+encodeURIComponent(candidateId),undefined,signal),
 fromLink:(body:unknown,signal?:AbortSignal)=>request<{source:IntakeSource;replayed:boolean}>('/sources/from-link',body,signal),
 list:(signal?:AbortSignal)=>request<{sources:IntakeSource[]}>('/sources',undefined,signal),
 detail:(id:string,signal?:AbortSignal)=>request<IntakeDetail>('/sources/'+encodeURIComponent(id),undefined,signal),
 units:(id:string,offset:number,signal?:AbortSignal)=>request<{units:IntakeUnit[]}>('/sources/'+encodeURIComponent(id)+'/units?offset='+offset,undefined,signal),
 create:(body:unknown,signal?:AbortSignal)=>request<{source:IntakeSource;replayed:boolean}>('/sources',body,signal),
 action:(id:string,action:string,body:unknown={})=>request<any>('/sources/'+encodeURIComponent(id)+'/'+action,body),
 preview:(id:string)=>request<IntakeDetail&{counts:Record<string,number>;identityImpact:{existing:number;new:number};expectedGraphRevision:number}>('/sources/'+encodeURIComponent(id)+'/preview'),
 unit:(id:string,unitId:string,signal?:AbortSignal)=>request<{unit:IntakeUnit}>('/sources/'+encodeURIComponent(id)+'/units/'+encodeURIComponent(unitId),undefined,signal),
};
