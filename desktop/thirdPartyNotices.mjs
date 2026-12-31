import fs from 'node:fs/promises';
import path from 'node:path';

// The installers carry other people's code and data, and their licences ask for the notices to travel with them.
const CREDITS = `Data

GeoNames (https://www.geonames.org), CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/): city and place names
and coordinates. Reduced to the fields and places the app uses.

Natural Earth (https://www.naturalearthdata.com), public domain: country and region outlines and shaded relief.
`;
const LICENCE_FILE = /^(licen[sc]e|copying|notice)([._-].*)?$/i;

/** Notices for every production package installed under each folder that has a package-lock.json. */
export async function thirdPartyNotices(folders) {
  const found = new Map(), missing = [];
  for (const folder of folders) {
    const lock = JSON.parse(await fs.readFile(path.join(folder, 'package-lock.json'), 'utf8'));
    for (const [location, entry] of Object.entries(lock.packages)) {
      if (!location || entry.dev || entry.link) continue;
      const directory = path.join(folder, location);
      let manifest;
      try { manifest = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8')); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        // An optional package for another system is not installed, so it is not shipped either.
        if (!entry.optional) missing.push(location);
        continue;
      }
      const name = manifest.name || location.split('node_modules/').pop(), key = `${name} ${manifest.version}`;
      if (found.has(key)) continue;
      const texts = [];
      for (const file of (await fs.readdir(directory, { withFileTypes: true })).filter((item) => item.isFile() && LICENCE_FILE.test(item.name)).map((item) => item.name).sort())
        texts.push((await fs.readFile(path.join(directory, file), 'utf8')).trim());
      const declared = typeof manifest.license === 'string' ? manifest.license : manifest.license?.type || 'not stated';
      found.set(key, `${key}\nLicence: ${declared}\n${texts.length ? `\n${texts.join('\n\n')}\n` : ''}`);
    }
  }
  const rule = `\n${'-'.repeat(80)}\n\n`;
  const packages = [...found.keys()].sort().map((key) => found.get(key));
  return { text: ['Third-party notices\n\n' + CREDITS, ...packages].join(rule), count: found.size, missing };
}
