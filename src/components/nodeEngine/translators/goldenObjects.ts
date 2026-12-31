import type {NodeSceneSpec} from '../../../shared/nodeSceneSpec';

type V=[number,number,number];
const oval=(x:number,y:number,width:number,height:number,power=2)=>({center:[x,y,0] as V,across:[0,0,width] as V,up:[0,height,0] as V,power});

/** The owner's small test: a rubber duck, about 1,000 nodes. Node count suits the object. */
export function rubberDuckSpec():NodeSceneSpec{
 return {version:1,title:'Rubber duck',summary:'About 1,000 nodes is plenty for a simple, smooth toy.',space:'object',
  basis:{kind:'illustration',note:'A general toy duck, written in the scene language. No reference model or measurement.'},
  groups:[{id:'body',label:'Body',color:'#f2c94c'},{id:'beak',label:'Beak',color:'#ef8a3c'},{id:'eye',label:'Eyes',color:'#1c2530',material:'glass'}],
  parts:[
   {id:'body',label:'Body',group:'body',shape:'loft',size:[1,1,1],at:[0,0,0],count:560,capped:true,details:[],sections:[oval(-1.25,.42,.08,.1),oval(-1.1,.5,.3,.22),oval(-.8,.46,.62,.44),oval(-.3,.32,.8,.58),oval(.25,.3,.82,.6),oval(.7,.3,.62,.5),oval(.98,.34,.25,.26)]},
   {id:'head',label:'Head',group:'body',shape:'sphere',size:[.86,.86,.82],at:[.62,1.12,0],count:300,details:[]},
   {id:'neck',label:'Neck',group:'body',shape:'cylinder',size:[.6,.4,.6],at:[.58,.72,0],count:50,details:[]},
   {id:'beak',label:'Beak',group:'beak',shape:'loft',size:[1,1,1],at:[0,0,0],count:60,capped:true,details:[],sections:[oval(.98,1.05,.2,.08,2.6),oval(1.15,1.04,.2,.07,2.6),oval(1.34,1.02,.12,.03,2.6)]},
   {id:'eye',label:'Eye',group:'eye',shape:'sphere',size:[.09,.11,.09],at:[.88,1.27,.25],count:24,mirror:'z',details:[]},
  ],points:[],links:[],arrangements:[
   {id:'built',label:'The duck',description:'A smooth toy reads well at about 1,000 nodes. Drag to turn it.',axes:[{label:'About 1,000 nodes'}],layout:'as-built'},
   {id:'apart',label:'Pulled apart',description:'Each part moved away from the centre.',axes:[{label:'Not to scale when apart'}],layout:'apart'},
  ]};
}

const wingSection=(leading:number,trailing:number,span:number,height:number,thickness:number)=>{
 const chord=trailing-leading,middle=(leading+trailing)/2;
 return {center:[middle,height,span] as V,across:[-chord/2,0,0] as V,up:[0,chord*thickness,0] as V,profile:'airfoil' as const};
};
const hullSection=(x:number,y:number,halfWidth:number,halfHeight:number,power=1.5)=>({center:[x,y,0] as V,across:[0,0,halfWidth] as V,up:[0,halfHeight,0] as V,power});

/** The owner's large test: an F-22's public outline, about 100,000 nodes. Published length, span and height
 * set the scale. Everything else is shaped by eye from its public appearance, with no engineering detail. */
export function f22Spec():NodeSceneSpec{
 const parts:NodeSceneSpec['parts']=[
  {id:'fuselage',label:'Fuselage',group:'airframe',shape:'loft',size:[1,1,1],at:[0,0,0],count:32000,details:[],sections:[hullSection(-9.45,-.05,.02,.02,2),hullSection(-8.6,-.03,.2,.15,1.7),hullSection(-7.3,0,.4,.3,1.5),hullSection(-5.9,.08,.58,.46,1.5),hullSection(-4.4,.1,.82,.56,1.4),hullSection(-2.9,.08,1.25,.62,1.25),hullSection(-1,.05,1.7,.62,1.25),hullSection(1.5,.04,1.82,.6,1.25),hullSection(4,.05,1.78,.56,1.3),hullSection(6.2,.08,1.62,.5,1.4),hullSection(7.9,.1,1.4,.42,1.5),hullSection(8.9,.1,1.25,.34,1.6)]},
  {id:'canopy',label:'Canopy',group:'canopy',shape:'loft',size:[1,1,1],at:[0,0,0],count:4200,details:[],sections:[hullSection(-6.6,.3,.03,.03,2),hullSection(-6,.46,.3,.22,2),hullSection(-5.2,.58,.42,.36,2),hullSection(-4.3,.62,.44,.4,2),hullSection(-3.4,.56,.32,.3,2),hullSection(-2.7,.5,.1,.1,2)]},
  {id:'intake',label:'Air intake',group:'airframe',shape:'loft',size:[1,1,1],at:[0,0,0],count:6000,mirror:'z',capped:true,details:[],sections:[0,1,2,3].map(step=>({center:[-3.9+step*1.5,-.12+step*.02,1.42+step*.08] as V,across:[0,0,.42-step*.05] as V,up:[0,.46-step*.04,0] as V,power:6}))},
  {id:'wing',label:'Wing',group:'airframe',shape:'loft',size:[1,1,1],at:[0,0,0],count:13000,mirror:'z',details:[],sections:[wingSection(-1.3,5.9,1.55,.05,.05),wingSection(.6,5.2,3,-.02,.05),wingSection(2.1,4.75,4.6,-.1,.045),wingSection(3.3,4.3,6.3,-.2,.04),wingSection(3.75,4.24,6.8,-.24,.035)]},
  {id:'stabilator',label:'Stabilator',group:'airframe',shape:'loft',size:[1,1,1],at:[0,0,0],count:3800,mirror:'z',details:[],sections:[wingSection(6.3,9.5,1.25,.02,.04),wingSection(7.3,9.7,2.6,-.02,.04),wingSection(8.3,9.75,3.9,-.06,.035),wingSection(8.7,9.7,4.45,-.08,.03)]},
  {id:'tail',label:'Tail fin',group:'airframe',shape:'loft',size:[1,1,1],at:[0,0,0],count:5400,mirror:'z',details:[],sections:[[4.6,8.7,.42,1.25],[5.7,8.8,1.3,1.72],[6.8,8.85,2.2,2.2],[7.7,8.9,3.1,2.68],[7.95,8.82,3.34,2.8]].map(([leading,trailing,height,span])=>({center:[(leading+trailing)/2,height,span] as V,across:[-(trailing-leading)/2,0,0] as V,up:[0,(trailing-leading)*.022,(trailing-leading)*.04] as V,profile:'airfoil' as const}))},
  {id:'nozzle',label:'Engine nozzle',group:'engine',shape:'loft',size:[1,1,1],at:[0,0,0],count:2400,mirror:'z',capped:true,details:[],sections:[0,1,2].map(step=>({center:[8.2+step*.55,.08,.62] as V,across:[0,0,.5-step*.04] as V,up:[0,.4-step*.08,0] as V,power:5}))},
 ];
 return {version:1,title:'F-22 outline',summary:'About 100,000 nodes, so long edges and thin surfaces stay crisp.',space:'object',
  basis:{kind:'illustration',note:'An illustration of the public outline only, scaled to published length, span and height. Details are shaped by eye. It has no engineering, performance or sensitive information, and it isn\'t an accurate model.'},
  groups:[{id:'airframe',label:'Airframe',color:'#8d98a4',material:'metal'},{id:'canopy',label:'Canopy',color:'#d5a95e',material:'glass'},{id:'engine',label:'Engine nozzles',color:'#5f6a75',material:'metal'}],
  parts,points:[],links:[],arrangements:[
   {id:'built',label:'The aircraft',description:'A long, thin shape needs far more nodes than a toy. Drag to turn it, scroll to zoom in.',axes:[{label:'About 100,000 nodes, by surface area'}],layout:'as-built'},
   {id:'apart',label:'Pulled apart',description:'Each main surface moved away from the centre.',axes:[{label:'Not to scale when apart'}],layout:'apart'},
  ]};
}

/** Gaussian splats example: a tree whose canopy is soft, translucent splats around a solid trunk. */
export function softCanopyTreeSpec():NodeSceneSpec{
 const ring=(y:number,radius:number)=>({center:[0,y,0] as V,across:[radius,0,0] as V,up:[0,0,radius] as V});
 const clump=(id:string,group:string,at:V,size:V,count:number)=>({id,label:'Leaf clump',group,shape:'sphere' as const,size,at,count,details:[]});
 return {version:1,title:'Tree with a soft canopy',summary:'A solid trunk and branches under a canopy of Gaussian splats, about 14,000 nodes.',space:'object',
  basis:{kind:'illustration',note:'A general broadleaf tree, written in the scene language. No species, reference model or measurement.'},
  groups:[{id:'bark',label:'Bark',color:'#6b4f3a',material:'matte'},{id:'leaves',label:'Leaves',color:'#4f7f34',material:'soft'},{id:'light-leaves',label:'Sunlit leaves',color:'#86ad4c',material:'soft',softAspect:.55}],
  parts:[
   {id:'trunk',label:'Trunk',group:'bark',shape:'loft',size:[1,1,1],at:[0,0,0],count:2600,details:[],sections:[ring(0,.52),ring(.25,.36),ring(1.2,.27),ring(2.4,.23),ring(3.2,.17)]},
   {id:'branch-east',label:'Branch',group:'bark',shape:'cylinder',size:[.18,1.8,.18],at:[.62,3.15,.1],rotate:[0,0,-42],count:320,details:[]},
   {id:'branch-west',label:'Branch',group:'bark',shape:'cylinder',size:[.16,1.6,.16],at:[-.55,3.25,-.2],rotate:[12,0,40],count:300,details:[]},
   {id:'branch-north',label:'Branch',group:'bark',shape:'cylinder',size:[.14,1.4,.14],at:[0,3.4,-.5],rotate:[-38,0,0],count:260,details:[]},
   clump('crown','leaves',[0,4.3,0],[3.3,2.5,3.3],4200),
   clump('clump-east','light-leaves',[1.35,3.9,.5],[1.9,1.6,1.9],1500),
   clump('clump-west','leaves',[-1.25,4.0,-.4],[1.9,1.6,1.8],1500),
   clump('clump-top','light-leaves',[.25,5.2,-.3],[1.8,1.4,1.8],1400),
   clump('clump-front','light-leaves',[-.35,3.7,1.3],[1.7,1.4,1.6],1300),
  ],points:[],links:[],arrangements:[
   {id:'built',label:'The tree',description:'Bark is solid; the canopy is translucent Gaussian splats drawn back to front. Drag to turn it.',axes:[{label:'About 14,000 nodes'}],layout:'as-built'},
   {id:'apart',label:'Pulled apart',description:'Each part moved away from the centre.',axes:[{label:'Not to scale when apart'}],layout:'apart'},
  ]};
}
