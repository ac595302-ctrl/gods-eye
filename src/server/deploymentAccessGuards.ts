import { TLSSocket } from 'node:tls';
import type { RequestHandler } from 'express';
import { authenticateDeploymentRequest, isLoopbackBindHost, permitsSessionMutation, type DeploymentAuthPolicy } from './deploymentAuth';
import { permitsUnauthenticatedLocalAccess } from './requestAccessPolicy';

/** Local authority is determined by deployment policy and transport, not build mode. */
export function createDeploymentAccessGuards(policy: DeploymentAuthPolicy) {
  const allowsLocal: RequestHandler = (req, res, next) => {
    if (policy.mode === 'local' && isLoopbackBindHost(policy.bindHost)
      && permitsUnauthenticatedLocalAccess({
        remoteAddress: req.socket.remoteAddress,
        host: req.get('host'),
        origin: req.header('origin'),
        secFetchSite: req.header('sec-fetch-site'),
        secure: req.socket instanceof TLSSocket,
      })) return next();
    return res.status(403).json({ error: 'Local access requires a loopback server and a same-origin local request.' });
  };

  const requireLocalMutation: RequestHandler = (req, res, next) => {
    if (policy.mode === 'token') {
      const authentication = authenticateDeploymentRequest(req, policy);
      if (authentication === 'header') return next();
      if (authentication === 'session' && permitsSessionMutation(req, policy)) return next();
      return res.status(401).json({ error: 'Admin token required' });
    }
    return allowsLocal(req, res, next);
  };

  const requireSensitiveRead: RequestHandler = (req, res, next) => {
    if (policy.mode === 'token') {
      if (authenticateDeploymentRequest(req, policy)) return next();
      return res.status(401).json({ error: 'Admin token required' });
    }
    return allowsLocal(req, res, next);
  };

  return { requireLocalMutation, requireSensitiveRead };
}
