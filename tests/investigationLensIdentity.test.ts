import assert from 'node:assert/strict';
import {investigationLensSchema,type InvestigationEntityEvidence} from '../src/shared/investigationLens';
import {compileInvestigationLens,investigationLensMatch,matchesInvestigationLens,recordedDateInterval} from '../src/shared/investigationLensMatch';
import {intelInvestigationSchema} from '../src/shared/intelInvestigation';

const lens=investigationLensSchema.parse({terms:[],entities:[{objectId:'harbor-dup',label:'Harbor North Port Authority',kind:'entity'}],publicationRange:{start:'2026-10-01',end:'2026-10-03'}});
const evidence:InvestigationEntityEvidence={graphRevision:3,entities:[{requestedId:'harbor-dup',objectId:'harbor',state:'merged',label:'Harbor North Authority',kind:'entity',aliases:['HNA','Harbor North'],urls:['https://example.com/harbor/reopens'],sourceCount:1,truncated:false}]};
const compiled=compileInvestigationLens(lens,['https://example.com/pinned'],evidence);
const day='2026-10-02T09:00:00Z';
assert.deepEqual(investigationLensMatch(compiled,{text:'Port quiet',date:day,url:'https://www.example.com/harbor/reopens/?utm_campaign=x'}),{basis:'linked',entityId:'harbor',label:'Harbor North Authority'},'linked evidence matches by normalized URL even when the text never names the record');
assert.deepEqual(investigationLensMatch(compiled,{text:'Unrelated',date:day,memoryObjectIds:['harbor-dup']}),{basis:'linked',entityId:'harbor',label:'Harbor North Authority'},'canonical IDs (including the merged requested ID) are identity');
assert.equal(investigationLensMatch(compiled,{text:'Officials at Harbor North said',date:day})?.basis,'name');
assert.equal(investigationLensMatch(compiled,{text:'HNA confirms',date:day})?.basis,'name','short all-caps aliases match with their case');
assert.equal(investigationLensMatch(compiled,{text:'the hna acronym in lower case',date:day}),null,'short aliases never match ordinary lowercase words');
assert.equal(investigationLensMatch(compiled,{text:'Harbor Northern closed',date:day}),null,'names keep word boundaries');
assert.equal(investigationLensMatch(compiled,{text:'Unrelated',date:day,url:'https://example.com/pinned'})?.basis,'pinned');
assert.equal(investigationLensMatch(compiled,{text:'Harbor North',date:'2026-10'}),null,'a month-only date is not inside a three-day range');
assert.equal(investigationLensMatch(compiled,{text:'Harbor North',date:'2026-10-03'})?.basis,'name','a day-precision date inside the range matches');
assert.equal(investigationLensMatch(compiled,{text:'Harbor North'}),null,'unknown dates stay excluded under a publication range');
assert.equal(matchesInvestigationLens({terms:[],publicationRange:{start:'2026-01-01',end:'2026-12-31'}},{text:'x',date:'2026'}),true,'a year inside a whole-year range matches');
assert.deepEqual(recordedDateInterval('2026-02-30'),undefined,'impossible days are unknown, not rolled forward');

const linkedOnly=compileInvestigationLens({...lens,entityMatch:'linked'},[],evidence);
assert.equal(investigationLensMatch(linkedOnly,{text:'Harbor North Authority statement',date:day}),null,'linked-only scope ignores name matches');
assert.equal(investigationLensMatch(linkedOnly,{text:'x',date:day,url:'https://example.com/harbor/reopens'})?.basis,'linked');

const pending=compileInvestigationLens({...lens,publicationRange:undefined},[],null);
assert.equal(investigationLensMatch(pending,{text:'Harbor North Port Authority update'})?.basis,'name','before evidence loads, the saved label still scopes by name');
const deleted=compileInvestigationLens({...lens,publicationRange:undefined},[],{graphRevision:4,entities:[{...evidence.entities[0],state:'deleted',urls:[]}]});
assert.equal(investigationLensMatch(deleted,{text:'Harbor North Authority'}),null,'a removed record contributes neither evidence nor names');

assert.equal(investigationLensMatch(compileInvestigationLens({terms:['ai'],entities:[]}),{text:'AI policy'})?.basis,'phrase','explicit operator phrases keep their case-insensitive literal semantics at any length');
assert.equal(investigationLensMatch(compileInvestigationLens({terms:[]}),{text:'anything'})?.basis,'phrase','no subjects means no subject filter');
assert.equal(investigationLensSchema.safeParse({terms:[],entities:[lens.entities![0],lens.entities![0]]}).success,false,'a record is selected once');
assert.equal(investigationLensSchema.safeParse({terms:[],entities:[{objectId:'x',label:'X',kind:'source'}]}).success,false,'only investigable record kinds');
const legacy=intelInvestigationSchema.parse({version:'intel-investigation/v1',revision:2,focus:{terms:['Harbor North'],publicationRange:{start:'2026-10-01',end:'2026-10-03'}},annotations:[]});
assert.deepEqual(legacy.focus,{terms:['Harbor North'],publicationRange:{start:'2026-10-01',end:'2026-10-03'}},'saved investigations from earlier builds parse unchanged');
console.log('Investigation lens identity, linked evidence, name precision and date precision passed.');

assert.equal(investigationLensMatch(compileInvestigationLens({terms:['Saudi Arabia']}),{text:'Saudi-Arabia reports'})?.basis,'phrase','hyphenated typography preserves complete phrases');
assert.equal(investigationLensMatch(compileInvestigationLens({terms:['Saudi Arabia']}),{text:'Saudi  Arabia reports'})?.basis,'phrase','repeated whitespace is presentation, not a different phrase');
assert.equal(investigationLensMatch(compileInvestigationLens({terms:[]},['https://example.com/pinned']),{text:'Unrelated article',url:'https://example.com/elsewhere'}),null,'pin-only scope must not silently become all subjects');
assert.equal(investigationLensMatch(compileInvestigationLens({terms:[]},[],evidence,['harbor-dup']),{text:'',memoryObjectIds:['harbor']})?.basis,'linked','a pinned Memory record follows its surviving ID');
assert.equal(investigationLensMatch(deleted,{text:'',memoryObjectIds:['harbor']}),null,'deleted identities are not linked matches');
