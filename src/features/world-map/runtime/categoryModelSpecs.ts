import { populationColumnScale } from './populationColumns';
import type {NodeSceneSpec} from '../../../shared/nodeSceneSpec';
import type {MapModelCategory} from './categoryModels';

/** The Node Engine construct drawn for each World Map category (see categoryModels.ts). Kept apart from the category
 * rules so the map's default view does not load the model definitions: only the overlay renderer, which loads on
 * demand, imports this file (World Map default-view budget, 27 Nov 2026). */

type Part=NodeSceneSpec['parts'][number];
const SYMBOL_NOTE='A symbol for this kind of record, drawn where the record says it is. It is not a picture of the place and its size is not a measurement.';
const part=(id:string,group:string,shape:Part['shape'],size:[number,number,number],at:[number,number,number],extra:Partial<Part>={}):Part=>
 ({id,label:id.replace(/-/g,' '),group,shape,size,at,count:400,details:[],...extra} as Part);
const spec=(title:string,summary:string,groups:NodeSceneSpec['groups'],parts:Part[],note=SYMBOL_NOTE):NodeSceneSpec=>({
 version:1,title,summary,space:'object',units:'m',basis:{kind:'illustration',note},groups,parts,points:[],links:[],
 arrangements:[{id:'as-built',label:'As built',description:'The model as it stands on the map.',axes:[{label:'Height'}],layout:'as-built'}]});

export const CATEGORY_MODELS:Record<MapModelCategory,NodeSceneSpec>={
 earthquake:spec('Earthquake epicentre','Three stepped rings around a point turned down to the reported epicentre.',
  [{id:'ripple',label:'Ripples',color:'#d9805f',material:'matte'},{id:'pin',label:'Epicentre',color:'#f4c3ad',material:'plastic'}],[
  part('outer-ring','ripple','cylinder',[20,.5,20],[0,.25,0]),
  part('middle-ring','ripple','cylinder',[13,.5,13],[0,.9,0],{color:'#e39274'}),
  part('inner-ring','ripple','cylinder',[7,.5,7],[0,1.55,0],{color:'#eda78c'}),
  part('pin','pin','cone',[3.2,6,3.2],[0,5.2,0],{rotate:[180,0,0]}),
 ]),
 volcano:spec('Volcano','A cone with a lit crater, for a volcanic event.',
  [{id:'rock',label:'Rock',color:'#5d4c45',material:'matte'},{id:'lava',label:'Crater',color:'#e8643f',material:'emissive'}],[
  part('cone','rock','revolve',[16,9,16],[0,0,0],{outline:[[0,0],[8,0],[2.4,8.6],[1.7,8.2],[0,8.2]]}),
  part('crater','lava','cylinder',[3.6,.35,3.6],[0,8.3,0]),
 ]),
 wildfire:spec('Wildfire','Three flames over an ember bed, for a wildfire event.',
  [{id:'flame',label:'Flames',color:'#ef8a3c',material:'emissive'},{id:'ember',label:'Embers',color:'#6b3125',material:'matte'}],[
  part('ember-bed','ember','cylinder',[12,.6,12],[0,.3,0]),
  part('main-flame','flame','cone',[5,11,5],[0,6,0]),
  part('left-flame','flame','cone',[3.4,7,3.4],[-3,4,1],{color:'#e2593b'}),
  part('right-flame','flame','cone',[3,6,3],[2.8,3.6,-1.2],{color:'#f6bd55'}),
 ]),
 storm:spec('Severe storm','Two broad cloud bands above a smaller position marker.',
  [{id:'cloud',label:'Storm cloud',color:'#9ecbe8',material:'matte'},{id:'position',label:'Reported position',color:'#dbeefa',material:'matte'}],[
  part('position','position','cylinder',[4.2,.8,4.2],[0,.4,0]),
  part('lower-cloud','cloud','cylinder',[18,2.6,10],[0,5.6,0]),
  part('upper-cloud','cloud','cylinder',[13,2.8,9],[0,8.2,0],{color:'#c6e2f4'}),
 ],'A symbol for a reported severe storm. It is not a measurement of its weather system, current intensity, wind field or impact area.'),
 ice:spec('Sea and lake ice','Broken slabs of ice, for a sea or lake ice event.',
  [{id:'ice',label:'Ice',color:'#d8edf6',material:'matte'}],[
  part('large-slab','ice','box',[12,1.2,8],[0,.6,0],{rotate:[0,12,0]}),
  part('middle-slab','ice','box',[7,1,5],[6,.5,6],{rotate:[0,-24,0],color:'#bfe0ee'}),
  part('small-slab','ice','box',[4.5,.9,3.5],[-6.5,.45,5],{rotate:[0,38,0],color:'#a9d4e6'}),
 ]),
 flood:spec('Flood','Water over a ground line, with a depth post, for a flood event.',
  [{id:'water',label:'Water',color:'#3f82b5',material:'glass'},{id:'post',label:'Depth post',color:'#d9e2e8',material:'plastic'}],[
  part('water','water','cylinder',[18,1.4,18],[0,.7,0]),
  part('post','post','box',[.8,7,.8],[3,3.5,-2]),
  part('mark','water','box',[1.4,.4,1.4],[3,5.2,-2],{color:'#5aa0d0'}),
 ]),
 natural_event:spec('Natural event','A marker post with a flag, for a natural event of another kind.',
  [{id:'post',label:'Post',color:'#c7d2da',material:'plastic'},{id:'flag',label:'Flag',color:'#e4b984',material:'matte'}],[
  part('base','post','cylinder',[4,.6,4],[0,.3,0]),
  part('pole','post','cylinder',[.6,10,.6],[0,5.6,0]),
  part('flag','flag','box',[3.6,2.2,.25],[1.9,9.3,0]),
 ]),
 fire_detection:spec('Fire detection','One flame on a heat mark, for a satellite thermal detection.',
  [{id:'flame',label:'Flame',color:'#f19a45',material:'emissive'},{id:'heat',label:'Heat mark',color:'#7a3a28',material:'matte'}],[
  part('heat','heat','cylinder',[6,.4,6],[0,.2,0]),
  part('flame','flame','cone',[2.8,6.5,2.8],[0,3.65,0]),
 ],'A symbol for a thermal anomaly a satellite detected here. It does not show the size or the cause of the heat.'),
 camera:spec('Traffic camera','A pole with a camera on an arm, for a public camera.',
  [{id:'pole',label:'Pole',color:'#9aa8b3',material:'metal'},{id:'camera',label:'Camera',color:'#dfe6eb',material:'plastic'},{id:'lens',label:'Lens',color:'#26303a',material:'glass'}],[
  part('pole','pole','cylinder',[.35,7,.35],[0,3.5,0]),
  part('arm','pole','box',[1.8,.2,.2],[.85,6.8,0]),
  part('body','camera','box',[1.2,.55,.6],[1.65,6.45,0]),
  part('lens','lens','cylinder',[.42,.12,.42],[2.3,6.45,0],{rotate:[0,0,90]}),
 ],'A symbol for a public traffic camera at the position its operator publishes. It does not show the camera\'s make or direction.'),
 // World datasets (owner, 27 Nov 2026: "generate models for each relevant showing like tracks or roads or military").
 // Each stands where the publisher's row says the place is; its size is never the place's real size.
 airport:spec('Airport','Two crossed runways with a terminal and a control tower, for a large or medium airport.',
  [{id:'runway',label:'Runways',color:'#8f9aa3',material:'matte'},{id:'building',label:'Terminal',color:'#c9d4dc',material:'plastic'},{id:'cab',label:'Tower cab',color:'#6f9fc0',material:'glass'}],[
  part('main-runway','runway','box',[24,.3,3.2],[0,.15,0]),
  part('cross-runway','runway','box',[18,.3,2.6],[2,.16,2],{rotate:[0,60,0],color:'#9aa5ad'}),
  part('terminal','building','box',[7,2.4,3.4],[-5,1.2,-6]),
  part('tower','building','cylinder',[1.2,7,1.2],[4,3.5,-6],{color:'#b7c3cc'}),
  part('tower-cab','cab','cylinder',[2.6,1.4,2.6],[4,7.6,-6]),
 ],'A symbol for an airport listed by OurAirports at this position. The runway layout is not the airport\'s own.'),
 airfield:spec('Airfield','One runway with a hangar and a windsock, for a small airfield or seaplane base.',
  [{id:'runway',label:'Runway',color:'#8f9aa3',material:'matte'},{id:'hangar',label:'Hangar',color:'#b7c3cc',material:'plastic'},{id:'sock',label:'Windsock',color:'#e3a063',material:'matte'}],[
  part('runway','runway','box',[18,.3,2.4],[0,.15,0]),
  part('hangar','hangar','box',[4,2,3],[-3,1,-4]),
  part('windsock-pole','hangar','cylinder',[.3,4,.3],[5,2,-3],{color:'#9aa8b3'}),
  part('windsock','sock','cone',[.8,2.2,.8],[6.1,3.8,-3],{rotate:[0,0,90]}),
 ],'A symbol for a small airfield or seaplane base listed by OurAirports at this position. The runway is not the airfield\'s own.'),
 heliport:spec('Heliport','A landing pad marked H, for a heliport.',
  [{id:'pad',label:'Pad',color:'#8f9aa3',material:'matte'},{id:'mark',label:'Marking',color:'#e8edf1',material:'matte'}],[
  part('pad','pad','cylinder',[12,.5,12],[0,.25,0]),
  part('h-left','mark','box',[.9,.2,5],[-1.6,.6,0]),
  part('h-right','mark','box',[.9,.2,5],[1.6,.6,0]),
  part('h-bar','mark','box',[3.2,.2,.9],[0,.6,0]),
 ],'A symbol for a heliport listed by OurAirports at this position. It does not show the pad\'s size or marking.'),
 power_nuclear:spec('Nuclear power plant','A cooling tower beside twin domed reactor buildings and their turbine hall, for a nuclear plant.',
  [{id:'tower',label:'Cooling tower',color:'#c9d0d6',material:'matte'},{id:'dome',label:'Reactor buildings',color:'#b9c4ce',material:'plastic'},{id:'hall',label:'Turbine hall',color:'#9aa6ae',material:'plastic'}],[
  part('tower','tower','revolve',[10,12,10],[5,0,0],{outline:[[0,0],[5,0],[4.1,3],[3.5,6.5],[3.6,9.5],[3.95,12],[0,12]]}),
  part('reactor-a','dome','cylinder',[5,2.6,5],[-6,1.3,-2.6]),
  part('dome-a','dome','cone',[5,2.6,5],[-6,3.9,-2.6],{color:'#c7d0d8'}),
  part('reactor-b','dome','cylinder',[5,2.6,5],[-6,1.3,3.2]),
  part('dome-b','dome','cone',[5,2.6,5],[-6,3.9,3.2],{color:'#c7d0d8'}),
  part('turbine-hall','hall','box',[3.6,3,9],[-1.6,1.5,.3]),
 ],'A symbol for a nuclear plant in the Global Power Plant Database (2021). The tower and domes are not the plant\'s own; some plants cool with a lake or the sea instead.'),
 power_coal:spec('Coal power plant','A tall boiler house and turbine hall under one high stack, with a coal yard and its conveyor, for a coal or petroleum-coke plant.',
  [{id:'boiler',label:'Boiler house',color:'#8f9aa3',material:'plastic'},{id:'hall',label:'Turbine hall',color:'#a3adb5',material:'plastic'},{id:'stack',label:'Stack',color:'#c5ccd2',material:'matte'},
   {id:'band',label:'Stack band',color:'#c87d5a',material:'matte'},{id:'coal',label:'Coal yard',color:'#2e2f33',material:'matte'},{id:'conveyor',label:'Conveyor',color:'#9aa8b3',material:'metal'}],[
  part('boiler-house','boiler','box',[6,9,6],[0,4.5,0]),
  part('turbine-hall','hall','box',[8,4,5],[-7,2,.5]),
  part('stack','stack','cylinder',[1.8,20,1.8],[5.5,10,-2.5]),
  part('stack-band','band','cylinder',[2,.7,2],[5.5,19.2,-2.5]),
  part('coal-yard','coal','cone',[9,2.6,7],[-1,1.3,-10]),
  part('conveyor','conveyor','box',[.7,.7,8],[1.5,4,-5.5],{rotate:[28,0,0]}),
 ],'A symbol for a coal or petroleum-coke plant in the Global Power Plant Database (2021). The buildings, stack and yard are not the plant\'s own.'),
 power_gas:spec('Gas power plant','A turbine hall with two heat-recovery boilers, each with a slim stack, and a bank of cooling fans, for a gas-fired or cogeneration plant.',
  [{id:'hall',label:'Turbine hall',color:'#a3adb5',material:'plastic'},{id:'hrsg',label:'Heat-recovery boilers',color:'#7f8b95',material:'metal'},{id:'stack',label:'Stacks',color:'#c5ccd2',material:'matte'},
   {id:'cooling',label:'Cooling fans',color:'#6f8698',material:'matte'}],[
  part('turbine-hall','hall','box',[11,4,4.6],[0,2,0]),
  part('hrsg-a','hrsg','box',[2.8,6.5,7],[-3.2,3.25,-6]),
  part('hrsg-b','hrsg','box',[2.8,6.5,7],[1.8,3.25,-6]),
  part('stack-a','stack','cylinder',[1.1,11,1.1],[-3.2,5.5,-10.2]),
  part('stack-b','stack','cylinder',[1.1,11,1.1],[1.8,5.5,-10.2]),
  part('cooling-bank','cooling','box',[9,2.2,3.6],[8.5,1.1,-5.5]),
  part('fan-a','cooling','cylinder',[1.7,.5,1.7],[5.8,2.45,-5.5],{color:'#8aa0b2'}),
  part('fan-b','cooling','cylinder',[1.7,.5,1.7],[8.5,2.45,-5.5],{color:'#8aa0b2'}),
  part('fan-c','cooling','cylinder',[1.7,.5,1.7],[11.2,2.45,-5.5],{color:'#8aa0b2'}),
 ],'A symbol for a gas-fired or cogeneration plant in the Global Power Plant Database (2021). The layout is not the plant\'s own.'),
 power_storage:spec('Battery storage','Rows of battery containers on a pad with their inverters, for a storage plant.',
  [{id:'pad',label:'Pad',color:'#59636b',material:'matte'},{id:'container',label:'Battery containers',color:'#d7dde2',material:'plastic'},{id:'inverter',label:'Inverters',color:'#8f9aa3',material:'metal'}],[
  part('pad','pad','box',[15,.3,9],[0,.15,0]),
  part('row-a-1','container','box',[4,1.8,1.7],[-4.6,1.2,-2.4]),part('row-a-2','container','box',[4,1.8,1.7],[0,1.2,-2.4]),part('row-a-3','container','box',[4,1.8,1.7],[4.6,1.2,-2.4]),
  part('row-b-1','container','box',[4,1.8,1.7],[-4.6,1.2,1.2]),part('row-b-2','container','box',[4,1.8,1.7],[0,1.2,1.2]),part('row-b-3','container','box',[4,1.8,1.7],[4.6,1.2,1.2]),
  part('inverter-a','inverter','box',[1.4,1.4,1.2],[-3,1,3.7]),part('inverter-b','inverter','box',[1.4,1.4,1.2],[3,1,3.7]),
 ],'A symbol for a storage plant in the Global Power Plant Database (2021). The number of containers is not the plant\'s own.'),
 power_thermal:spec('Thermal power plant','A turbine hall with two stacks, for an oil, biomass or waste plant.',
  [{id:'hall',label:'Turbine hall',color:'#9aa6ae',material:'plastic'},{id:'stack',label:'Stacks',color:'#c5ccd2',material:'matte'},{id:'band',label:'Stack band',color:'#c87d5a',material:'matte'}],[
  part('hall','hall','box',[9,4,6],[0,2,0]),
  part('stack-a','stack','cylinder',[1.4,13,1.4],[5.5,6.5,-1.5]),
  part('stack-b','stack','cylinder',[1.4,11,1.4],[5.5,5.5,1.8]),
  part('band','band','cylinder',[1.6,.6,1.6],[5.5,12.2,-1.5]),
 ],'A symbol for a fuel-burning plant in the Global Power Plant Database (2021). The fuel is in the record, not in the shape.'),
 power_hydro:spec('Hydroelectric plant','A dam holding a reservoir, for a hydroelectric plant.',
  [{id:'dam',label:'Dam',color:'#b4bcc2',material:'matte'},{id:'water',label:'Water',color:'#3f82b5',material:'glass'}],[
  part('dam','dam','box',[16,7,2],[0,3.5,0]),
  part('reservoir','water','box',[16,5.5,9],[0,2.75,-5.5]),
  part('outflow','water','box',[4,.6,6],[0,.3,4],{color:'#5aa0d0'}),
 ],'A symbol for a hydroelectric plant in the Global Power Plant Database (2021). The dam is not the plant\'s own.'),
 power_wind:spec('Wind farm','A three-bladed turbine, for a wind plant.',
  [{id:'tower',label:'Tower',color:'#e6ebef',material:'plastic'},{id:'blade',label:'Blades',color:'#f1f4f6',material:'plastic'}],[
  part('base','tower','cylinder',[2,.4,2],[0,.2,0],{color:'#9aa8b3'}),
  part('tower','tower','cylinder',[.7,14,.7],[0,7.2,0]),
  part('nacelle','tower','box',[1.2,1,2.6],[0,14.4,.4],{color:'#dfe5ea'}),
  part('blade-up','blade','box',[.5,7,.15],[0,17.9,-1]),
  part('blade-left','blade','box',[.5,7,.15],[-3.03,12.65,-1],{rotate:[0,0,120]}),
  part('blade-right','blade','box',[.5,7,.15],[3.03,12.65,-1],{rotate:[0,0,240]}),
 ],'A symbol for a wind plant in the Global Power Plant Database (2021); one turbine stands for the whole plant and does not show how many it has.'),
 power_solar:spec('Solar plant','Three tilted panel rows, for a solar plant.',
  [{id:'panel',label:'Panels',color:'#2c4f74',material:'glass'},{id:'frame',label:'Frames',color:'#8f9aa3',material:'metal'}],[
  part('row-a','panel','box',[10,.25,3],[0,1.6,-4],{rotate:[-25,0,0]}),
  part('row-b','panel','box',[10,.25,3],[0,1.6,0],{rotate:[-25,0,0]}),
  part('row-c','panel','box',[10,.25,3],[0,1.6,4],{rotate:[-25,0,0]}),
  part('frame-a','frame','box',[10,1.2,.25],[0,.6,-4]),
  part('frame-b','frame','box',[10,1.2,.25],[0,.6,0]),
  part('frame-c','frame','box',[10,1.2,.25],[0,.6,4]),
 ],'A symbol for a solar plant in the Global Power Plant Database (2021). The rows are not the plant\'s own layout.'),
 power_other:spec('Power plant','A plant building with a tank, for geothermal, tidal and other plants.',
  [{id:'building',label:'Building',color:'#9aa6ae',material:'plastic'},{id:'tank',label:'Tank',color:'#c5ccd2',material:'metal'}],[
  part('building','building','box',[7,3,5],[0,1.5,0]),
  part('tank','tank','cylinder',[4,4,4],[5.5,2,0]),
  part('pipe','tank','box',[3,.5,.5],[2.8,3.2,0]),
 ],'A symbol for a plant in the Global Power Plant Database (2021) whose fuel has no model of its own. The shape is not the plant\'s own.'),
 conflict_event:spec('Organised violence event','A diamond on a post over a base, for an event in the UCDP Georeferenced Event Dataset.',
  [{id:'base',label:'Base',color:'#9c4a42',material:'matte'},{id:'mark',label:'Marker',color:'#e0806e',material:'plastic'}],[
  part('base','base','cylinder',[9,.5,9],[0,.25,0]),
  part('post','base','cylinder',[.6,4.2,.6],[0,2.6,0],{color:'#b8605a'}),
  part('diamond','mark','box',[3.6,3.6,3.6],[0,6.9,0],{rotate:[45,0,35]}),
 ],'A symbol for an event the UCDP recorded at this position. Its size is not a measurement; the record carries the fatality estimates and the position\'s precision.'),
 population_column:spec('Population column','A six-sided column for one population hexagon; the map sets its height from the people Kontur estimates there.',
  [{id:'column',label:'Column',color:'#eef5fa',material:'matte'}],[
  part('column','column','cylinder',[2,10,2],[0,5,0]),
 ],populationColumnScale + ' The column illustrates a population estimate. Its dimensions do not measure a building or a hexagon.'),
};
