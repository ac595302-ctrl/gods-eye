import fs from 'node:fs';import path from 'node:path';import dotenv from 'dotenv';
import {createEnvironmentFileStore} from '../src/features/settings/server/environmentFile';
const argument=(name:string)=>process.argv.find(value=>value.startsWith(`--${name}=`))?.slice(name.length+3);
const source=argument('source'),profile=argument('profile');
if(!source||!profile||!path.isAbsolute(source)||!path.isAbsolute(profile)||!process.argv.includes('--approve-maps-only'))throw Error('Explicit source, desktop profile and Maps-only approval are required.');
const stat=fs.lstatSync(source),profileStat=fs.lstatSync(profile);
if(stat.isSymbolicLink()||!stat.isFile()||stat.size>1024*1024||profileStat.isSymbolicLink()||!profileStat.isDirectory())throw Error('Unsafe source or desktop profile.');
const config=path.join(profile,'config');fs.mkdirSync(config,{recursive:true,mode:0o700});const directory=fs.lstatSync(config);if(!directory.isDirectory()||directory.isSymbolicLink())throw Error('Unsafe desktop config directory.');
const target=path.join(config,'.env.local');
if(fs.existsSync(target)&&(!fs.lstatSync(target).isFile()||fs.lstatSync(target).isSymbolicLink()))throw Error('Unsafe desktop configuration file.');
const prior=fs.existsSync(target)?dotenv.parse(fs.readFileSync(target)):{};
if(prior.VITE_GOOGLE_MAPS_API_KEY||prior.GOOGLE_MAPS_API_KEY){console.log(JSON.stringify({copied:false,alreadyConfigured:true}));}
else{
  const values=dotenv.parse(fs.readFileSync(source)),key=values.VITE_GOOGLE_MAPS_API_KEY||values.GOOGLE_MAPS_API_KEY;
  if(!key?.trim())throw Error('No existing Maps key is configured. No new key was created.');
  createEnvironmentFileStore({directory:()=>config,allowedKeys:['VITE_GOOGLE_MAPS_API_KEY'],environment:{}}).writeLocalEnvValues({VITE_GOOGLE_MAPS_API_KEY:key.trim()});
  const verified=dotenv.parse(fs.readFileSync(target));if(verified.VITE_GOOGLE_MAPS_API_KEY!==key.trim())throw Error('Maps-only setup could not be verified.');
  console.log(JSON.stringify({copied:true,onlyProvider:'Google Maps',destination:target,otherCredentialsCopied:false}));
}
