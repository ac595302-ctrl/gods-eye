import assert from 'node:assert/strict';import {coverageAffinity,coveragePairAffinity} from '../src/features/neural-map/ui/neuralCoverageGroups';
const pairs:[string,string,boolean,string[]?][]=[
 ['Microsoft shares climb after quarterly earnings beat estimates','Google shares climb after quarterly earnings beat estimates',false,['Microsoft','Google']],
 ['Apple unveils satellite messaging service for emergency response','Samsung unveils satellite messaging service for emergency response',false,['Apple','Samsung']],
 ['Nvidia expands liquid cooling chip factory in Arizona','Nvidia Arizona chip factory expands liquid cooling capacity',true,['Nvidia']],
 ['Harbor North closes Valencia container terminal after warehouse fire','Warehouse fire closes Harbor North container terminal in Valencia',true,['Harbor North']],
 ['MLB proposes shorter regular season with expanded playoffs','Soccer teams qualify for World Cup after playoff draw',false],
 ['Sports roundup: soccer baseball basketball latest results','Sports roundup: MLB NBA NFL latest headlines',false],
 ['FBI seizes Flax Typhoon hacking tools and domains','FBI disrupts Flax Typhoon hacking tools in cyberattacks',true],
 ['Webb reveals infrared Carina nebula in telescope images','Webb telescope infrared images reveal Carina nebula',true],
 ['Trump visits Russia for scheduled talks','Russia criticizes Trump over trade policy',false,['Trump','Russia']],
 ['Puerto Valencia cierra terminal tras incendio','Incendio en terminal del puerto Valencia',true],
 ['Acme recalls lithium battery chargers after overheating reports','Lithium battery chargers recalled by Acme after overheating',true,['Acme']],
 ['Delta shares fall after quarterly revenue misses estimates','United shares fall after quarterly revenue misses estimates',false,['Delta','United']],
 ['Harbor North reopens container terminal after warehouse fire','Harbor North container terminal closes following warehouse fire',true,['Harbor North']],
 ['Kenya signs trade framework with Japan','Brazil wins soccer match against Japan',false,['Kenya','Japan','Brazil']],
 ['Mercury samples reveal sulfur crystals in crater deposits','Mercury spacecraft finds sulfur crystals in crater deposits',true],
 ['Harbor North files bankruptcy after copper shipments halted','Harbor North sponsors annual city music festival',false,['Harbor North']],
];
let tp=0,tn=0,fp=0,fn=0;for(const [index,[a,b,expected,actors=[]]]of pairs.entries()){
 const doc=(id:string,name:string)=>({id,name,entity:{type:'document',metadata:{publishedAt:'2026-10-16T12:00:00Z'}}});const left=doc('a',a),right=doc('b',b),context=coverageAffinity([left,right,...actors.map(name=>({id:name,name,entity:{type:'organization'}}))]);const actual=coveragePairAffinity(left,right,context).score>0;if(actual&&expected)tp++;else if(!actual&&!expected)tn++;else if(actual)fp++;else fn++;assert.equal(actual,expected,`Curated synthetic case ${index}: ${a} / ${b}`);
}
console.log(`Curated synthetic Story evaluation: ${pairs.length} pairs; TP=${tp} TN=${tn} FP=${fp} FN=${fn}. This is a regression fixture, not a population accuracy estimate or semantic-model claim.`);
