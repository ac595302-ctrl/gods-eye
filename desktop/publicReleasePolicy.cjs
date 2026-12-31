// Public-distribution preflight is deliberately separate from local Preview.
// This module accepts an environment object so tests never inspect real secrets.
const present=(value)=>typeof value==='string'&&!!value.trim();
function publicReleaseReadiness({platform,version,env}){
 const blockers=[];
 if(!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)||version==='0.0.0')blockers.push('Set a deliberate public release version.');
 if(platform==='darwin'){
  if(!present(env.CSC_NAME)||!env.CSC_NAME.startsWith('Developer ID Application:'))blockers.push('A Developer ID Application signing identity is required; ad-hoc signing is a local preview only.');
  const appleId=['APPLE_ID','APPLE_APP_SPECIFIC_PASSWORD','APPLE_TEAM_ID'].every(key=>present(env[key]));
  const apiKey=['APPLE_API_KEY','APPLE_API_KEY_ID','APPLE_API_ISSUER'].every(key=>present(env[key]));
  const keychain=['APPLE_KEYCHAIN','APPLE_KEYCHAIN_PROFILE'].every(key=>present(env[key]));
  if(!appleId&&!apiKey&&!keychain)blockers.push('Configure one complete notarization credential method in the release environment.');
 }else if(platform==='win32'){
  if(!present(env.CSC_LINK)||!present(env.CSC_KEY_PASSWORD))blockers.push('Configure the Windows signing certificate and its password in the release environment.');
 }else if(platform!=='linux')blockers.push('Unsupported release platform.');
 return{platform,version,readyToAttemptSignedBuild:!blockers.length,blockers,note:'Configuration presence is not release qualification. Verify signatures/notarization on the exact installer and run packaged smoke plus account/hardware checks on each target OS. No credentials are returned.'};
}
module.exports={publicReleaseReadiness};
