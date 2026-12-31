import type express from 'express';
import { ConnectorError } from '../connectors/types';
import type { ConnectorGateway } from '../connectors/gateway';
import type { GmailConnectorHost } from '../connectors/drivers/gmail/gmailHost';
import type { createOAuthRuntime } from '../oauth/runtime';

type OAuth = ReturnType<typeof createOAuthRuntime>;
export function registerGmailAttachmentRoutes(app: express.Express, { trustOperator, requireSensitiveRead, connectorGateway, assertLegacyGmailReadEnabled, gmailConnector, gmailRouteStatus, gmailScopeErrorMessage }: Pick<OAuth, 'gmailRouteStatus' | 'gmailScopeErrorMessage'> & { trustOperator(guard: express.RequestHandler): express.RequestHandler; requireSensitiveRead: express.RequestHandler; connectorGateway: ConnectorGateway; assertLegacyGmailReadEnabled(): void; gmailConnector: GmailConnectorHost }) {
  // BEGIN PRESERVED GMAIL ATTACHMENT AND APPROVAL RESPONSE
  app.get('/api/connectors/gmail/messages/:messageId/parts/:partId', trustOperator(requireSensitiveRead), async (req, res) => {
    const controller = new AbortController(); const abort = () => { if (!res.writableEnded) controller.abort(); }; res.once('close', abort);
    try {
      connectorGateway.assertOperator(req); assertLegacyGmailReadEnabled();
      const file = await gmailConnector.attachment(req.params.messageId, req.params.partId, controller.signal, typeof req.query.mailbox === 'string' ? req.query.mailbox : undefined);
      assertLegacyGmailReadEnabled();
      const inline = req.query.inline === '1' && ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'].includes(file.mimeType);
      res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader('Content-Type', inline ? file.mimeType : 'application/octet-stream');
      res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.filename.replace(/[\r\n]/g, ''))}`);
      res.send(file.bytes);
    } catch (error) { if (!res.headersSent && !res.destroyed) res.status(400).json({ error: error instanceof ConnectorError ? error.message : 'Gmail attachment could not load.' }); }
    finally { res.removeListener('close', abort); }
  });
  const sendGmailApprovalError = (res: express.Response, error: unknown) => {
    if (error instanceof ConnectorError) {
      const status = error.code === 'not_authorized' ? 401 : error.code === 'not_found' ? 404
        : error.code === 'rate_limited' ? 429 : error.code === 'invalid_output' ? 502
          : ['idempotency_conflict', 'connection_changed', 'approval_stale', 'permission_changed'].includes(error.code) ? 409
            : ['invalid_input', 'missing_request_key'].includes(error.code) ? 400 : 403;
      return res.status(status).json({ error: error.message, code: error.code, ...error.detail });
    }
    const message = error instanceof Error ? error.message : 'Gmail approval request failed.';
    return res.status(gmailRouteStatus(message, error)).json({ error: gmailScopeErrorMessage(message) });
  };
  // END PRESERVED GMAIL ATTACHMENT AND APPROVAL RESPONSE
  return { sendGmailApprovalError };
}
