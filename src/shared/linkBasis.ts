/** Why a recorded link exists, in plain words (22 Nov 2026). The reason is read from what the link's producer
 * stored, never inferred: a shared identifier, membership in a saved view, a citation, the publisher's own tag, a
 * name in the text, or a model's extraction from a quoted passage. Review state is separate from the basis. */
export type LinkBasisKind='identifier'|'membership'|'citation'|'publisher-tag'|'topic-rule'|'named'|'model'|'recorded';
export interface LinkBasis{kind:LinkBasisKind;label:string;review:'confirmed'|'rejected'|'unreviewed';
 /** Deterministic links come from identifiers, membership or explicit tags; model links from an extraction. */
 deterministic:boolean;
 /** The reason and its review state as one line: "Extracted by a model from a quoted passage · unreviewed". */
 text:string}
interface LinkLike{relationType:string;status?:string;metadata?:Record<string,unknown>|null;evidence?:Array<Record<string,unknown>>|null}

const APP:Record<string,string>={'stock-desk':'Stock Desk','neural-map':'Neural Map','world-map':'World Map','global-feed':'Global Feed','article-reader':'Article Reader'};
const text=(value:unknown)=>typeof value==='string'?value.trim():'';
const REGISTRY:Record<string,string>={geonames:'GeoNames registry',worldbank:'World Bank country list'};

export function linkBasis(link:LinkLike):LinkBasis{
 const metadata=link.metadata||{},basis=text(metadata.basis),evidence=Array.isArray(link.evidence)?link.evidence:[];
 const review:LinkBasis['review']=link.status==='rejected'?'rejected':link.status==='verified'||metadata.operatorReviewed===true?'confirmed':'unreviewed';
 const make=(kind:LinkBasisKind,label:string):LinkBasis=>{const deterministic=!['model','recorded'].includes(kind);
  return {kind,label,review,deterministic,text:label+(review==='confirmed'?' · you confirmed':review==='rejected'?' · rejected':deterministic?'':' · unreviewed')};};
 if(basis==='provider_profile_assertion'||text(metadata.identityBasis)==='shared_identifier')return make('identifier','Same identifier in a provider profile');
 // Hierarchy links (27 Nov 2026): a registry's own codes (GeoNames, the World Bank country list) are deterministic.
 const hierarchy=metadata.hierarchy&&typeof metadata.hierarchy==='object'?metadata.hierarchy as Record<string,unknown>:null;
 if(basis==='operator'||text(hierarchy?.basis)==='operator')return make('recorded','Recorded by the operator');
 if(hierarchy&&text(hierarchy.basis)==='registry'){
  const record=hierarchy.registryRecord&&typeof hierarchy.registryRecord==='object'?hierarchy.registryRecord as Record<string,unknown>:{};
  return make('identifier',`From the ${REGISTRY[text(record.namespace)]||'registry'}’s own codes`);
 }
 // Dataset figures on a place: the publisher's own value, or a count over the publisher's rows.
 if(link.relationType==='describes'&&basis==='publisher_value')return make('citation','The publisher’s own figure');
 if(link.relationType==='describes'&&basis==='calculation')return make('citation','Counted from the publisher’s rows');
 if(basis==='explicit_snapshot_membership')return make('membership',`Member of a saved ${APP[text(metadata.sourceApp)]||'feature'} view`);
 if(basis==='explicit_citation')return make('citation','Cited as a source');
 if(/^source_supported_model_/.test(basis)||text(metadata.modelRoute))return make('model','Extracted by a model from a quoted passage');
 if(link.relationType==='tagged_with'){
  const tag=evidence.find(entry=>entry&&entry.field==='rss-category');
  if(tag)return make('publisher-tag',`The publisher’s own category “${text(tag.text).slice(0,60)}”`);
  if(text(metadata.canonicalTopicClassifierVersion))return make('topic-rule','Matched by the topic rules');
 }
 if(link.relationType==='mentions'&&text(metadata.relationContext)==='publisher_credit')return make('named','Credited as the publisher');
 if(link.relationType==='mentions'&&(text(metadata.automaticPolicyId)||text(metadata.identityPolicy)))return make('named','Named in the source text');
 return make('recorded','Recorded link, no stated basis');
}
