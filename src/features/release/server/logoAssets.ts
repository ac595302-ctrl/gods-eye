import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const DEFAULT_LOGO_SHA256 = '55bdfbba7f210dbdb900939f57adde9275b41e92ee5ac1b95d14dd2c34d9e9b3';
export function createLogoAssetResolver(directory: string, overrides?: string) {
  let revision = '', isDefault = false, type = 'image/png';
  return (size?: number) => {
    const activeDirectory = overrides && fs.existsSync(path.join(overrides, 'logo.png')) ? overrides : directory;
    const original = path.join(activeDirectory, 'logo.png');
    try {
      const stat = fs.statSync(original);
      const next = `${original}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
      if (next !== revision) {
        const bytes = fs.readFileSync(original);
        isDefault = createHash('sha256').update(bytes).digest('hex') === DEFAULT_LOGO_SHA256;
        type = bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg'
          : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : 'image/png';
        revision = next;
      }
    } catch { return { filename: original, type: 'image/png' }; }
    const variant = size && [64,128,256,512].includes(size) ? path.join(activeDirectory, `logo-${size}.png`) : original;
    return { filename: isDefault && fs.existsSync(variant) ? variant : original, type };
  };
}
