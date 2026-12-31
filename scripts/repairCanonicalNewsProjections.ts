import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

/** Recovery uses the running server's registered writer, never a second runtime
 * constructor (which would reclaim leases/seed state). Default is read-only. */
const args=process.argv.slice(2), filename=args.find(arg=>!arg.startsWith('--'));
if(!filename||!path.isAbsolute(filename))throw new Error('Supply the exact absolute runtime database path; add --apply only after reviewing the dry run.');
if(args.some(arg=>arg.startsWith('--')&&!['--apply'].includes(arg)))throw new Error('Only --apply is supported. Recovery is bounded to 100 already-approved failed projections.');
const db=new Database(filename,{readonly:true,fileMustExist:true});
const rows=db.transaction(()=>db.prepare(`SELECT p.id,p.revision_id,p.reviewed_by,p.updated_at,p.error
  FROM intel_news_memory_projections p JOIN intel_news_article_revisions r ON r.id=p.revision_id
  WHERE p.status='failed' AND p.review_status='approved'
  ORDER BY p.id LIMIT 101`).all())() as {id:string;revision_id:string;reviewed_by:string;updated_at:string;error:string}[];
if(rows.length>100){db.close();throw new Error('More than 100 failed projections: review a smaller operator-selected cohort instead of an unbounded repair.');}
const digest=createHash('sha256').update(JSON.stringify(rows)).digest('hex');
const counts=rows.reduce<Record<string,number>>((counts,row)=>{const reason=/Idempotency/.test(row.error)?'delivery-identity':/disk is full|open database/.test(row.error)?'storage':'other';counts[reason]=(counts[reason]||0)+1;return counts;},{});
console.log(JSON.stringify({dryRun:!args.includes('--apply'),snapshot:digest,approvedFailed:rows.length,counts,pendingAndRejected:'untouched',graphPromotion:'never'},null,2));
try{
 if(args.includes('--apply')&&rows.length){
  const stamp=new Date().toISOString().replace(/[:.]/g,'-');
  const backup=path.join(path.dirname(filename),`${path.basename(filename)}.pre-world-view-repair-${stamp}.bak`);
  if(fs.existsSync(backup))throw new Error('Backup path already exists; no writes attempted.');
  await db.backup(backup);fs.chmodSync(backup,0o600);
  console.log(JSON.stringify({backup,permission:'0600',records:rows.length}));
  const base='http://127.0.0.1:3000';let repaired=0;
  for(const row of rows){
   const detailResponse=await fetch(`${base}/api/news/canonical/projections/${encodeURIComponent(row.id)}`,{signal:AbortSignal.timeout(15_000)});
   if(!detailResponse.ok)throw new Error(`Recovery preflight failed (${detailResponse.status}); no further writes attempted.`);
   const detail=await detailResponse.json() as any, projection=detail.item?.projection;
   if(projection?.status==='projected')continue;
   if(projection?.status!=='failed'||projection.reviewStatus!=='approved'||detail.item?.revision?.id!==row.revision_id||projection.updatedAt!==row.updated_at)throw new Error('Recovery cohort changed since the dry run; stop and inspect before continuing.');
   const response=await fetch(`${base}/api/news/canonical/projections/${encodeURIComponent(row.id)}/review`,{method:'POST',headers:{'Content-Type':'application/json',Origin:base},
    body:JSON.stringify({decision:'retry',operatorLabel:'Approved evidence recovery',expectedRecovery:{revisionId:row.revision_id,updatedAt:row.updated_at,reviewedBy:row.reviewed_by},reason:`Recover an already-approved failed projection; dry-run ${digest}. Preserve source authority and original revision; no graph promotion.`}),signal:AbortSignal.timeout(30_000)});
   if(!response.ok)throw new Error(`Registered recovery failed (${response.status}); stop and inspect before continuing. Backup remains available.`);
   const result=await response.json() as any;
   if(result.item?.projection?.status!=='projected'||result.item?.revision?.id!==row.revision_id)throw new Error('Recovery result did not attest the expected revision.');
   repaired++;
  }
  console.log(JSON.stringify({repaired,backup,graphPromotion:false}));
 }
}finally{db.close();}
