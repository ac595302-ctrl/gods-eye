const base=require('./builder.cjs');
const {publicReleaseReadiness}=require('./publicReleasePolicy.cjs');
const version=require('./package.json').version;
const status=publicReleaseReadiness({platform:process.platform,version,env:process.env});
if(!status.readyToAttemptSignedBuild)throw Error(status.blockers.join('\n'));
module.exports={...base,forceCodeSigning:process.platform!=='linux',artifactName:'GodsEye-${version}-${os}-${arch}.${ext}',
 mac:{...base.mac,identity:process.env.CSC_NAME,hardenedRuntime:true,notarize:true},
 // No automatic publishing/updater is configured by this candidate path.
 publish:null,
};
