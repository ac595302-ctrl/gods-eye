import type { Express } from 'express';
import { createLogoAssetResolver } from './logoAssets';

/** Installed assets are immutable; optional profile overrides retain their own authority. */
export function registerLogoRoutes(app: Express, publicDirectory: string, overrides?: string) {
  const resolveLogoAsset = createLogoAssetResolver(publicDirectory, overrides);
  app.get(['/favicon.ico', '/logo.png', '/logo-:size.png'], (req, res) => {
    const asset = resolveLogoAsset(req.path === '/favicon.ico' ? 64 : Number(req.params.size));
    res.setHeader('Cache-Control', 'no-cache');
    res.type(asset.type).sendFile(asset.filename);
  });
}
