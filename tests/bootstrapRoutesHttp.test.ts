import assert from 'node:assert/strict';
import express from 'express';
import crypto from 'node:crypto';
import { registerAdminSessionRoutes } from '../src/server/bootstrap/adminSessionRoutes';
import { registerServerErrorBoundary } from '../src/server/bootstrap/errorBoundary';
import { createDeploymentHttpRuntime } from '../src/server/bootstrap/deploymentHttpRuntime';
import { resolveDeploymentAuthPolicy, DEPLOYMENT_SESSION_COOKIE } from '../src/server/deploymentAuth';
async function fixture(mode: 'local' | 'token') {
  const token = crypto.randomBytes(48).toString('hex');
  const policy = resolveDeploymentAuthPolicy({ host: '127.0.0.1', authMode: mode, adminToken: mode === 'token' ? token : '', vaultKey: crypto.randomBytes(48).toString('hex'), publicOrigin: mode === 'token' ? 'https://fixture.test' : undefined });
  const runtime = createDeploymentHttpRuntime(policy, true), app = express();
  app.use(express.json({ limit: '1kb' })); app.use(express.urlencoded({ extended: false }));
  registerAdminSessionRoutes(app, { deploymentAuthPolicy: policy, deploymentLoginPage: runtime.deploymentLoginPage, adminLoginLimiter: runtime.adminLoginLimiter });
  app.post('/fixture/json', (_req,res) => res.json({ ok: true })); registerServerErrorBoundary(app);
  const server = app.listen(0,'127.0.0.1'); await new Promise<void>(resolve => server.once('listening',resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const url = 'http://127.0.0.1:' + address.port;
  const request = (target: string, init?: RequestInit) => fetch(url+target,{...init,redirect:'manual'});
  try {
    const status = await request('/auth/admin/status'); assert.deepEqual(await status.json(), { mode, authenticated: mode === 'local' });
    const page = await request('/auth/admin/login'); assert.equal(page.status, mode === 'local' ? 303 : 200);
    if (mode === 'token') {
      const denied = await request('/auth/admin/session',{ method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:'wrong'}) }); assert.equal(denied.status,401); assert.equal(denied.headers.get('set-cookie'),null);
    }
    const accepted = await request('/auth/admin/session',{ method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({token}) }); assert.equal(accepted.status,200);
    const cookie = accepted.headers.get('set-cookie');
    if (mode === 'token') {
      assert.ok(cookie?.includes(DEPLOYMENT_SESSION_COOKIE)); assert.match(cookie!,/HttpOnly/); assert.match(cookie!,/SameSite=Strict/); assert.match(cookie!,/Secure/);
      assert.equal((await accepted.json()).ok,true); assert.equal(accepted.headers.get('cache-control'),'no-store');
      const authenticated = await request('/auth/admin/status',{headers:{Cookie:cookie!.split(';')[0]}}); assert.equal((await authenticated.json()).authenticated,true);
      const redirect = await request('/auth/admin/login',{headers:{Cookie:cookie!.split(';')[0]}}); assert.equal(redirect.status,303);
    } else assert.equal(cookie,null);
    const logout = await request('/auth/admin/session',{method:'DELETE'}); assert.equal(logout.status,204);
    assert.ok(logout.headers.get('set-cookie')?.includes(DEPLOYMENT_SESSION_COOKIE));
    const malformed = await request('/fixture/json',{method:'POST',headers:{'Content-Type':'application/json'},body:'{' }); assert.equal(malformed.status,400); assert.equal((await malformed.json()).error,'Malformed JSON request body');
    const oversized = await request('/fixture/json',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:'x'.repeat(2000)})}); assert.equal(oversized.status,413);
  } finally { server.closeAllConnections(); await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve())); }
}
await fixture('local'); await fixture('token');
console.log('Extracted bootstrap HTTP routes preserve local/token authentication, session security, browser redirect and JSON 400/413 contracts.');
