// Sign only a locally reviewed, complete release. Never include the signing key in a build.
import { readFileSync, writeFileSync } from 'node:fs';
import { createPrivateKey, sign, verify } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import publicKey from '../desktop/updateKey.cjs';
import installer from '../desktop/desktopInstaller.cjs';
const [version, file] = process.argv.slice(2);
if (!file || path.basename(file)!=='SHA256SUMS.txt') throw Error('Supply a version without v and the path to SHA256SUMS.txt');
const data = readFileSync(file);
installer.readManifest(data,version);
const key=createPrivateKey(readFileSync(path.join(homedir(),'.config/gods-eye-release/desktop-ed25519.pem')));
const signature=sign(null,data,key);
if (!verify(null,data,publicKey,signature)) throw Error('The local key does not match the desktop verification key.');
writeFileSync(file+'.sig',signature,{flag:'wx'});
