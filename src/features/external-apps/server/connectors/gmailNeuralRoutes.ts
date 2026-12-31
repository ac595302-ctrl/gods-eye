import { gmailMailboxKey } from './drivers/gmail/gmailConnection';
import type { Express } from 'express';
import type { registerGmailMapRoutes } from './gmailMapRoutes';
import { connectorEvidenceIdentityMatches } from './connectorEvidenceService';
import { normalizeMemoryProvenance } from '../../../../shared/memoryProvenance';
import { normalizedViewTopics } from '../../../../shared/worldView';

/** An explicit, local-only projection; never admits private messages to the public graph. */
export function registerGmailNeuralRoutes(app: Express, deps: Parameters<typeof registerGmailMapRoutes>[1]) {
  const connection = (req: unknown) => {
    deps.gateway.assertOperator(req);
    if (!deps.store.isCapabilityEnabled('gmail', 'gmail.read')) throw Object.assign(Error('Gmail reads are disabled.'), {statusCode:403});
    const current=deps.gateway.getProviderConnection(req,'gmail');
    if (!current) throw Object.assign(Error('Connect Gmail to inspect its saved evidence.'),{statusCode:401});
    if (!current.scopes.some(scope=>['https://www.googleapis.com/auth/gmail.readonly','https://www.googleapis.com/auth/gmail.modify','https://mail.google.com/'].includes(scope))) throw Object.assign(Error('Gmail read scope is unavailable.'),{statusCode:403});
    return current;
  };
  const eligible = (current:{accountId:string;generation:string}, grant:{sourceId:string;messageId:string;contentRevision:string;evidenceGeneration?:number}) => {
    const source=deps.source(grant.sourceId), metadata=source?.metadata as any;
    const days=metadata?.policyEnvelope?.retention==='30_days'?30:metadata?.policyEnvelope?.retention==='1_year'?365:0;
    const created=Date.parse((source as any)?.createdAt || '');
    if (!source || !days || !Number.isFinite(created) || created+days*86400_000<=Date.now()
      || source.deletedAt || (source as any).quarantineStatus!=='clear' || source.originClass!=='raw_observation' || source.projectionPolicy!=='observations_only'
      || metadata.connectorEvidence?.contentRevision!==grant.contentRevision
      || (grant.evidenceGeneration!==undefined && grant.evidenceGeneration!==metadata.worldMemoryDelivery?.generation)
      || !connectorEvidenceIdentityMatches(deps.key,source,{connectorId:'gmail',accountId:current.accountId,connectionGeneration:current.generation,remoteId:grant.messageId})) return null;
    return {source,expiresAt:new Date(created+days*86400_000).toISOString(),generation:metadata.worldMemoryDelivery?.generation};
  };
  const fail=(res:any,error:any)=>res.status(error.statusCode||400).json({error:error.message||'Saved Gmail evidence is unavailable.'});
  app.get('/api/connectors/gmail/neural',deps.guardRead,(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    try {
      const current=connection(req); deps.store.retireGmailNeuralGrants(current.accountId,current.generation);
      if(req.query.provenance && (typeof req.query.provenance!=='string'||req.query.provenance.length>3000))throw Error('Source criteria exceed the local preview limit.');
      const filter=normalizeMemoryProvenance(req.query.provenance?JSON.parse(String(req.query.provenance)):undefined);
      if(filter?.publishers?.length||filter?.publishedFrom||filter?.publishedTo)throw Error('Publisher and publication-date filters do not apply to saved Gmail references. Clear those criteria first.');
      const after=typeof req.query.after==='string'&&req.query.after.length<=200?req.query.after:'';
      const rows=deps.store.listGmailNeuralGrants(current.accountId,current.generation,after);
      const records=rows.slice(0,100).filter(grant=>eligible(current,grant)&&Date.parse(grant.expiresAt)>Date.now()
        && (!filter?.app||filter.app==='connector-evidence')&&(!filter?.apps||filter.apps.includes('connector-evidence'))&&(!filter?.connector||filter.connector==='gmail')
        && (!filter?.kind||filter.kind==='app_data')&&(!filter?.sourceId||filter.sourceId===grant.sourceId)
        && (!filter?.topic||grant.topics.includes(filter.topic.toLowerCase().replace(/^#/,'')))
        && (!filter?.topics?.length||filter.topics.some(topic=>grant.topics.includes(topic.toLowerCase().replace(/^#/,''))))
        && (!filter?.containsAll?.length||filter.containsAll.every(term=>grant.label.toLowerCase().includes(term.toLowerCase())))
        && (!filter?.excludes?.length||filter.excludes.every(term=>!grant.label.toLowerCase().includes(term.toLowerCase())))
        && (!filter?.query||grant.label.toLowerCase().includes(filter.query.toLowerCase())))
        .map(({messageId,evidenceGeneration,expiresAt,...grant})=>({...grant,sourceApp:'connector-evidence',sourceKind:'app_data',modelProcessing:'prohibited',exportPolicy:'prohibited'}));
      res.json({records,next:rows.length>100?rows[99].sourceId:null,modelProcessing:'prohibited',exportPolicy:'prohibited'});
    }catch(error){fail(res,error);}
  });
  app.post('/api/connectors/gmail/neural',deps.guardMutation,(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    try {
      const current=connection(req),input=req.body,keys=['sourceId','messageId','contentRevision','label','topics','confirmed'];
      if (!input||Object.keys(input).length!==keys.length||Object.keys(input).some(key=>!keys.includes(key))||input.confirmed!==true
        || typeof input.sourceId!=='string'||input.sourceId.length>200||typeof input.messageId!=='string'||!/^[A-Za-z0-9_-]{1,160}$/.test(input.messageId)
        || typeof input.contentRevision!=='string'||input.contentRevision.length>200||typeof input.label!=='string'||!input.label.trim()||input.label.length>300
        || !Array.isArray(input.topics)||input.topics.length>32||input.topics.some((v:unknown)=>typeof v!=='string'||v.length>64)) throw Error('Review this saved message and explicitly confirm local Neural Map access.');
      const proof=eligible(current,input);
      if (!proof||!Number.isSafeInteger(proof.generation)||proof.generation<0) throw Object.assign(Error('Save and review the current message again before granting access.'),{statusCode:409});
      deps.store.setGmailNeuralGrant(current.accountId,current.generation,{sourceId:input.sourceId,messageId:input.messageId,contentRevision:input.contentRevision,label:input.label.trim(),topics:normalizedViewTopics(input.topics),evidenceGeneration:proof.generation,expiresAt:proof.expiresAt,grantedAt:new Date().toISOString()});
      res.status(201).json({granted:true,modelProcessing:'prohibited',exportPolicy:'prohibited'});
    }catch(error){fail(res,error);}
  });
  app.get('/api/connectors/gmail/neural/:sourceId/open',deps.guardRead,(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    try {
      const current=connection(req),id=req.params.sourceId;
      if (!id||id.length>200) throw Error('A bounded source ID is required.');
      // Seek this grant without decrypting unrelated messages.
      const grant=deps.store.getGmailNeuralGrant(current.accountId,current.generation,id);
      if (!grant||!eligible(current,grant)||Date.parse(grant.expiresAt)<=Date.now()) throw Object.assign(Error('This message grant is stale or revoked.'),{statusCode:409});
      res.json({messageId:grant.messageId,mailboxKey:gmailMailboxKey(current,deps.store.gmailReadRevision())});
    }catch(error){fail(res,error);}
  });
  app.delete('/api/connectors/gmail/neural/:sourceId',deps.guardMutation,(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    try { deps.gateway.assertOperator(req);if(!req.params.sourceId||req.params.sourceId.length>200)throw Error('A bounded source ID is required.');deps.store.revokeLocalGmailNeuralGrant(req.params.sourceId);res.json({revoked:true}); }
    catch(error){fail(res,error);}
  });
}
