const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

/** macOS can add Finder metadata to newly generated bundles in Documents.
 * Strip only signing-incompatible decoration; never quarantine/security flags. */
module.exports = async context => {
  if (context.electronPlatformName !== 'darwin') return;
  const out = path.resolve(context.appOutDir);
  if (path.basename(path.dirname(out)) !== 'out' || path.basename(path.dirname(path.dirname(out))) !== 'desktop') throw Error('Signing metadata cleanup requires a generated desktop/out package.');
  const name = context.packager.appInfo.productFilename;
  if (name !== "God's Eye Preview") throw Error('Unexpected generated app identity.');
  const app = path.join(out, name + '.app');
  if (!fs.lstatSync(app).isDirectory() || fs.lstatSync(app).isSymbolicLink()) throw Error('Expected a real generated bundle.');
  if (fs.realpathSync(out) !== out || fs.realpathSync(app) !== app) throw Error('Generated package paths must not escape through a symlink.');
  const attributes = execFileSync('xattr', ['-r', app], { encoding:'utf8', maxBuffer:8*1024*1024 });
  for (const attribute of ['com.apple.FinderInfo','com.apple.ResourceFork']) {
    if (attributes.includes(attribute)) execFileSync('xattr', ['-dr', attribute, app], { maxBuffer:8*1024*1024 });
  }
};
