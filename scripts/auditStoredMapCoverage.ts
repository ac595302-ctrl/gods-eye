/** Read-only bounded public news sample; no live large Neural graph query or memory mutation. */
import Database from 'better-sqlite3';import fs from 'node:fs/promises';import path from 'node:path';import {execFileSync} from 'node:child_process';import crypto from 'node:crypto';import os from 'node:os';import {pathToFileURL} from 'node:url';
import {resolveNewsLocationDetailed as current,warmNewsCityGazetteer} from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';
if(!process.argv.includes('--stored-public-sample'))throw Error('Explicit --stored-public-sample required.');
await warmNewsCityGazetteer();
const profile=process.env.GODS_EYE_PROFILE_WORKSPACE_DB||path.join(os.homedir(),'Library/Application Support/GodsEyeDesktopPreview/data/workspace.sqlite');
const baselinePath=path.resolve('src/features/world-map/runtime/geographic-data/.oct12-baseline-'+crypto.randomUUID()+'.ts');
await fs.writeFile(baselinePath,execFileSync('git',['show','e6be08d:src/features/world-map/runtime/geographic-data/newsGeoExtraction.ts'],{maxBuffer:400000}));
const db=new Database(profile,{readonly:true,fileMustExist:true});
try{const {resolveNewsLocationDetailed:before}=await import(pathToFileURL(baselinePath).href);const articles=db.prepare('select r.title,r.summary,r.content,r.language from intel_news_articles a join intel_news_article_revisions r on r.id=a.current_revision_id order by a.last_observed_at desc limit 500').all() as Array<{title:string;summary:string;content:string;language:string}>;
 const stats=(resolver:typeof current)=>{const start=performance.now(),regions:Record<string,number>={},places=new Set<string>();let resolved=0,city=0,approximate=0;for(const article of articles){const result=resolver({title:article.title,summary:article.summary,content:article.content?.slice(0,2000)});if(!result)continue;resolved++;if(result.precision==='city')city++;if(result.needsAIReview)approximate++;regions[result.region]=(regions[result.region]||0)+1;places.add(result.label);}return {resolved,explicitCityPrecision:city,approximate,uniquePlaces:places.size,regions,ms:Math.round(performance.now()-start)};};
 const results={scope:'Read-only latest 500 stored public canonical articles, bounded 2000-character body. Resolution counts are coverage, not an accuracy ground-truth score. Acquisition/raw receipts/profile unchanged.',sample:articles.length,english:articles.filter(article=>article.language==='en').length,before:stats(before),after:stats(current)};
 await fs.writeFile('output/ask-ai-repair/oct12-stored-map-coverage-audit.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results));
}finally{db.close();await fs.unlink(baselinePath);}
