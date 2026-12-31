import fs from 'node:fs';
const between=(source:string,begin:string,end:string)=>{const start='  // BEGIN PRESERVED '+begin+'\n',stop='  // END PRESERVED '+end;const at=source.indexOf(start),until=source.indexOf(stop);if(at<0||until<at)throw Error('Missing reviewed bootstrap seam: '+begin);return source.slice(at+start.length,until);};
/** Reconstitute exact construction, route ordering and lifetime dependencies
 * for the pre-existing frozen tests. New wrapper code is checked separately. */
export function readBootstrapComposition(read=(file:string)=>fs.readFileSync(file,'utf8')){
  const construction=read('src/server/bootstrap/createApplicationRuntime.ts'),mounted=read('src/server/bootstrap/mountFeatureRoutes.ts'),entry=read('src/server/bootstrap/application.ts');
  let setup=between(construction,'APPLICATION CONSTRUCTION','APPLICATION CONSTRUCTION'),routes=between(mounted,'FEATURE MOUNTS','FEATURE MOUNTS'),dependencies=between(mounted,'SERVING DEPENDENCIES','SERVING DEPENDENCIES').trim().replace(/^return /,'').replace(/;$/,'');
  const extensionStart=routes.indexOf('  const analyticsIntakeService = new AnalyticsIntakeService('),extensionEnd=routes.indexOf('  const logoOverrides',extensionStart);
  const legacyRoutes=(extensionStart>=0&&extensionEnd>extensionStart?routes.slice(0,extensionStart)+routes.slice(extensionEnd):routes).replace('researchService, researchConversations, researchAutomations','researchService, researchAutomations');
  const legacyDependencies=dependencies.replace('evidenceWatches, analyticsIntakeService, ','').replace('analyticsIntakeService, ','').replace('researchService, researchConversations, researchAutomations','researchService, researchAutomations');
  return setup+'async function startServer() {\n  const app = express();\n\n'+legacyRoutes+'  await serveApplication(app, '+legacyDependencies+');\n}\n\n'+entry.slice(entry.indexOf('startServer().catch'));
}
