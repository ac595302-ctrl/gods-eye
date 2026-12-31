/** Stand-in Build reply for the sdf demo: an illustrative EVA-style helmet (mm) written only with sdf parts and
 * group finishes. Synthetic fixture, not a model's output and not a measured object. */
const screw=(at:[number,number,number])=>({op:'subtract',of:[{op:'cylinder',r:3.2,h:2.4,round:.7,at},{op:'box',size:[5,1.6,.9],at:[at[0],at[1]+1.1,at[2]]}]});
// A side module 24 mm deep, so it sits into the shell; its outer face (local +y) carries a chamfered vent, four
// slotted screws and a lamp housing.
const sideModule={op:'union',of:[
 {op:'subtract',chamfer:1.5,of:[{op:'box',size:[96,24,70],round:4},{op:'repeat',count:[7,1,1],step:[8,0,0],of:[{op:'box',size:[3.6,10,26],round:1.4,at:[-8,10,8]}]}]},
 {op:'mirror',axis:'xz',of:[screw([41,12.6,28])]},
 {op:'cylinder',r:9,h:8,round:2,at:[30,13,-16]},
]};
export const SDF_HELMET_SPEC={version:1,title:'SDF helmet (stand-in)',summary:'An illustrative EVA-style helmet built from signed-distance parts with painted, worn and gold finishes.',space:'object',units:'mm',
 basis:{kind:'illustration',note:'Synthetic stand-in fixture for the sdf demo; not a measured object.'},
 groups:[
  {id:'paint',label:'Painted shell',color:'#e6e2d6',material:'plastic',roughness:.42,wear:.6,grime:.5},
  {id:'panel',label:'Side modules',color:'#4a5058',material:'plastic',roughness:.5,wear:.7,grime:.5},
  {id:'metal',label:'Neck ring',color:'#a3a8ad',material:'metal',roughness:.28,wear:.2,grime:.6},
  {id:'gold',label:'Gold visor',color:'#d9a441',material:'metal',roughness:.06},
  {id:'rubber',label:'Hoses',color:'#1d1e21',material:'matte',roughness:.88,grime:.3},
 ],
 parts:[
  // A solid dome (every node on the visible outside) with a pocket for the visor and panel seams cut without a blend.
  {id:'shell',label:'Helmet shell',group:'paint',shape:'sdf',size:[320,210,320],at:[0,0,0],count:120000,details:[],sdf:{op:'subtract',of:[
   {op:'subtract',blend:3,of:[{op:'sphere',r:158},{op:'box',size:[400,200,400],at:[0,-150,0]},{op:'sphere',r:116,at:[0,8,112]}]},
   {op:'mirror',axis:'x',of:[{op:'torus',R:151,r:2.4,rotate:[0,0,90],at:[46,0,0]}]},
   {op:'torus',R:146,r:2.4,at:[0,62,0]},
  ]}},
  {id:'visor',label:'Gold visor',group:'gold',shape:'sdf',size:[230,200,90],at:[0,0,0],count:50000,details:[],sdf:{op:'intersect',of:[
   {op:'shell',t:3,of:[{op:'sphere',r:150,at:[0,8,4]}]},{op:'sphere',r:121,at:[0,8,112]}]}},
  {id:'visor-frame',label:'Visor frame',group:'metal',shape:'sdf',size:[250,220,100],at:[0,0,0],count:30000,details:[],sdf:{op:'intersect',blend:2,of:[
   {op:'shell',t:12,of:[{op:'sphere',r:163}]},{op:'shell',t:9,of:[{op:'sphere',r:125,at:[0,8,112]}]}]}},
  {id:'module',label:'Side module',group:'panel',shape:'sdf',size:[96,28,70],at:[164,10,-20],rotate:[0,0,-90],mirror:'x',count:40000,details:[],sdf:sideModule},
  // Inside the shell's rim (no coincident surfaces); radial bolts on its outer face.
  {id:'neck',label:'Neck ring',group:'metal',shape:'sdf',size:[300,40,300],at:[0,-66,0],count:60000,details:[],sdf:{op:'union',of:[
   {op:'subtract',of:[{op:'cylinder',r:146,h:36,round:3},{op:'cylinder',r:126,h:60},{op:'torus',R:146,r:1.6,at:[0,6,0]}]},
   {op:'polar',count:16,of:[{op:'cylinder',r:4.5,h:6,round:1,rotate:[0,0,90],at:[148,-6,0]}]},
  ]}},
  {id:'hose',label:'Corrugated hose',group:'rubber',shape:'sdf',size:[90,180,140],at:[0,0,0],mirror:'x',count:40000,details:[],sdf:{op:'tube',r:9,ribs:{depth:2.2,pitch:7},path:[[176,-26,-34],[192,-62,-54],[180,-130,-110],[125,-180,-150],[60,-195,-160]]}},
 ],
 points:[],links:[],arrangements:[{id:'built',label:'Built',description:'The helmet as assembled.',axes:[{label:'mm'}],layout:'as-built'}]};
