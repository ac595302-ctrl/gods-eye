import type { Express, RequestHandler, Response } from 'express';
import type { WorldMemoryReadService } from '../../../../platform/memory/server/worldMemoryReadService';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { createHttpRequestLifetime } from '../../../../server/httpRequestLifetime';
function failure(error: unknown, res: Response) {
    const value = error as Error & {
        statusCode?: number;
    };
    res.status(value.statusCode || 500).json({ error: value.message || 'News identity repair failed.' });
}
function page(input: Record<string, unknown>) {
    const limit = input.limit == null ? 25 : Number(input.limit);
    const cursor = input.cursor;
    if (!Number.isInteger(limit) || limit < 1 || limit > 25 || (cursor != null && (typeof cursor !== 'string' || cursor.length > 256)))
        throw Object.assign(Error('Use a page size from 1 to 25 and a bounded cursor.'), { statusCode: 400 });
    return { limit, cursor: cursor as string | undefined };
}
export function registerNewsActorRoutes(app: Express, store: IntelRuntimeStore, read: RequestHandler, mutate: RequestHandler, reads?: Pick<WorldMemoryReadService, 'libraryReview'>) {
    app.post('/api/news/canonical/actors/repair', mutate, async (req, res) => {
        const lifetime = createHttpRequestLifetime(req, res);
        try {
            if (req.body?.dryRun != null && typeof req.body.dryRun !== 'boolean')
                throw Object.assign(Error('dryRun must be a boolean.'), { statusCode: 400 });
            const result = await store.repairCanonicalNewsActors({ ...page(req.body || {}), dryRun: req.body?.dryRun !== false, signal: lifetime.signal });
            if (!lifetime.signal.aborted)
                res.json(result);
        }
        catch (error) {
            if (!lifetime.signal.aborted)
                failure(error, res);
        }
        finally {
            lifetime.dispose();
        }
    });
    app.get('/api/news/canonical/actors/review', read, async (req, res) => {
        const lifetime = createHttpRequestLifetime(req, res);
        try {
            if(req.query.includeResolved!=null&&!['true','false'].includes(String(req.query.includeResolved)))throw Object.assign(Error('includeResolved must be true or false.'),{statusCode:400});
            const query=String(req.query.query||'').trim();if(query.length>120)throw Object.assign(Error('Use a search of up to 120 characters.'),{statusCode:400});
            const input = {...page(req.query),includeResolved:req.query.includeResolved==='true',query};
            const result = reads ? await reads.libraryReview({view:'names',input}, lifetime.signal) : store.listCanonicalNewsActorReview(input);
            if (!lifetime.signal.aborted) res.json(result);
        }
        catch (error) {
            if (!lifetime.signal.aborted) failure(error, res);
        } finally { lifetime.dispose(); }
    });
    app.get('/api/news/canonical/actors/:id/targets', read, async (req, res) => {
        const lifetime = createHttpRequestLifetime(req, res);
        try {
            const projectionId = req.params.id, query = String(req.query.query || '');
            const result = reads ? await reads.libraryReview({view:'targets',projectionId,query}, lifetime.signal) : {targets:store.listCanonicalNewsActorTargets(projectionId,query)};
            if (!lifetime.signal.aborted) res.json(result);
        }
        catch (error) {
            if (!lifetime.signal.aborted) failure(error, res);
        } finally { lifetime.dispose(); }
    });
    app.post('/api/news/canonical/actors/:id/person', mutate, (req,res)=>{
        try {
            const body=req.body||{};
            if(typeof body.mentionKey!=='string'||!/^[a-f0-9]{64}$/.test(body.mentionKey)||typeof body.reason!=='string'||!body.reason.trim()||body.reason.length>500||(body.approveFullName!=null&&typeof body.approveFullName!=='boolean'))throw Object.assign(Error('Choose a source mention, review reason and optional full-name approval.'),{statusCode:400});
            res.json(store.createCanonicalNewsMentionPerson(req.params.id,{mentionKey:body.mentionKey,reason:body.reason,approveFullName:body.approveFullName}));
        } catch(error){failure(error,res);}
    });
    app.post('/api/news/canonical/actors/:id/review', mutate, (req, res) => {
        try {
            const body = req.body || {};
            if (!['resolve', 'reject'].includes(body.decision) || typeof body.mentionKey !== 'string' || !/^[a-f0-9]{64}$/.test(body.mentionKey) || typeof body.reason !== 'string' || !body.reason.trim() || body.reason.length > 500 || (body.objectId != null && (typeof body.objectId !== 'string' || body.objectId.length > 180)))
                throw Object.assign(Error('Choose a retained mention, a decision and a reason of up to 500 characters.'), { statusCode: 400 });
            res.json(store.reviewCanonicalNewsActorMention(req.params.id, { mentionKey: body.mentionKey, objectId: body.objectId, decision: body.decision, reason: body.reason }));
        }
        catch (error) {
            failure(error, res);
        }
    });
}
