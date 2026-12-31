import path from 'node:path';

/** Where Chrome and Edge (part of Windows) are installed; empty on other systems. Both browser launchers try these. */
export function windowsBrowserPaths(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string[] {
  if (platform !== 'win32') return [];
  const shared = [env.ProgramFiles, env['ProgramFiles(x86)']];
  const under = (folders: Array<string | undefined>, ...file: string[]) => folders.flatMap(folder => folder ? [path.join(folder, ...file)] : []);
  return [...under([...shared, env.LOCALAPPDATA], 'Google', 'Chrome', 'Application', 'chrome.exe'), ...under(shared, 'Microsoft', 'Edge', 'Application', 'msedge.exe')];
}
