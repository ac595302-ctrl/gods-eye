import express,{type Express,type Request,type RequestHandler,type Response} from 'express';
import {z} from 'zod';
import type {IntelRuntimeStore} from '../../../platform/memory/server/intelRuntimeStore';
import {TOOL_IDS,type ToolResult} from '../contracts/investigate';
import {domainProfile} from './domainProfile';
import {hostExposure} from './hostExposure';
import {comparePages,pageHistory} from './pageHistory';
import {siteRules,usableSites,usernameTrace} from './usernameTrace';
import {companyCheck} from './companyCheck';
import {walletTrace} from './walletTrace';
import {governmentSpending} from './governmentSpending';
import {nonprofitRecord} from './nonprofitRecord';
import {securityFlaw} from './securityFlaw';
import {aircraftRecord} from './aircraftRecord';
import {retainInvestigation} from './investigationMemory';
import {searchDirectory,toolDirectory} from './toolDirectory';
import {plainReason} from './toolFetch';
import {installedProxiedFeedCache} from '../../world-map/server/proxiedFeedCache';

/** Investigation tools, local operator only. A look-up runs only when asked; saving is a separate choice. */
const text=(max=400)=>z.string().trim().min(1).max(max);
export const saveSchema=z.object({tool:z.enum(TOOL_IDS),subject:text(),title:text(),summary:text(4000),retrievedAt:z.string().datetime(),sections:z.array(z.any()).max(30),sources:z.array(z.object({name:text(120),url:z.string().url().max(1000),retrievedAt:z.string().max(40)})).max(20),failed:z.array(z.object({source:text(120),reason:z.string().max(200)})).max(20),
 entities:z.array(z.object({key:text(),kind:z.enum(['domain','ip-address','organization','wallet','account','page','aircraft','vulnerability']),label:text(),detail:z.string().max(400).optional(),url:z.string().url().max(1000).optional()})).max(200),links:z.array(z.object({from:text(),to:text(),relation:z.enum(['linked_to','subsidiary_of','owns','located_at','reported_by']),text:text(1000),source:text(120)})).max(400),extra:z.any()}).strip();
export function registerInvestigateRoutes(app:Express,deps:{read:RequestHandler;mutate:RequestHandler;memory():IntelRuntimeStore}){
 const local:RequestHandler=(req,res,next)=>{res.setHeader('Cache-Control','no-store');if(/^Bearer gek_v1\./i.test(req.get('authorization')||''))return void res.status(403).json({error:'Investigation tools require the local operator.'});next();};
 const route=(work:(body:any,signal:AbortSignal,req:Request,res:Response)=>Promise<unknown>):RequestHandler=>(req,res)=>{
  const owner=new AbortController();
  res.once('close',()=>{if(!res.writableEnded)owner.abort(Error('Request closed.'));});
  void Promise.resolve().then(()=>work(req.body??{},owner.signal,req,res)).then(value=>{if(!res.headersSent&&!res.destroyed)res.json(value);}).catch(error=>{
   const invalid=error instanceof z.ZodError,message=invalid?'Check what you entered and try again.':Number(error?.statusCode)&&error instanceof Error?error.message:plainReason(error);
   if(owner.signal.aborted)return void res.end();
   // An answer sent line by line (Username) says why it stopped as its last line.
   if(res.headersSent)return void res.end(JSON.stringify({type:'error',error:message})+'\n');
   res.status(invalid?400:Number(error?.statusCode)||502).json({error:message});
  });
 };
 const post=(path:string,work:Parameters<typeof route>[0],limit='16kb')=>app.post(`/api/tools/investigate/${path}`,deps.mutate,local,express.json({limit}),route(work));
 post('domain',(body,signal)=>domainProfile(text().parse(body.subject),{visit:body.visit===true,signal}));
 post('host',(body,signal)=>hostExposure(text().parse(body.subject),{signal}));
 post('history',(body,signal)=>pageHistory(text(1500).parse(body.subject),{signal}));
 post('history/compare',(body,signal)=>comparePages({url:text(1500).parse(body.url),from:text(14).parse(body.from),to:text(14).parse(body.to)},{signal}));
 post('company',(body,signal)=>companyCheck({...(body.lei?{lei:text(20).parse(body.lei)}:{name:text(160).parse(body.subject)})},{signal}));
 post('wallet',(body,signal)=>walletTrace(text(100).parse(body.subject),{signal}));
 post('spending',(body,signal)=>governmentSpending(text(160).parse(body.subject),{signal}));
 post('nonprofit',(body,signal)=>nonprofitRecord(text(160).parse(body.subject),{signal}));
 post('flaw',(body,signal)=>securityFlaw(text(160).parse(body.subject),{signal}));
 post('aircraft',(body,signal)=>aircraftRecord(text(20).parse(body.subject),{signal,feedCache:installedProxiedFeedCache(app)||undefined}));
 app.get('/api/tools/investigate/username/categories',deps.read,local,route(async(_body,signal)=>{
  const sites=usableSites(await siteRules(signal)),counts=new Map<string,number>();
  for(const site of sites)counts.set(site.cat,(counts.get(site.cat)||0)+1);
  return {total:sites.length,categories:[...counts].sort((a,b)=>b[1]-a[1])};
 }));
 app.get('/api/tools/directory',deps.read,local,route(async(_body,_signal,req)=>{
  return searchDirectory(await toolDirectory(),{q:String(req.query.q||'').slice(0,160),category:String(req.query.category||'').slice(0,120)||undefined,free:req.query.free==='1',passive:req.query.passive==='1'});
 }));
 // Hundreds of sites: each page found is reported as it is found.
 post('username',async(body,signal,_req,res)=>{
  const subject=text(60).parse(body.subject),categories=z.array(text(40)).max(40).optional().parse(body.categories);
  let last=0;
  const write=(event:unknown)=>{if(signal.aborted||res.destroyed)return;if(!res.headersSent)res.setHeader('Content-Type','application/x-ndjson; charset=utf-8');res.write(JSON.stringify(event)+'\n');};
  const result=await usernameTrace(subject,{categories,signal,onProgress:(checked,total,hit)=>{if(hit||checked===total||Date.now()-last>250){last=Date.now();write({type:'progress',checked,total,...(hit?{hit}:{})});}}});
  write({type:'result',result});
  res.end();
 });
 post('save',async body=>retainInvestigation(deps.memory(),saveSchema.parse(body) as ToolResult),'4mb');
}
