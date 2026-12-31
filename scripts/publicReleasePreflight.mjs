import {createRequire} from 'node:module';import {execFileSync} from 'node:child_process';
const require=createRequire(import.meta.url),{publicReleaseReadiness}=require('../desktop/publicReleasePolicy.cjs');
const version=require('../desktop/package.json').version;
const platform=process.argv.find(value=>value.startsWith('--platform='))?.slice(11)||process.platform;
const status=publicReleaseReadiness({platform,version,env:process.env});
console.log(JSON.stringify(status,null,2));
const artifact=process.argv.find(value=>value.startsWith('--verify-app='))?.slice(13);
if(artifact){if(process.platform!=='darwin')throw Error('Exact app verification must run on macOS.');
 for(const [tool,args]of [['/usr/bin/codesign',['--verify','--deep','--strict','--verbose=2',artifact]],['/usr/sbin/spctl',['--assess','--type','execute','--verbose=2',artifact]],['/usr/bin/xcrun',['stapler','validate',artifact]]])execFileSync(tool,args,{stdio:'inherit'});
 console.log('Exact macOS app passed signature, Gatekeeper and stapled-ticket checks. Installer and other OS/hardware qualification remain separate.');
}
if(!status.readyToAttemptSignedBuild)process.exitCode=2;
