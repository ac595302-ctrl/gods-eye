import os from 'node:os';
import path from 'node:path';
/** Where releases live on this Mac. One place, so no script spells a path of its own; tests give their own root. */
const APP = "God's Eye Preview";
export function places(home = os.homedir(), root = path.resolve(import.meta.dirname, '../..')) {
  const support = path.join(home, 'Library/Application Support'), builds = path.join(support, 'GodsEyeDesktopBuilds');
  return {
    root, builds, app: APP,
    profile: path.join(support, 'GodsEyeDesktopPreview'),
    store: path.join(support, 'GodsEyeDesktopPreview/data/workspace.sqlite'),
    releases: path.join(builds, 'releases'), vault: path.join(builds, 'profile-vault'), staging: path.join(builds, 'staging'),
    launcher: path.join(home, 'Applications', APP + '.app'),
    receipts: path.join(builds, 'install-receipts'),
    diagnostics: path.join(support, 'GodsEyeDesktopPreview/diagnostics/backend.jsonl'),
    /** The app of a release folder, and the program inside it. */
    appOf: release => path.join(builds, 'releases', release, APP + '.app'),
    programOf: app => path.join(app, 'Contents/MacOS', APP),
  };
}
