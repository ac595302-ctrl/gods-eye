import type {NodeSceneSpec} from '../../../shared/nodeSceneSpec';

/** A worked example of the language models write in, composed part by part. It's general knowledge of
 * the layout of a turbofan and not any real engine's design, so it says it's an illustration. */
export function turbofanSpec():NodeSceneSpec{
 const parts:NodeSceneSpec['parts']=[];
 const add=(id:string,label:string,group:string,shape:NodeSceneSpec['parts'][number]['shape'],size:[number,number,number],at:[number,number,number],count:number,rotate:[number,number,number]=[0,0,90],role='')=>parts.push({id,label,group,shape,size,at,rotate,count:count*2,details:role?[['Job',role]]:[]});
 // The long axis runs along x. A cylinder is built along y, so 90 degrees about z lays it along x.
 add('spinner','Spinner','fan','cone',[.5,.55,.5],[-1.75,0,0],220,[0,0,90],'Smooths air into the fan');
 for(let blade=0;blade<22;blade+=1){const angle=blade/22*360,radian=angle*Math.PI/180;add(`fan-${blade}`,`Fan blade ${blade+1}`,'fan','box',[.1,.72,.02],[-1.42,Math.cos(radian)*.5,Math.sin(radian)*.5],70,[angle,0,0],'Moves most of the air around the core');}
 add('nacelle-front','Intake lip','nacelle','torus',[1.92,.14,1.92],[-1.62,0,0],420,[0,0,90],'Guides air into the fan');
 add('nacelle','Nacelle','nacelle','cylinder',[1.9,1.5,1.9],[-.9,0,0],1500,[0,0,90],'Outer casing around the bypass air');
 add('bypass-exit','Bypass nozzle','nacelle','torus',[1.62,.05,1.62],[-.14,0,0],240,[0,0,90],'Where bypass air leaves');
 for(let stage=0;stage<6;stage+=1)add(`lpc-${stage}`,`Compressor stage ${stage+1}`,'compressor','disc',[.86-stage*.06,.01,.86-stage*.06],[-1.05+stage*.14,0,0],170,[0,0,90],'Squeezes the core air');
 add('core-casing','Core casing','core','cylinder',[.62,1.75,.62],[-.05,0,0],900,[0,0,90],'Holds the hot section');
 add('combustor','Combustion chamber','combustion','torus',[.56,.24,.56],[.28,0,0],700,[0,0,90],'Burns fuel in the compressed air');
 for(let stage=0;stage<4;stage+=1)add(`turbine-${stage}`,`Turbine stage ${stage+1}`,'turbine','disc',[.5+stage*.06,.01,.5+stage*.06],[.58+stage*.14,0,0],170,[0,0,90],'Takes energy from the hot gas to drive the fan and compressor');
 add('shaft','Shaft','core','cylinder',[.09,2.7,.09],[-.3,0,0],300,[0,0,90],'Connects turbine to compressor and fan');
 add('tailcone','Tail cone','turbine','cone',[.36,.62,.36],[1.3,0,0],220,[0,0,-90],'Shapes the exhaust');
 add('core-nozzle','Core nozzle','turbine','cylinder',[.56,.5,.5],[1.08,0,0],340,[0,0,90],'Where hot gas leaves');
 return {version:1,title:'Turbofan engine',summary:'One dot per surface sample, grouped by what each part does.',space:'object',
  basis:{kind:'illustration',note:'A general layout of a turbofan, written as an example of the scene language. It isn\'t a real engine\'s design or dimensions.'},
  groups:[{id:'fan',label:'Fan',material:'metal'},{id:'nacelle',label:'Nacelle',material:'metal'},{id:'compressor',label:'Compressor',material:'metal'},{id:'core',label:'Core and shaft',material:'metal'},{id:'combustion',label:'Combustion',material:'emissive'},{id:'turbine',label:'Turbine and exhaust',material:'metal'}],
  parts,points:[],links:[],arrangements:[
   {id:'built',label:'Assembled',description:'Air moves from the fan on the left to the exhaust on the right. Drag to turn it.',axes:[{label:'Front to back'}],layout:'as-built'},
   {id:'apart',label:'Pulled apart',description:'Each part moved away from the centre, to see what is inside.',axes:[{label:'Not to scale when apart'}],layout:'apart'},
   {id:'count',label:'What it is made of',description:'One block per group. A block\'s size is how many dots that group has, which follows this example and not real mass.',axes:[{label:'Group'},{label:'Dots'}],layout:'by-group'},
  ]};
}

/** A second worked example, in fewer lines because the language can repeat and follow a route. */
export function suspensionBridgeSpec():NodeSceneSpec{
 const main=1000,side=300,deckY=70,towerTop=210,sag=(x:number)=>deckY+12+(towerTop-deckY-12)*Math.pow(2*x/main,2);
 const cable=(z:number):[number,number,number][]=>[[-main/2-side,deckY-6,z],...Array.from({length:41},(_,index):[number,number,number]=>{const x=-main/2+index/40*main;return [x,sag(x),z];}),[main/2+side,deckY-6,z]];
 const parts:NodeSceneSpec['parts']=[
  {id:'deck',label:'Deck',group:'deck',shape:'box',size:[main+2*side,4,28],at:[0,deckY,0],count:2600,details:[['Job','Carries traffic and hands its weight to the hangers']]},
  {id:'water',label:'Water level',group:'ground',shape:'plane',size:[main+2*side+120,1,240],at:[0,0,0],count:900,details:[]},
 ];
 for(const z of [-14,14]){
  parts.push({id:`cable${z}`,label:'Main cable',group:'cable',shape:'path',size:[1,1,1],at:[0,0,0],count:1500,path:cable(z),details:[['Job','Takes the load in tension and carries it over the towers']]});
  for(const x of [-main/2,main/2]){
   parts.push({id:`tower${x}${z}`,label:'Tower leg',group:'tower',shape:'box',size:[12,towerTop+6,8],at:[x,towerTop/2,z],count:520,details:[['Job','Turns the cables\' pull into compression, down to the foundation']]});
  }
 }
 for(const x of [-main/2,main/2])for(const y of [120,200])parts.push({id:`strut${x}${y}`,label:'Tower strut',group:'tower',shape:'box',size:[10,8,28],at:[x,y,0],count:120,details:[]});
 for(const x of [-main/2,main/2])parts.push({id:`pier${x}`,label:'Foundation',group:'ground',shape:'cylinder',size:[34,deckY-6,44],at:[x,(deckY-6)/2,0],count:300,details:[['Job','Takes the towers\' load into the seabed']]});
 for(const x of [-main/2-side,main/2+side])parts.push({id:`anchor${x}`,label:'Anchorage',group:'anchor',shape:'box',size:[46,deckY,50],at:[x,deckY/2-6,0],count:520,details:[['Job','Holds the cable ends against their pull']]});
 // Hangers follow the curve, so each is its own short route rather than one repeated copy.
 for(const z of [-14,14])for(let index=2;index<40;index+=1){const x=-main/2+index/40*main;parts.push({id:`hanger-${z}-${index}`,label:'Hanger',group:'hanger',shape:'path',size:[1,1,1],at:[0,0,0],count:14,path:[[x,deckY,z],[x,sag(x),z]],details:[['Job','Hangs the deck from the main cable']]});}
 return {version:1,title:'Suspension bridge',summary:'One dot per surface sample, grouped by the job each part does.',space:'object',
  basis:{kind:'illustration',note:'A general layout with round-number proportions, written as an example of the scene language. It isn\'t any real bridge, and it isn\'t a structural calculation.'},
  groups:[{id:'deck',label:'Deck'},{id:'hanger',label:'Hangers'},{id:'cable',label:'Main cables'},{id:'tower',label:'Towers'},{id:'anchor',label:'Anchorages'},{id:'ground',label:'Water and foundations'}],
  parts,points:[],links:[],arrangements:[
   {id:'built',label:'The bridge',description:'A load on the deck goes up the hangers, along the cables, then down the towers and into the anchorages. Open any dot for its job.',axes:[{label:'Along the span'},{label:'Height'}],layout:'as-built'},
   {id:'apart',label:'Pulled apart',description:'Each part moved away from the centre, to separate the deck, cables and towers.',axes:[{label:'Not to scale when apart'}],layout:'apart'},
   {id:'parts',label:'What it is made of',description:'One block per kind of part. Size is how many dots that kind has in this example, not its real mass.',axes:[{label:'Kind of part'},{label:'Dots'}],layout:'by-group'},
  ]};
}
