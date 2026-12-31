import type { Express, Request, RequestHandler, Response } from 'express';
import { ConnectorError } from './types';

export interface XLegacyReadHandlers {
  events(request: Request): Promise<unknown>;
  following(request: Request): Promise<unknown>;
  search(request: Request): Promise<unknown>;
}

export interface XLegacyReadRouteDependencies {
  requireSensitiveRead: RequestHandler;
  searchApiLimiter?: RequestHandler;
  handlers: XLegacyReadHandlers;
}

function errorStatus(error: unknown) {
  if (error instanceof ConnectorError) {
    if (error.code === 'not_authorized' || error.code === 'not_connected') return 401;
    if (error.code === 'not_found') return 404;
    if (error.code === 'rate_limited') return 429;
    if (error.code === 'provider_error' || error.code === 'invalid_output') return 502;
    if (error.code === 'connection_changed' || error.code === 'approval_stale') return 409;
    if (error.code === 'invalid_input') return 400;
    return 403;
  }
  return 502;
}

function sendError(res: Response, error: unknown) {
  const status = errorStatus(error);
  const message = error instanceof Error ? error.message.slice(0, 600) : 'X read failed.';
  const code = error instanceof ConnectorError ? error.code : 'provider_error';
  const retryAfterMs = error instanceof ConnectorError ? error.detail.retryAfterMs : undefined;
  if (retryAfterMs != null) res.setHeader('Retry-After', String(Math.ceil(retryAfterMs / 1000)));
  res.status(status).json({ error: message, code, ...(retryAfterMs == null ? {} : { retryAfterMs }) });
}

function route(handler: (request: Request) => Promise<unknown>) {
  return async (request: Request, response: Response) => {
    response.setHeader('Cache-Control', 'no-store');
    try {
      response.json(await handler(request));
    } catch (error) {
      sendError(response, error);
    }
  };
}

/** Mounts compatibility HTTP routes whose handlers delegate provider reads to ConnectorGateway. */
export function registerXLegacyReadRoutes(app: Express, deps: XLegacyReadRouteDependencies) {
  app.get('/api/integrations/x/events', deps.requireSensitiveRead,
    route(deps.handlers.events));
  app.get('/api/integrations/x/following', deps.requireSensitiveRead,
    route(deps.handlers.following));
  app.get('/api/integrations/x/search', ...(deps.searchApiLimiter ? [deps.searchApiLimiter] : []),
    deps.requireSensitiveRead, route(deps.handlers.search));
}
