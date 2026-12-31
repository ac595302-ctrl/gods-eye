import type {Express,RequestHandler} from 'express';
import type {EvidenceWatchRuntime} from './evidenceWatchRuntime';
export function registerEvidenceWatchRoutes(app:Express,runtime:EvidenceWatchRuntime,read:RequestHandler,mutate:RequestHandler){
 const operator:RequestHandler=(req,res,next)=>{res.setHeader('Cache-Control','no-store');if(/^Bearer gek_v1\./i.test(req.get('authorization')||''))return void res.status(403).json({error:'Evidence watches require the local operator.'});next();};
 const safe=(work:RequestHandler):RequestHandler=>(req,res,next)=>{try{work(req,res,next);}catch(e){res.status(400).json({error:e instanceof Error?e.message:'Evidence watch unavailable.'});}};
 app.get('/api/investigations/evidence-watches',read,operator,safe((_req,res)=>{res.json({watches:runtime.list()});}));
 const base='/api/investigations/:id/evidence-watch';
 app.get(base,read,operator,safe((req,res)=>{res.json({watch:runtime.get(String(req.params.id))});}));
 app.post(base,mutate,operator,safe((req,res)=>{res.json({watch:runtime.create(String(req.params.id),req.body)});}));
 app.post(base+'/stop',mutate,operator,safe((req,res)=>{res.json({watch:runtime.stop(String(req.params.id))});}));
 app.delete(base,mutate,operator,safe((req,res)=>{res.json({watch:runtime.stop(String(req.params.id),true)});}));
}
