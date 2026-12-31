import type Database from 'better-sqlite3';
import type {WorldMemoryObject} from '../../../../types/worldMemory';
import type {ReviewAnswerInput,ReviewOutcome,ReviewReceipt} from '../../../../shared/reviewDecisions';
import {recordAction} from './recordActions';
import {reviewKeys} from './reviewBoard';

/** Answers of Memory Review (22 Dec 2026). Each one goes to the owner of its record (a review status, a merge, a link,
 * an article's projection), so the record, its history and the attention list change together; nothing is kept here.
 * Undo takes back exactly what the receipt names, and refuses when the record changed since. */
export interface ReviewOwner{
 db:Database.Database;
 readObject(id:string):WorldMemoryObject|null;
 confirmObject(id:string,status:'confirmed'|'rejected',note?:string):void;
 reopenObject(id:string,from:'verified'|'rejected'):void;
 decideLink(id:string,decision:'accept'|'reject',note?:string):{relationId?:string};
 reopenLink(id:string,relationId?:string):void;
 joinPair(candidateId:string):{mergeId:string};
 keepPairApart(candidateId:string):void;
 reopenPair(candidateId:string,mergeId?:string):void;
 pairOpen(candidateId:string):boolean;
 addArticle(id:string,sourceOnly:boolean,note?:string):void;
 leaveOutArticle(id:string,note?:string):void;
 removeArticle(id:string):void;
 reopenArticle(id:string):void;
 articleStatus(id:string):string|null;
}
/** Tomorrow at nine in the morning of the server's clock, which is the person's own computer. */
export const laterDate=(now:Date)=>{const at=new Date(now);at.setDate(at.getDate()+1);at.setHours(9,0,0,0);return at.toISOString();};
const fail=(message:string,statusCode=409)=>Object.assign(Error(message),{statusCode});
const split=(ref:string)=>{const at=ref.indexOf(':');return {kind:ref.slice(0,at),id:ref.slice(at+1)};};

export function decideReviewItem(owner:ReviewOwner,input:ReviewAnswerInput,now=new Date()):ReviewOutcome{
 const {kind,id}=split(input.ref),{answer}=input,note=input.note?.trim().slice(0,1000)||undefined;
 const receipt:ReviewReceipt={ref:input.ref,answer},done=(extra:Partial<ReviewReceipt>={}):ReviewOutcome=>({ref:input.ref,ok:true,receipt:{...receipt,...extra}}),already:ReviewOutcome={ref:input.ref,ok:true,already:true};
 const putOff=(itemKey:string,rule:string,objectId?:string,fingerprint='')=>{recordAction(owner.db,{objectId,itemKey,rule,action:'deferred',until:laterDate(now),comment:note,fingerprint,now});return done();};
 if(!id)throw fail('Unknown item.',400);
 if(kind==='record'){
  const object=owner.readObject(id);
  if(!object||object.reviewStatus!=='unreviewed')return already;
  if(answer==='later')return object.metadata.reviewRequired===true?putOff(reviewKeys.record(object.id),'review-required',object.id,String(object.revision)):putOff(reviewKeys.company(object.id),'identity-review',object.id,String(object.revision));
  owner.confirmObject(object.id,answer==='yes'?'confirmed':'rejected',note);
  return done();
 }
 if(kind==='link'){
  const row=owner.db.prepare('SELECT status,source_object_id source FROM intel_world_memory_relation_candidates WHERE id=?').get(id) as {status:string;source:string}|undefined;
  if(!row||row.status!=='review')return already;
  if(answer==='later')return putOff(reviewKeys.link(id),'relation-candidate',row.source,id);
  return done({candidateId:id,...owner.decideLink(id,answer==='yes'?'accept':'reject',note)});
 }
 if(kind==='pair'){
  if(!owner.pairOpen(id))return already;
  if(answer==='later')return putOff(reviewKeys.pair(id),'identity-review');
  if(answer==='yes')return done({candidateId:id,...owner.joinPair(id)});
  owner.keepPairApart(id);return done({candidateId:id});
 }
 if(kind==='article'){
  const status=owner.articleStatus(id);
  if(status!=='pending'&&status!=='failed')return already;
  if(answer==='later')return putOff(reviewKeys.article(id),'news-review');
  if(answer==='yes')owner.addArticle(id,input.sourceOnly===true,note);else owner.leaveOutArticle(id,note);
  return done();
 }
 throw fail('Unknown item.',400);
}

export function undoReviewItem(owner:ReviewOwner,receipt:ReviewReceipt,now=new Date()):ReviewOutcome{
 const {kind,id}=split(receipt.ref),done=(note?:string):ReviewOutcome=>({ref:receipt.ref,ok:true,...(note?{note}:{})});
 if(!id)throw fail('Unknown item.',400);
 if(receipt.answer==='later'){
  const object=kind==='record'?owner.readObject(id):null;
  const itemKey=kind==='record'?(object?.metadata.reviewRequired===true?reviewKeys.record(id):reviewKeys.company(id)):kind==='link'?reviewKeys.link(id):kind==='pair'?reviewKeys.pair(id):reviewKeys.article(id);
  recordAction(owner.db,{objectId:object?.id,itemKey,rule:'review-undo',action:'reopened',now});
  return done();
 }
 if(kind==='record'){
  const object=owner.readObject(id),from=receipt.answer==='yes'?'verified':'rejected';
  if(!object)throw fail('This record is no longer in Memory.',404);
  if(object.reviewStatus==='unreviewed')return done();
  if(object.reviewStatus!==from)throw fail('This record was changed since. Open it to change it again.');
  owner.reopenObject(object.id,from);
  recordAction(owner.db,{objectId:object.id,itemKey:object.metadata.identityReviewRequired===true?reviewKeys.company(object.id):reviewKeys.record(object.id),rule:'review-undo',action:'reopened',now});
  return done();
 }
 if(kind==='link'){owner.reopenLink(id,receipt.relationId);return done();}
 if(kind==='pair'){
  owner.reopenPair(id,receipt.mergeId);
  recordAction(owner.db,{itemKey:reviewKeys.pair(id),rule:'review-undo',action:'reopened',now});
  return done();
 }
 if(kind==='article'){
  const status=owner.articleStatus(id);
  if(receipt.answer==='yes'){
   if(status!=='projected')return done();
   owner.removeArticle(id);
   return done('It is out of Memory again. You find it under Left out.');
  }
  if(status==='skipped')owner.reopenArticle(id);
  return done();
 }
 throw fail('Unknown item.',400);
}
