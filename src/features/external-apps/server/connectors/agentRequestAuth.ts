import { TLSSocket } from 'node:tls';
import type { Request } from 'express';
import { permitsUnauthenticatedLocalAccess } from '../../../../server/requestAccessPolicy';
import type { ConnectorStore } from './connectorStore';
import type { Principal } from './types';

/**
 * Bearer keys are accepted only on direct TLS or the application's strict
 * loopback boundary. Proxy-forwarded protocol/address headers are not proof.
 * Browser-origin requests cannot use this agent-only credential path.
 */
export function authenticateConnectorAgentRequest(req: Request, store: ConnectorStore): Principal | null {
  if (req.headers.origin !== undefined || req.headers['sec-fetch-site'] !== undefined) return null;
  const directTls = req.socket instanceof TLSSocket;
  const local = permitsUnauthenticatedLocalAccess({
    remoteAddress: req.socket.remoteAddress,
    host: req.headers.host,
    secure: directTls,
  });
  if (!directTls && !local) return null;
  const authorization = req.headers.authorization;
  if (typeof authorization !== 'string') return null;
  const match = /^Bearer (gek_v1\.[0-9a-f]{32}\.[A-Za-z0-9_-]{43})$/.exec(authorization);
  return match ? store.authenticateAgentKey(match[1]) : null;
}
