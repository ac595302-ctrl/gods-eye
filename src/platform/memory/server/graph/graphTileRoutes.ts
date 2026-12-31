import type {Express,RequestHandler} from 'express';
import type {MemoryGraphTiles} from './memoryGraphTiles';

/** Read routes for whole-Memory streaming. Reading the status starts a layout build or refresh when one is due
 * (local work, no model call); tiles never block on it and say which layout revision they come from. */
export function registerMemoryGraphTileRoutes(app:Express,read:RequestHandler,tiles:MemoryGraphTiles){
 const operatorOnly=(authorization:string|undefined)=>{if(/^Bearer gek_v1\./i.test(authorization||''))throw Object.assign(Error('The whole-Memory view requires the local operator.'),{statusCode:403});};
 const fail=(res:import('express').Response,error:unknown)=>{const status=(error as {statusCode?:number})?.statusCode||500;res.status(status).json({error:error instanceof Error?error.message:'The whole-Memory view is unavailable.'});};
 app.get('/api/world-memory/graph-tiles/status',read,(req,res)=>{
  try{operatorOnly(req.get('authorization'));res.setHeader('Cache-Control','no-store');
   // The refresh starts after this response: status never waits on the layout's first batch.
   const status=tiles.status();if(status.state==='empty'||status.state==='stale')setImmediate(()=>void tiles.ensure().catch(()=>{}));
   res.json({...tiles.status(),...(tiles.lastError?{error:tiles.lastError}:{})});}
  catch(error){fail(res,error);}
 });
 app.get('/api/world-memory/graph-tiles',read,(req,res)=>{
  try{operatorOnly(req.get('authorization'));res.setHeader('Cache-Control','no-store');
   const q=req.query;res.json(tiles.tile({mode:q.mode==='records'?'records':'cells',level:Number(q.level),x0:Number(q.x0),y0:Number(q.y0),x1:Number(q.x1),y1:Number(q.y1)}));}
  catch(error){fail(res,error);}
 });
}
