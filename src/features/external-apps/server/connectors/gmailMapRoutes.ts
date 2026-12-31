import type { Express, RequestHandler } from 'express';
import type { ConnectorStore } from './connectorStore';
import type { ConnectorGateway } from './gateway';
import type { ConnectorEvidenceSourceRecord } from './connectorEvidenceService';
import { connectorEvidenceIdentityMatches } from './connectorEvidenceService';
import { normalizedViewTopics, parseWorldCoordinate, type GmailMapPin } from '../../../../shared/worldView';

export function registerGmailMapRoutes(app: Express, deps: { store: ConnectorStore; gateway: ConnectorGateway; key: string | Uint8Array; guardRead: RequestHandler; guardMutation: RequestHandler; source(id: string): ConnectorEvidenceSourceRecord | null }) {
  const connection = (actor: unknown) => {
    if (!deps.store.isCapabilityEnabled('gmail','gmail.read')) throw Object.assign(new Error('Gmail reads are disabled.'), {statusCode:403});
    const current = deps.gateway.getProviderConnection(actor,'gmail');
    if (!current) throw Object.assign(new Error('Gmail is not connected.'), {statusCode:401});
    if(!current.scopes.some(scope=>['https://www.googleapis.com/auth/gmail.readonly','https://www.googleapis.com/auth/gmail.modify','https://mail.google.com/'].includes(scope)))throw Object.assign(new Error('Gmail read scope is unavailable.'),{statusCode:403});
    return current;
  };
  const validateSource = (current: {accountId:string;generation:string}, sourceId: string, messageId: string, revision: string) => {
    const source = deps.source(sourceId);
    if (!source || !connectorEvidenceIdentityMatches(deps.key,source,{connectorId:'gmail',accountId:current.accountId,connectionGeneration:current.generation,remoteId:messageId})
      || (source.metadata.connectorEvidence as any)?.contentRevision !== revision || (source as any).quarantineStatus!=='clear') return false;
    const policy = source.metadata.policyEnvelope as any;
    if (!['30_days','1_year'].includes(policy?.retention)) return false;
    // Retention continues to govern a projection even before lifecycle GC runs.
    const days = policy?.retention === '30_days' ? 30 : policy?.retention === '1_year' ? 365 : null;
    const createdAt = Date.parse((source as ConnectorEvidenceSourceRecord & {createdAt?:string}).createdAt||'');
    if (days !== null && (!Number.isFinite(createdAt) || Date.now()-createdAt > days*86400_000)) return false;
    return source.originClass==='raw_observation' && source.projectionPolicy==='observations_only';
  };
  const fail = (res: any,error: any) => res.status(error.statusCode || 400).json({error:error.message || 'Gmail map request failed.'});
  app.get('/api/connectors/gmail/map',deps.guardRead,(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    try {
      const current=connection(req);
      deps.store.retireGmailMapGrants(current.accountId,current.generation);
      const after=typeof req.query.after==='string' && req.query.after.length<=200 ? req.query.after : '';
      const rows=deps.store.listGmailMapGrants(current.accountId,current.generation,after,101);
      const visible=rows.slice(0,100).filter(pin=>validateSource(current,pin.sourceId,pin.messageId,pin.contentRevision)
        && Number.isFinite(Date.parse(pin.expiresAt))&&Date.parse(pin.expiresAt)>Date.now()
        && pin.evidenceGeneration===(deps.source(pin.sourceId)?.metadata.worldMemoryDelivery as any)?.generation).map(({messageId,evidenceGeneration,expiresAt,...pin})=>pin);
      res.json({pins:visible,next:rows.length>100?rows[99].sourceId:null,modelProcessing:'prohibited',connectionGeneration:current.generation});
    } catch(error){fail(res,error);}
  });
  app.post('/api/connectors/gmail/map',deps.guardMutation,(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    try {
      deps.gateway.assertOperator(req);
      const current=connection(req), input=req.body;
      const keys=['sourceId','messageId','contentRevision','label','location','topics','confirmed'];
      if (!input || Object.keys(input).length!==keys.length || Object.keys(input).some(key=>!keys.includes(key)) || input.confirmed!==true
        || typeof input.sourceId!=='string' || input.sourceId.length>200 || typeof input.messageId!=='string' || !/^[A-Za-z0-9_-]{1,160}$/.test(input.messageId)
        || typeof input.contentRevision!=='string' || input.contentRevision.length>200 || typeof input.label!=='string' || !input.label.trim() || input.label.length>300
        || !Array.isArray(input.topics) || input.topics.length>32 || input.topics.some((value:unknown)=>typeof value!=='string' || value.length>64)) throw new Error('Review a saved message, label, coordinates and topics before granting map access.');
      if (!validateSource(current,input.sourceId,input.messageId,input.contentRevision)) throw Object.assign(new Error('Saved evidence is stale, unavailable or belongs to another account. Save/review it again.'),{statusCode:409});
      const source=deps.source(input.sourceId)!;
      const evidenceGeneration=(source.metadata.worldMemoryDelivery as any)?.generation;
      if(!Number.isSafeInteger(evidenceGeneration)||evidenceGeneration<0)throw Object.assign(new Error('Save evidence again to bind its lifecycle generation.'),{statusCode:409});
      const expiresAt=new Date(Date.parse((source as any).createdAt)+((source.metadata.policyEnvelope as any).retention==='30_days'?30:365)*86400_000).toISOString();
      const pin:GmailMapPin & {messageId:string;evidenceGeneration:number;expiresAt:string}={sourceId:input.sourceId,messageId:input.messageId,contentRevision:input.contentRevision,label:input.label.trim(),location:parseWorldCoordinate(input.location?.lat,input.location?.lng),topics:normalizedViewTopics(input.topics),basis:'operator-selected',grantedAt:new Date().toISOString(),modelProcessing:'prohibited',evidenceGeneration,expiresAt};
      deps.store.setGmailMapGrant(current.accountId,current.generation,pin);
      res.status(201).json({sourceId:pin.sourceId,granted:true,modelProcessing:'prohibited'});
    } catch(error){fail(res,error);}
  });
  app.delete('/api/connectors/gmail/map/:sourceId',deps.guardMutation,(req,res)=>{
    try {
      deps.gateway.assertOperator(req);
      if(!req.params.sourceId || req.params.sourceId.length>200)throw new Error('A bounded source id is required.');
      deps.store.revokeLocalGmailMapGrant(req.params.sourceId);res.json({revoked:true});
    }
    catch(error){fail(res,error);}
  });
}
