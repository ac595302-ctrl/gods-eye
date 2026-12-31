import type { Express, Request, RequestHandler, Response } from 'express';
import { raw } from 'express';
import { z } from 'zod';
import { INTEL_ROLE_IDS } from '../../../../shared/intelWorkflow';
import { intelRoleProfile } from './intelPromptCompiler';
import { ResearchError, ResearchService } from './researchService';
import { registerConversationRoutes, runWithConversation, runFeedWithConversation, type ResearchConversationPersistence } from './conversationRoutes';
import type { ResearchPreferencesStore } from './preferencesStore';
import { researchWorkspaceId } from './preferencesStore';
import { researchPreferencesSchema } from '../../../../shared/researchControls';
import { ATTACHMENT_LIMITS } from './attachments';
import { intelPluginChange } from './intelPluginAccess';
import type { ResearchPluginGateway } from './pluginGateway';
import { researchStreamWriter } from './streamWriter';
import type { PageMedia } from './mediaReader';
import {createHttpRequestLifetime} from '../../../../server/httpRequestLifetime';
import { SPEECH_WAVE_BYTES } from '../../../../platform/speech/shared/speech';
import { ResearchInlineImages } from './inlineImages';
import { prepareNative } from './nativePreparation';
import { SmallPictures } from '../../../../platform/media/server/smallPicture';
import { readerSummaryInput } from '../../../article-reader/server/readerSummary';
import {ReaderOwnerChanged} from '../../../article-reader/server/readerOwner';
import type { BackgroundReaderAnalysis } from '../../../article-reader/server/backgroundAnalysis';

const loginInput = z.object({ provider: z.string().min(1).max(100).optional(), method: z.number().int().min(0).max(32).optional(),
  code: z.string().max(2000).optional(), loginId: z.string().max(200).optional() }).strict();
function cancellation(req: Request, res: Response) {
  const controller = new AbortController();
  const abort = () => { if (!res.writableEnded) controller.abort(); };
  req.once('aborted', abort); res.once('close', abort);
  return { controller, dispose: () => { req.removeListener('aborted', abort); res.removeListener('close', abort); } };
}
function fail(res: Response, error: unknown) {
  if (res.headersSent || res.destroyed) return;
  if (error instanceof ResearchError) { res.status(error.status).json({ error: error.message, ...(error.code.startsWith('speech-') ? { code: error.code } : {}) }); return; }
  if (error instanceof z.ZodError) {
    // A refused request field is the sender's fault: name the field instead of a silent 500.
    const fields = [...new Set(error.issues.map(issue => issue.path.join('.') || 'request'))].slice(0, 4).join(', ');
    res.status(400).json({ error: `This request has a field the server cannot accept (${fields}).` });
    return;
  }
  console.error('[research] request failed:', error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 300) : 'unknown error');
  res.status(500).json({ error: 'Research request could not complete.' });
}
/** The page opened a recording or clip itself: the body is the file, then its sound (WAV), then its pictures; the header
 * gives their lengths and the duration. */
function splitPageMedia(body: Buffer, header?: string): { file: Buffer; media?: PageMedia } {
  if (!header) return { file: body };
  const parsed = z.object({ sound: z.number().int().min(0).max(SPEECH_WAVE_BYTES), frames: z.array(z.number().int().min(4).max(1024 * 1024)).max(6), seconds: z.number().positive().max(181) }).strict().safeParse((() => { try { return JSON.parse(header); } catch { return null; } })());
  const extra = parsed.success ? parsed.data.sound + parsed.data.frames.reduce((sum, bytes) => sum + bytes, 0) : 0;
  if (!parsed.success || extra >= body.length) throw new ResearchError('attachment_body', 'The recording did not arrive complete. Attach it again.');
  let at = body.length - extra;
  const next = (bytes: number) => body.subarray(at, at += bytes), file = body.subarray(0, at);
  return { file, media: { sound: parsed.data.sound ? next(parsed.data.sound) : null, frames: parsed.data.frames.map(next), seconds: parsed.data.seconds } };
}
import {registerNodeBuildRoute} from '../../../neural-map/server/nodeBuildRoute';

export function registerResearchRoutes(app: Express, deps: {
  service: ResearchService; readerAnalysis?: BackgroundReaderAnalysis; plugins?: ResearchPluginGateway; conversations?: ResearchConversationPersistence; preferences?: ResearchPreferencesStore; requireRead: RequestHandler; requireMutation: RequestHandler; assertOperator(actor: unknown): void;
}) {
  const operator: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    // A connector agent key never authorizes login or hosted operator research.
    if (String(req.headers.authorization || '').startsWith('Bearer gek_v1.')) { res.status(403).json({ error: 'Operator access required.' }); return; }
    try { deps.assertOperator(req); next(); } catch { res.status(403).json({ error: 'Operator access required.' }); }
  };
  if (deps.conversations) registerConversationRoutes(app, { store: deps.conversations, service: deps.service, read: deps.requireRead, mutate: deps.requireMutation, operator });
  const images = new ResearchInlineImages(), smallPictures = new SmallPictures();
  let preparing=false;
  deps.readerAnalysis?.setPreparationBusy(() => preparing);
  app.get('/api/connectors/research/reader-analysis/status', deps.requireRead, operator, (_req,res) => {
    if (!deps.readerAnalysis) { res.status(503).json({ error: 'Reader analysis is unavailable on this host.' }); return; }
    res.json(deps.readerAnalysis.status());
  });
  app.put('/api/connectors/research/reader-analysis/settings', deps.requireMutation, operator, async (req,res) => {
    try {
      if (!deps.readerAnalysis) throw Error('Reader analysis is unavailable on this host.');
      res.json(await deps.readerAnalysis.configure(req.body));
    } catch(error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid background analysis settings.' }); }
  });
  // Explicit enrichment of a selection (backlog item 4). Preview and progress are free reads.
  const selectionRevisions=(raw:unknown)=>{
    const revisions=(raw as {revisionIds?:unknown})?.revisionIds;
    if(!Array.isArray(revisions)||!revisions.length||revisions.length>60||revisions.some(id=>typeof id!=='string'||!id||id.length>180))throw Error('Choose 1 to 60 retained article revisions.');
    return revisions as string[];
  };
  for(const [action,run] of [
    ['preview',(owner:BackgroundReaderAnalysis,ids:string[])=>owner.selectionPreview(ids)],
    ['start',(owner:BackgroundReaderAnalysis,ids:string[])=>owner.selectionStart(ids)],
    ['progress',(owner:BackgroundReaderAnalysis,ids:string[])=>owner.selectionProgress(ids)],
    ['cancel',(owner:BackgroundReaderAnalysis,ids:string[])=>owner.selectionCancel(ids)],
  ] as const){
    app.post('/api/connectors/research/reader-analysis/selection/'+action, deps.requireMutation, operator, async (req,res) => {
      try {
        if (!deps.readerAnalysis) throw Object.assign(Error('Reader analysis is unavailable on this host.'),{statusCode:503});
        res.setHeader('Cache-Control','no-store');res.json(await run(deps.readerAnalysis,selectionRevisions(req.body)));
      } catch(error) { res.status((error as {statusCode?:number}).statusCode||400).json({ error: error instanceof Error ? error.message : 'This selection could not be read.' }); }
    });
  }
  app.post('/api/connectors/research/reader-analysis/retry', deps.requireMutation, operator, async (_req,res) => {
    if (!deps.readerAnalysis) { res.status(503).json({ error: 'Reader analysis is unavailable on this host.' }); return; }
    try { await deps.readerAnalysis.retry(); res.json(deps.readerAnalysis.status()); }
    catch(error){res.status(409).json({error:error instanceof Error?error.message:'Retry could not complete.'});}
  });
  app.post('/api/connectors/research/reader-analysis/cache', deps.requireMutation, operator, async (req,res) => {
    const owner=cancellation(req,res);
    try { const analysis=await deps.readerAnalysis?.prepared(readerSummaryInput.parse(req.body),owner.controller.signal);if(!owner.controller.signal.aborted)res.json({analysis:analysis||null}); }
    catch(error) { if(!owner.controller.signal.aborted)res.status(error instanceof ReaderOwnerChanged?409:400).json({ error: error instanceof ReaderOwnerChanged?error.message:'Supply the exact bounded article text and analysis selection, or retry interrupted analysis.' }); }
    finally { owner.dispose(); }
  });
  app.get('/api/connectors/research/reader-analysis/cache', deps.requireRead, operator, (req,res) => {
    const input = z.object({ revisionId: z.string().min(1).max(240), url: z.url().max(4000),articleId:z.string().max(180).min(1).optional() }).strict().safeParse(req.query);
    if (!input.success) { res.status(400).json({ error: 'Supply the current article revision and URL.' }); return; }
    try{res.json({ analysis: deps.readerAnalysis?.readRevision(input.data.revisionId,input.data.url,input.data.articleId) || null });}
    catch(error){res.status(error instanceof ReaderOwnerChanged?409:400).json({error:error instanceof ReaderOwnerChanged?error.message:'Saved analysis is unavailable.'});}
  });
  app.get('/api/connectors/research/reader-analysis/saved',deps.requireRead,operator,(req,res)=>{
    const id=z.string().regex(/^[A-Za-z0-9._:-]{1,180}$/);
    const parsed=z.object({id,sourceId:id,analysisVersion:id,url:z.url().max(4000).optional()}).strict().safeParse(req.query);
    if(!parsed.success)return void res.status(400).json({error:'Choose a saved Reader analysis and source.'});
    try{const result=deps.readerAnalysis?.readSavedAnalysis(parsed.data);if(!result)return void res.status(404).json({error:'This saved analysis is unavailable.'});res.json(result);}
    catch(error){res.status(error instanceof ReaderOwnerChanged?409:404).json({error:'This saved analysis or its selected source is unavailable.'});}
  });
  registerNodeBuildRoute(app,{guards:[deps.requireMutation,operator],readGuards:[deps.requireRead,operator],reserve:()=>deps.service.reserveSlot(),status:async signal=>(await deps.service.status(signal,'codex')).engines.find(engine=>engine.id==='codex'),engine:()=>deps.service.engine('codex')});
  app.post('/api/connectors/research/reader-summary', deps.requireMutation, operator, async (req, res) => {
    const request = readerSummaryInput.extend({refresh:z.boolean().optional(),memoryDelivery:z.boolean().optional()}).safeParse(req.body);
    const parsed = request.success ? {success:true as const,data:readerSummaryInput.parse((({refresh,memoryDelivery,...source})=>source)(request.data))} : request;
    if (!parsed.success) {
      res.status(400).json({error:'Supply a bounded public article and summary model selection.'});
      return;
    }
    if (preparing) {
      res.status(409).json({error:'Another source preparation is running. Finish or stop it first.'});
      return;
    }
    if (!deps.readerAnalysis) { res.status(503).json({error:'Reader analysis is unavailable on this host.'}); return; }
    preparing = true;
    const owner = cancellation(req, res);
    try {
      const result = await deps.readerAnalysis.analyze(parsed.data, owner.controller.signal, request.success && request.data.refresh===true, request.success && request.data.memoryDelivery===true);
      if (!owner.controller.signal.aborted) res.json(result);
    } catch (error) {
      fail(res, new ResearchError('reader_summary', error instanceof Error ? error.message : 'Article analysis failed.', error instanceof ReaderOwnerChanged?409:400));
    } finally {
      preparing = false;
      owner.dispose();
    }
  });
  // Reader analyses from non-Codex providers: attach to the canonical article (F-048).
  app.post('/api/connectors/research/reader-analysis/retain',deps.requireMutation,operator,(req,res)=>{
    if(!deps.readerAnalysis){res.status(503).json({error:'Reader analysis is unavailable on this host.'});return;}
    const body=req.body&&typeof req.body==='object'?req.body:{};
    const source=readerSummaryInput.safeParse(body.source);
    if(!source.success){res.status(400).json({error:'Supply the bounded public article the analysis was made from.'});return;}
    try{res.json(deps.readerAnalysis.retainClientAnalysis(source.data,body.analysis,body.memoryDelivery===true));}
    catch(error){fail(res,new ResearchError('reader_summary',error instanceof Error?error.message:'The analysis could not be retained.',Number((error as {statusCode?:number})?.statusCode)||400));}
  });
  app.post('/api/connectors/research/prepare',deps.requireMutation,operator,async(req,res)=>{
    if(preparing){res.status(409).json({error:'Another native preparation is running. Finish or stop it first.'});return;}
    preparing=true;
    const owner=cancellation(req,res);
    try{await deps.readerAnalysis?.yieldToForeground();const status=await deps.service.status(owner.controller.signal,'codex');const result=await prepareNative(req.body,deps.service.engine('codex'),status.engines[0],owner.controller.signal);if(!owner.controller.signal.aborted)res.json(result);}
    catch(error){fail(res,new ResearchError('preparation',error instanceof Error?error.message:'Native preparation failed.',400));}
    finally{preparing=false;owner.dispose();}
  });

  // A retained analysis's answer with its visuals (17 Dec 2026). Pictures are served one by one from the record, so a
  // cleared chat picture store does not break a retained answer. Withdrawn records answer 410.
  app.get('/api/connectors/research/retained-answer/:objectId',deps.requireRead,operator,(req,res)=>{
    try{
      const body=deps.service.readRetainedAnswer(String(req.params.objectId||''));
      if(!body){res.status(404).json({error:'This record keeps no answer body.'});return;}
      const pictures=new Map(body.images.map((image,index)=>[image.url,`/api/connectors/research/retained-answer/${encodeURIComponent(req.params.objectId)}/image/${index}`]));
      res.json({answer:body.answer.replace(/\/api\/connectors\/research\/generated-image\/[a-f0-9-]{36}/gi,url=>pictures.get(url)||url),
        pictures:body.images.filter(image=>!body.answer.includes(image.url)).map(image=>image.markdown.replace(image.url,pictures.get(image.url)!)),
        citations:body.citations,visuals:body.visuals,view:body.view??null,capturedAt:body.capturedAt,engine:body.engine,model:body.model,
        ...(body.viewOmitted?{viewOmitted:body.viewOmitted}:{}),...(body.imagesOmitted?{imagesOmitted:body.imagesOmitted}:{})});
    }catch(error){const status=(error as {statusCode?:number}).statusCode===410?410:500;if(!res.headersSent)res.status(status).json({error:status===410?'This record was withdrawn.':'The retained answer could not be read.'});}
  });
  app.get('/api/connectors/research/retained-answer/:objectId/image/:index',deps.requireRead,operator,(req,res)=>{
    try{
      const body=deps.service.readRetainedAnswer(String(req.params.objectId||'')),image=body?.images[Number(req.params.index)];
      if(!image||!/^image\/(png|jpeg|webp|gif)$/.test(image.mime)){res.status(404).json({error:'Picture unavailable.'});return;}
      res.setHeader('Content-Type',image.mime);res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");res.setHeader('Cross-Origin-Resource-Policy','same-origin');
      res.send(Buffer.from(image.base64,'base64'));
    }catch{if(!res.headersSent)res.status(404).json({error:'Picture unavailable.'});}
  });
  app.get('/api/connectors/research/generated-image/:id',deps.requireRead,operator,async(req,res)=>{
    const owner=cancellation(req,res);
    try{
      const image=await deps.service.generatedImages.read(req.params.id,owner.controller.signal);
      if(!owner.controller.signal.aborted){
        res.setHeader('Content-Type',image.mime);res.setHeader('X-Content-Type-Options','nosniff');
        res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
        res.setHeader('Cross-Origin-Resource-Policy','same-origin');
        res.send(image.bytes);
      }
    }catch{if(!res.headersSent&&!res.destroyed)res.status(404).json({error:'Generated image is unavailable.'});}
    finally{owner.dispose();}
  });
  app.get('/api/connectors/research/image', deps.requireRead, operator, async (req, res) => {
    const owner = cancellation(req, res);
    try {
      const input = z.object({ url: z.string().min(1).max(4000), retry: z.coerce.number().int().min(1).max(100).optional(), size: z.literal('small').optional() }).strict().parse(req.query);
      // A thumbnail is shared by every row that shows it, so one row that closes does not cancel it for the others.
      const result = input.size ? await smallPictures.read(input.url, () => images.read(input.url)) : await images.read(input.url, owner.controller.signal);
      if (!owner.controller.signal.aborted) {
        res.setHeader('Content-Type', result.mime); res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
        if (input.size) res.setHeader('Cache-Control', 'private, max-age=3600');
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin'); res.send(result.bytes);
      }
    } catch { if (!res.headersSent && !res.destroyed) res.status(422).json({ error: 'Image source is unavailable or not supported inline.' }); }
    finally { owner.dispose(); }
  });
  app.post('/api/connectors/research/intel/context-search', deps.requireMutation, operator, async(req, res) => {
    const lifetime=createHttpRequestLifetime(req,res);
    try { const result=await deps.service.searchIntelContext(req.body,lifetime.signal);if(!lifetime.signal.aborted)res.json(result); }
    catch (error) { if(!lifetime.signal.aborted)fail(res, error); }
    finally{lifetime.dispose();}
  });
  app.get('/api/connectors/research/intel/roles/:role/prompt', deps.requireRead, operator, (req, res) => {
    try {
      const role = z.enum(INTEL_ROLE_IDS).parse(req.params.role);
      const profile = intelRoleProfile(role);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ role, text: profile.stablePrefix, hash: profile.staticPrefixHash, version: profile.staticProfileVersion, boundary: 'Host permissions, approvals, retrieval scope and execution limits are separately enforced and cannot be edited here.' });
    } catch { res.status(400).json({ error: 'Choose an existing V5 role.' }); }
  });
  app.post(['/api/connectors/research/memory/read', '/api/connectors/research/neural/read'], deps.requireMutation, operator, (req, res) => {
    try { res.setHeader('Cache-Control', 'no-store'); res.json(deps.service.readNeuralCitation(req.body,req.path.endsWith('/neural/read')?'neural':'memory')); }
    catch (error) { fail(res, error); }
  });
  app.post('/api/connectors/research/map/context', deps.requireMutation, operator, (req, res) => {
    try { res.json({ id: deps.service.mapContexts.put(req.body) }); }
    catch { res.status(400).json({ error: 'Map context is invalid or exceeds its bounded snapshot budget.' }); }
  });
  const plugins = () => { if (!deps.plugins) throw new ResearchError('plugins_unavailable', 'Plugins are unavailable.', 503); return deps.plugins; };
  const pluginFail = (res: Response, error: unknown) => fail(res, new ResearchError('plugin', error instanceof Error ? error.message : 'Plugin request failed.'));
  app.post('/api/connectors/research/questions/:id', deps.requireMutation, operator, (req, res) => { try { deps.service.questions.answer(String(req.params.id), req.body); res.json({ answered: true }); } catch (error) { fail(res, new ResearchError('question', error instanceof Error ? error.message : 'Question could not be answered.')); } });
  // A program of a running answer: the window that asked takes it once, runs it in the locked frame and sends what it said.
  app.post('/api/connectors/research/programs/:id/take', deps.requireMutation, operator, (req, res) => { try { res.json(deps.service.programs.take(String(req.params.id))); } catch (error) { fail(res, new ResearchError('program', error instanceof Error ? error.message : 'The program is gone.')); } });
  app.post('/api/connectors/research/programs/:id', deps.requireMutation, operator, (req, res) => { try { deps.service.programs.finish(String(req.params.id), req.body); res.json({ received: true }); } catch (error) { fail(res, new ResearchError('program', error instanceof Error ? error.message : 'The result was not accepted.')); } });
  app.get('/api/connectors/research/plugins', deps.requireRead, operator, (_req, res) => { try { res.json(plugins().catalog()); } catch (error) { pluginFail(res, error); } });
  app.post('/api/connectors/research/plugins', deps.requireMutation, operator, (req, res) => { try { res.json(plugins().add(req.body)); } catch (error) { pluginFail(res, error); } });
  app.post('/api/connectors/research/plugins/:id/connect', deps.requireMutation, operator, async (req, res) => {
    const owner = cancellation(req, res), timer = setTimeout(() => owner.controller.abort(), 20_000);
    try { const result = await plugins().connect(String(req.params.id), owner.controller.signal); if (!owner.controller.signal.aborted) res.json(result); }
    catch (error) { pluginFail(res, error); } finally { clearTimeout(timer); owner.dispose(); }
  });
  app.post('/api/connectors/research/plugins/:id/disconnect', deps.requireMutation, operator, async (req, res) => { try { res.json(await plugins().disconnect(String(req.params.id))); } catch (error) { pluginFail(res, error); } });
  app.delete('/api/connectors/research/plugins/:id', deps.requireMutation, operator, async (req, res) => { try { res.json(await plugins().disconnect(String(req.params.id), true)); } catch (error) { pluginFail(res, error); } });
  app.post('/api/connectors/research/plugin-approvals/:id', deps.requireMutation, operator, (req, res) => {
    try { const value = z.object({ allow: z.boolean() }).strict().parse(req.body); plugins().decide(String(req.params.id), value.allow); res.json({ decided: true }); } catch (error) { pluginFail(res, error); }
  });
  const workspace = (value: unknown) => {
    const id = researchWorkspaceId.parse(value);
    if (id !== 'default' && !deps.conversations?.listProjects().some(project => project.id === id)) throw new ResearchError('workspace', 'Choose an existing project.');
    return id;
  };
  app.get('/api/connectors/research/preferences/:workspace', deps.requireRead, operator, (req, res) => {
    try { if (!deps.preferences) throw new ResearchError('preferences', 'Workspace instructions are unavailable.', 503); res.json(deps.preferences.get(workspace(req.params.workspace))); }
    catch (error) { fail(res, error); }
  });
  app.put('/api/connectors/research/preferences/:workspace', deps.requireMutation, operator, (req, res) => {
    try { if (!deps.preferences) throw new ResearchError('preferences', 'Workspace instructions are unavailable.', 503); res.json(deps.preferences.set(workspace(req.params.workspace), researchPreferencesSchema.parse(req.body))); }
    catch (error) { fail(res, error); }
  });
  app.get('/api/connectors/research/engines', deps.requireRead, operator, async (req, res) => {
    const owner = cancellation(req, res);
    try {
      const query = z.object({ engine: z.enum(['codex', 'opencode']).optional(), refresh: z.literal('1').optional() }).strict().safeParse(req.query);
      if (!query.success) throw new ResearchError('invalid_discovery', 'Choose Codex or OpenCode for model discovery.');
      const status = await deps.service.status(owner.controller.signal, query.data.engine, query.data.refresh === '1');
      if (!owner.controller.signal.aborted) res.json(status);
    }
    catch (error) { fail(res, error); } finally { owner.dispose(); }
  });
  const codexPlugins = '/api/connectors/research/engines/codex/plugin-access';
  const access = () => {
    const control = deps.service.engine('codex').intelPlugins;
    if (!control) throw new ResearchError('codex_plugins', 'This Codex runtime has no plugin controls.', 503);
    return control;
  };
  app.get(codexPlugins, deps.requireRead, operator, async (req, res) => {
    const owner = cancellation(req, res);
    const timer = setTimeout(() => owner.controller.abort(), 18_000);
    try {
      const { catalog } = z.object({ catalog: z.literal('1').optional() }).strict().parse(req.query);
      const result = catalog ? await access().catalog(owner.controller.signal) : access().state();
      if (owner.controller.signal.aborted) throw new ResearchError('plugin_timeout', 'The plugin list took too long. Try again.', 504);
      res.json(result);
    } catch (error) { fail(res, error); }
    finally { clearTimeout(timer); owner.dispose(); }
  });
  app.post(codexPlugins, deps.requireMutation, operator, (req, res) => {
    try { res.json(access().save(intelPluginChange.parse(req.body))); }
    catch (error) { fail(res, error); }
  });
  app.get('/api/connectors/research/engines/:engine/extensions', deps.requireRead, operator, async (req, res) => {
    const owner = cancellation(req, res);
    const timer = setTimeout(() => owner.controller.abort(), 20_000);
    try {
      const engine = deps.service.engine(String(req.params.engine));
      if (!engine.extensions) throw new ResearchError('extension_catalog', 'This engine does not expose an extension catalog.', 503);
      const result = await engine.extensions(owner.controller.signal);
      if (owner.controller.signal.aborted) throw new ResearchError('extension_timeout', 'Extension discovery timed out. Refresh to retry.', 504);
      res.json(result);
    } catch (error) { fail(res, error); } finally { clearTimeout(timer); owner.dispose(); }
  });
  app.post('/api/connectors/research/engines/:engine/login', deps.requireMutation, operator, async (req, res) => {
    try {
      const input = loginInput.safeParse(req.body ?? {});
      if (!input.success) throw new ResearchError('invalid_login', 'Invalid engine login request.');
      const engine = deps.service.engine(String(req.params.engine));
      const result = await engine.login(input.data);
      deps.service.invalidateDiscovery(engine.id);
      if (result.url && (!result.url.startsWith('https://') || new URL(result.url).username || new URL(result.url).password)) {
        throw new ResearchError('invalid_login_url', 'The engine returned an unsafe sign-in URL.');
      }
      res.json(result);
    } catch (error) { fail(res, error); }
  });
  app.post('/api/connectors/research/attachments', deps.requireMutation, operator, raw({ type: 'application/octet-stream', limit: ATTACHMENT_LIMITS.fileBytes + SPEECH_WAVE_BYTES + 6 * 1024 * 1024 }), async (req, res) => {
    const owner = cancellation(req, res);
    try {
      if (!Buffer.isBuffer(req.body)) throw new ResearchError('attachment_body', 'Upload file bytes as application/octet-stream.');
      const { file, media } = splitPageMedia(req.body, req.get('X-Research-Media'));
      let name: string;
      try { name = decodeURIComponent(req.get('X-Research-Filename') || ''); } catch { throw new ResearchError('attachment_name', 'Invalid attachment filename.'); }
      const result = await deps.service.uploadAttachment(name, file, owner.controller.signal, media);
      if (!owner.controller.signal.aborted) res.json(result);
    } catch (error) { fail(res, error); } finally { owner.dispose(); }
  });
  app.delete('/api/connectors/research/attachments/:id', deps.requireMutation, operator, (req, res) => {
    if (!z.string().uuid().safeParse(req.params.id).success) { fail(res, new ResearchError('attachment_id', 'Invalid attachment ID.')); return; }
    deps.service.removeAttachment(String(req.params.id)); res.json({ removed: true });
  });
  app.post('/api/connectors/research/engines/:engine/login/cancel', deps.requireMutation, operator, async (req, res) => {
    try { await deps.service.engine(String(req.params.engine)).cancelLogin?.(); res.json({ status: 'cancelled' }); }
    catch (error) { fail(res, error); }
  });
  app.post('/api/connectors/research/engines/:engine/connection', deps.requireMutation, operator, async (req, res) => {
    try {
      const input = z.object({ enabled: z.boolean() }).strict().safeParse(req.body);
      if (!input.success) throw new ResearchError('invalid_connection', 'Choose an explicit engine connection state.');
      const engine = deps.service.engine(String(req.params.engine));
      if (!engine.setEnabled) throw new ResearchError('unsupported_connection', 'This engine does not support app-local connection controls.');
      const result = await engine.setEnabled(input.data.enabled);
      deps.service.invalidateDiscovery(engine.id);
      res.json({ enabled: result.disabled !== true });
    } catch (error) { fail(res, error); }
  });
  app.post('/api/connectors/research/run', deps.requireMutation, operator, async (req, res) => {
    const owner = cancellation(req, res);
    const writer = researchStreamWriter(res, owner.controller);
    try {
      if (req.body?.workspaceId !== undefined) workspace(req.body.workspaceId);
      await runWithConversation(deps.conversations, deps.service, req.body, (event) => {
        if (owner.controller.signal.aborted || res.destroyed) return;
        if (!res.headersSent) res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        writer.write(event);
      }, owner.controller.signal, true);
      await writer.flush();
      if (!res.destroyed) res.end();
    } catch (error) { fail(res, error); if (res.headersSent && !res.writableEnded) res.end(); }
    finally { writer.dispose(); owner.dispose(); }
  });
  app.post('/api/connectors/research/feed/run', deps.requireMutation, operator, async (req, res) => {
    res.setHeader('Cache-Control','no-store');
    const owner = cancellation(req, res);
    const writer = researchStreamWriter(res, owner.controller);
    try {
      await runFeedWithConversation(deps.conversations, deps.service, req.body, event => {
        if (owner.controller.signal.aborted || res.destroyed) return;
        if (!res.headersSent) res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        writer.write(deps.service.citationFrame?.(event)??event);
      }, owner.controller.signal);
      await writer.flush();
      if (!res.destroyed) res.end();
    } catch (error) { fail(res, error); if (res.headersSent && !res.writableEnded) res.end(); }
    finally { writer.dispose(); owner.dispose(); }
  });
}
