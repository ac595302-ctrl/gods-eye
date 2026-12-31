import { existsSync } from 'node:fs';
import path from 'node:path';
import { PROTECTED_FOLDERS, SECRET_GLOBS, secretPatternSource, type AgentAccess } from './agentPermissions';

/**
 * The limits each engine starts with. They are written by the server from the chat's stored choice, into a private
 * folder that the engine cannot write, and the engine's own answer is checked before any message is sent.
 */
export const CODEX_PROFILES = { read: 'gods-eye-chat-read', write: 'gods-eye-chat-copy' } as const;
/** The app's own read tools, as OpenCode names them (server name, then tool name). */
export const APP_TOOL_SERVER = 'gods_eye';
const toml = (value: string) => JSON.stringify(value);

/** Places with programs and libraries that ordinary build and test commands read. Never a home folder as a whole. */
export function toolFolders(home: string): string[] {
  const fixed = process.platform === 'darwin'
    ? ['/usr', '/bin', '/sbin', '/opt/homebrew', '/opt/local', '/Library/Developer', '/Library/Frameworks', '/Library/Apple', '/System', '/private/etc', '/Applications/Xcode.app/Contents/Developer']
    : process.platform === 'win32' ? [] : ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/etc', '/opt'];
  const own = ['.nvm/versions', '.volta/bin', '.volta/tools', '.fnm', '.rustup/toolchains', '.cargo/bin', '.cargo/registry', '.pyenv/versions', '.pyenv/shims', '.bun/bin', '.deno/bin', '.asdf/installs', '.asdf/shims', '.sdkman/candidates', 'go/pkg/mod', '.rbenv/versions', '.rbenv/shims'].map(name => path.join(home, name));
  return [...fixed, ...own].filter(folder => existsSync(folder));
}
/** A clean environment for commands: where programs are, and nothing else of the server or the person. */
export function commandEnvironment(home: string, privateHome: string, temporary: string): Record<string, string> {
  const own = ['.volta/bin', '.cargo/bin', '.pyenv/shims', '.bun/bin', '.deno/bin', '.asdf/shims', '.rbenv/shims'].map(name => path.join(home, name)).filter(folder => existsSync(folder));
  const inherited = (process.env.PATH || '').split(path.delimiter).filter(folder => path.isAbsolute(folder) && (!folder.startsWith(home) || /[\\/](?:\.nvm|\.fnm|\.volta|\.cargo|\.pyenv|\.bun|\.deno|\.asdf|\.rbenv)[\\/]/.test(folder)));
  const standard = process.platform === 'win32' ? [] : ['/Library/Developer/CommandLineTools/usr/bin', '/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].filter(folder => existsSync(folder));
  const env: Record<string, string> = { PATH: [...new Set([...own, ...standard, ...inherited])].join(path.delimiter), HOME: privateHome, TMPDIR: temporary, TMP: temporary, TEMP: temporary, LANG: process.env.LANG || 'en_US.UTF-8', NO_COLOR: '1', CI: '1', npm_config_offline: 'true', npm_config_update_notifier: 'false' };
  for (const key of ['SYSTEMROOT', 'SystemRoot', 'WINDIR', 'PATHEXT', 'COMSPEC']) if (process.env[key]) env[key] = process.env[key]!;
  return env;
}

export interface LimitPlaces { home: string; privateHome: string; temporary: string; /** Files of this chat the engine reads: pictures and its own program. */ extraRead: readonly string[] }

/** The `config.toml` of one chat. Codex reads no other settings: it has its own CODEX_HOME, and the project is marked untrusted so that a `.codex` folder in it loads nothing. */
export function codexConfig(access: AgentAccess, places: LimitPlaces): string {
  const folder = Boolean(access.root);
  const reads = [...new Set([...toolFolders(places.home), ...access.readRoots, ...places.extraRead])];
  const closed = process.platform === 'darwin' ? ['/private/tmp', '/private/var/tmp', '/private/var/folders'] : process.platform === 'win32' ? [] : ['/tmp', '/var/tmp'];
  // A chat that asks may keep short notes of its own in its private temporary folder; a chat that only reads may not.
  const notes = access.mode === 'read' ? 'read' : 'write';
  const profile = (name: string, write: boolean) => `[permissions.${name}]
description = "God's Eye: ${write ? 'one copy, no network' : 'one folder, read only, no network'}"

[permissions.${name}.filesystem]
":minimal" = "read"
${reads.map(entry => `${toml(entry)} = "read"`).join('\n')}
${folder ? closed.filter(entry => !access.root!.startsWith(entry) && !places.temporary.startsWith(entry)).map(entry => `${toml(entry)} = "deny"`).join('\n') : ''}
${(access.closed ?? []).map(entry => `${toml(entry)} = "deny"`).join('\n')}
${toml(places.temporary)} = "${notes}"
${toml(places.privateHome)} = "${notes}"

[permissions.${name}.filesystem.":workspace_roots"]
"." = "${write ? 'write' : 'read'}"
${write ? PROTECTED_FOLDERS.flatMap(entry => [entry, `**/${entry}`]).map(entry => `${toml(entry)} = "read"`).join('\n') : ''}
${SECRET_GLOBS.map(glob => `${toml(`**/${glob}`)} = "deny"`).join('\n')}

[permissions.${name}.network]
enabled = false
`;
  const env = commandEnvironment(places.home, places.privateHome, places.temporary);
  return `approval_policy = "${access.mode === 'read' ? 'never' : 'on-request'}"
approvals_reviewer = "user"
cli_auth_credentials_store = "file"
web_search = "disabled"
default_permissions = "${access.mode === 'copy' ? CODEX_PROFILES.write : CODEX_PROFILES.read}"
project_doc_max_bytes = 0
${folder ? `\n[projects.${toml(access.root!)}]\ntrust_level = "untrusted"\n` : ''}
${profile(CODEX_PROFILES.read, false)}
${profile(CODEX_PROFILES.write, true)}
[shell_environment_policy]
inherit = "none"
set = { ${Object.entries(env).map(([key, value]) => `${key} = ${toml(value)}`).join(', ')} }

[features]
${Object.entries(codexFeatures(access)).map(([name, on]) => `${name} = ${on}`).join('\n')}

[features.code_mode]
enabled = false

[memories]
use_memories = false
generate_memories = false

[mcp_servers]

[plugins]
`;
}
/** Only the shell, the file tools and the app's own read tools. No other program, account, page or second agent. */
export function codexFeatures(access: AgentAccess): Record<string, boolean> {
  const shell = Boolean(access.root);
  return { shell_tool: shell, unified_exec: shell, exec_permission_approvals: access.mode !== 'read', apps: false, plugins: false, image_generation: false, multi_agent: false, hooks: false,
    skill_mcp_dependency_install: false, browser_use: false, browser_use_external: false, computer_use: false, guardian_approval: false, goals: false };
}

/** The macOS limit for one command: everything is closed first, then the folder and the programs are opened. */
export function macCommandLimit(access: AgentAccess, places: LimitPlaces): string {
  const quoted = (value: string) => `"${value.replace(/(["\\])/g, '\\$1')}"`;
  const open = (folders: readonly string[]) => folders.map(folder => `(subpath ${quoted(folder)})`).join(' ');
  const root = access.root!, write = access.mode === 'read' ? [] : [root, places.temporary, places.privateHome];
  const inside = `^${root.replace(/[.+*?^${}()|[\]\\]/g, '\\$&').replace(/"/g, '.')}/(.*/)?`;
  const secrets = secretPatternSource().map(source => `(regex #"${inside}${source}$")`).join(' ');
  return `(version 1)
(deny default)
(allow process-exec) (allow process-fork) (allow signal (target same-sandbox)) (allow process-info* (target same-sandbox))
(allow sysctl-read) (allow user-preference-read) (allow ipc-posix-sem) (allow pseudo-tty)
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.opendirectoryd.membership") (global-name "com.apple.system.notification_center") (global-name "com.apple.system.logger"))
(allow file-read-metadata)
(allow file-read* (literal "/") (subpath "/private/var/db/timezone") (subpath "/private/var/select") (subpath "/dev") ${open([...toolFolders(places.home), ...places.extraRead, root, ...access.readRoots, places.temporary, places.privateHome])})
(allow file-write-data file-ioctl (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (literal "/dev/dtracehelper") (literal "/dev/ptmx") (regex #"^/dev/ttys[0-9]+"))
${write.length ? `(allow file-write* ${open(write)})` : ''}
(deny file-write* ${PROTECTED_FOLDERS.map(name => `(regex #"${inside}${name.replace('.', '\\.')}(/|$)")`).join(' ')})
(deny file-read-data file-write* ${secrets}${access.closed?.length ? ` ${open(access.closed)}` : ''})
(deny network*)
`;
}
export const holdsCommands = () => process.platform === 'darwin' && existsSync('/usr/bin/sandbox-exec');
/** A small program that starts `program` inside the limit. Used as OpenCode's shell and as its search program. */
export const limitedProgram = (limit: string, program: string) => `#!/bin/sh\nexec /usr/bin/sandbox-exec -f '${limit.replace(/'/g, `'\\''`)}' '${program.replace(/'/g, `'\\''`)}' "$@"\n`;

/**
 * OpenCode's settings for one chat. Everything is closed, then single tools are opened; each tool that touches a file
 * or runs a command asks, and the server answers (agentPermissions.ts). The last matching rule wins, so `*` is first.
 */
export function openCodeConfig(access: AgentAccess, options: { tools: readonly string[]; shell?: string; notes?: readonly string[]; bridge?: { url: string; bearer: string } }): Record<string, unknown> {
  const folder = Boolean(access.root), change = folder && access.mode !== 'read';
  const permission: Record<string, string> = { '*': 'deny' };
  if (folder) Object.assign(permission, { read: 'ask', list: 'ask', glob: 'ask', grep: 'ask' });
  if (change) Object.assign(permission, { edit: 'ask', bash: 'ask' });
  Object.assign(permission, { todowrite: 'allow', question: 'allow', external_directory: 'deny', webfetch: 'deny', websearch: 'deny', task: 'deny', skill: 'deny', lsp: 'deny', doom_loop: 'deny' });
  for (const name of options.tools) permission[`${APP_TOOL_SERVER}_${name}`] = 'allow';
  return {
    $schema: 'https://opencode.ai/config.json', share: 'disabled', autoupdate: false, snapshot: false, formatter: false, lsp: false, plugin: [], permission,
    ...(options.shell ? { shell: options.shell } : {}), ...(options.notes?.length ? { instructions: [...options.notes] } : {}),
    ...(options.bridge ? { mcp: { [APP_TOOL_SERVER]: { type: 'remote', url: options.bridge.url, enabled: true, headers: { Authorization: `Bearer ${options.bridge.bearer}` } } } } : {}),
  };
}
