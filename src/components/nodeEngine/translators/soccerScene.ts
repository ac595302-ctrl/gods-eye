import type {NodeScene,SceneNode} from '../nodeScene';
import {TACTICS_PITCH as PITCH} from '../soccerPitchDimensions';

const HOME='#7fd4bd',AWAY='#e89a7c';
/** Reads formations such as "4-3-3 vs 4-4-2". Anything else isn't treated as tactics. */
export function readFormations(text:string):[number[],number[]|null]|null{
 const found=[...text.matchAll(/\b([1-6](?:-[1-6]){1,4})\b/g)].map(match=>match[1].split('-').map(Number)).filter(lines=>lines.reduce((sum,line)=>sum+line,0)===10);
 return found.length?[found[0],found[1]??null]:null;
}
const toPitch=(x:number,y:number)=>[(x-.5)*PITCH.sceneLength,0,(y-.5)*PITCH.width/PITCH.length*PITCH.sceneLength];
const lineNames=(lines:number[],index:number)=>index===0?'Defender':index===lines.length-1?'Forward':'Midfielder';

/** A shape on a board. It's a template built from the numbers typed, not where anyone actually stood. */
export function tacticsScene(home:number[],away:number[]|null,text=''):NodeScene{
 const nodes:SceneNode[]=[],shapes:Record<'start'|'attack'|'press',number[]>={start:[],attack:[],press:[]};
 const add=(side:'home'|'away',lines:number[],name:string)=>{
  const flip=side==='home'?1:-1;
  const place=(id:string,label:string,role:string,depth:number,across:number,lineIndex:number)=>{
   nodes.push({id,label,tone:0,group:side,size:1.5,ref:{kind:'illustration',id},details:[['Team',name],['Role',role],['Shape',lines.join('-')]]});
   const half=(value:number)=>flip>0?value*.5:1-value*.5;
   const attackDepth=lineIndex<0?depth+.12:Math.min(1.5,depth*1.42+.08),pressDepth=lineIndex<0?depth+.06:Math.min(1.25,depth*1.2+.12);
   const wide=(value:number)=>.5+(value-.5)*1.12,tight=(value:number)=>.5+(value-.5)*.72;
   shapes.start.push(...toPitch(half(depth),across));
   shapes.attack.push(...toPitch(half(attackDepth),Math.max(.02,Math.min(.98,wide(across)))));
   shapes.press.push(...toPitch(half(pressDepth),tight(across)));
  };
  place(`${side}-gk`,'Goalkeeper','Goalkeeper',.04,.5,-1);
  lines.forEach((count,lineIndex)=>{
   const depth=.2+(lineIndex/(Math.max(1,lines.length-1)))*.72;
   for(let index=0;index<count;index+=1)place(`${side}-${lineIndex}-${index}`,`${lineNames(lines,lineIndex)} ${index+1}`,lineNames(lines,lineIndex),depth,(index+1)/(count+1),lineIndex);
  });
 };
 const homeName=`Team A (${home.join('-')})`,awayName=away?`Team B (${away.join('-')})`:'';
 add('home',home,homeName);
 if(away)add('away',away,awayName);
 const links:number[]=[];
 const linkTeam=(side:string)=>{
  const indices=nodes.map((node,index)=>node.group===side?index:-1).filter(index=>index>=0);
  for(let a=0;a<indices.length;a+=1)for(let b=a+1;b<indices.length;b+=1){
   const [ax,,az]=shapes.start.slice(indices[a]*3,indices[a]*3+3),[bx,,bz]=shapes.start.slice(indices[b]*3,indices[b]*3+3);
   if(Math.hypot(ax-bx,az-bz)<.62)links.push(indices[a],indices[b]);
  }
 };
 linkTeam('home');if(away)linkTeam('away');
 const shape=(values:number[])=>Float32Array.from(values);
 const shapeLinks=new Uint32Array(links);
 return {version:1,title:away?`${home.join('-')} against ${away.join('-')}`:`${home.join('-')} shape`,space:'pitch',source:text.trim()||'Typed formation',nodes,links:shapeLinks,labels:nodes.map((node,index)=>({index,text:node.details[1][1]==='Goalkeeper'?'GK':node.details[1][1][0]})),
  groups:[{id:'home',label:homeName,color:HOME},...(away?[{id:'away',label:awayName,color:AWAY}]:[])],
  legend:'One node per player. Connections join nearby teammates in the starting template. The pitch outline is a visual reference.',
  basis:{kind:'template',note:'A template built from the formation numbers. It isn\'t tracking data or evidence of how any team plays.'},
  formations:[
   {id:'start',label:'Starting shape',description:'Each team in its own half, spaced evenly along the lines you typed.',positions:shape(shapes.start),axes:[{label:'Goal to goal'}],links:shapeLinks},
   {id:'attack',label:'Pushed up',description:'The same players stepping forward and wider, as a rule of thumb applied to both teams at once. It shows space, not a real moment.',positions:shape(shapes.attack),axes:[{label:'Goal to goal'}],links:shapeLinks},
   {id:'press',label:'Compact',description:'The same players narrower and closer together, by the same rule of thumb.',positions:shape(shapes.press),axes:[{label:'Goal to goal'}],links:shapeLinks},
  ]};
}

type MatchEvent={id?:string;type?:{name?:string};team?:{name?:string};player?:{name?:string};minute?:number;second?:number;location?:[number,number];pass?:{end_location?:[number,number];length?:number;recipient?:{name?:string};outcome?:{name?:string}}};
/** One real match, one node per pass, from event data such as StatsBomb Open Data. Nothing is estimated. */
export function matchScene(events:unknown,name:string,sourceNote='StatsBomb Open Data'):NodeScene|null{
 if(!Array.isArray(events))return null;
 const passes=(events as MatchEvent[]).filter(event=>event?.type?.name==='Pass'&&Array.isArray(event.location)&&event.team?.name&&event.player?.name&&typeof event.minute==='number');
 if(passes.length<20)return null;
 const teams=[...new Set(passes.map(event=>event.team!.name!))].slice(0,2);
 const players=[...new Set(passes.map(event=>`${event.team!.name}|${event.player!.name}`))].sort();
 const SIDE=[HOME,AWAY];
 const count=passes.length,place=new Float32Array(count*3),byMinute=new Float32Array(count*3),byPlayer=new Float32Array(count*3);
 const lastMinute=Math.max(...passes.map(event=>event.minute!)),seenMinute=new Map<string,number>(),seenPlayer=new Map<string,number>();
 const nodes:SceneNode[]=passes.map((event,index)=>{
  const team=teams.indexOf(event.team!.name!),flip=team===0?1:-1,[x,y]=event.location!,done=event.pass?.outcome?.name?false:true;
  place[index*3]=((x/120-.5)*flip)*3.1;place[index*3+2]=((y/80-.5)*flip)*3.1*68/105;
  const minuteKey=`${team}|${event.minute}`,height=seenMinute.get(minuteKey)||0;seenMinute.set(minuteKey,height+1);
  byMinute[index*3]=(event.minute!/Math.max(1,lastMinute)-.5)*3.6;byMinute[index*3+1]=(team===0?1:-1)*(.05+height*.045);
  const playerKey=`${event.team!.name}|${event.player!.name}`,column=players.indexOf(playerKey),row=seenPlayer.get(playerKey)||0;seenPlayer.set(playerKey,row+1);
  byPlayer[index*3]=(column/Math.max(1,players.length-1)-.5)*3.6;byPlayer[index*3+1]=-1+row*.024;byPlayer[index*3+2]=team===0?.14:-.14;
  return {id:`pass-${index}`,label:`${event.player!.name}, ${event.minute}'`,tone:0,group:done?`team-${team}`:`miss-${team}`,ref:{kind:'observation',id:event.id||`${name}:${index}`},
   details:[['Team',event.team!.name!],['Player',event.player!.name!],['Minute',String(event.minute)],['To',event.pass?.recipient?.name||'Nobody recorded'],['Outcome',event.pass?.outcome?.name||'Completed'],['Length',typeof event.pass?.length==='number'?`${event.pass.length.toFixed(1)} yd`:'Not recorded']]};
 });
 const completed=passes.filter(event=>!event.pass?.outcome?.name).length;
 return {version:1,title:`${name}: ${count.toLocaleString()} passes`,space:'pitch',source:sourceNote,nodes,
  groups:teams.flatMap((team,index)=>[{id:`team-${index}`,label:`${team}, completed`,color:SIDE[index]},{id:`miss-${index}`,label:`${team}, not completed`,color:index?'#7a5a50':'#4f7f74'}]),
  legend:`One dot per pass, ${completed.toLocaleString()} completed. Both teams attack in opposite directions, as they did.`,
  basis:{kind:'source',note:`Every dot is a recorded event from ${sourceNote}.`},
  formations:[
   {id:'pitch',label:'Where passes started',description:'Each pass where it began, each team attacking its own way.',positions:place,axes:[{label:'Goal to goal'},{label:'Touchline to touchline'}]},
   {id:'time',label:'Through the match',description:'Stacked by minute, one team above the line and the other below. Height is how many passes that minute.',positions:byMinute,axes:[{label:'Minute',low:'Kick-off',high:'Full time'},{label:'Passes that minute'}]},
   {id:'players',label:'By player',description:'One column for each player. Height is how many passes they made.',positions:byPlayer,axes:[{label:'Player',low:'A',high:'Z'},{label:'Passes made'}]},
  ]};
}

const MIN_PAIR_PASSES=4;
/** Who actually combined with whom: each player at the average spot of their passes, and a line wherever
 * two players completed enough passes together. Calculated from recorded events, never estimated. */
export function passNetworkScene(events:unknown,name:string,sourceNote='StatsBomb Open Data'):NodeScene|null{
 if(!Array.isArray(events))return null;
 const passes=(events as MatchEvent[]).filter(event=>event?.type?.name==='Pass'&&Array.isArray(event.location)&&event.team?.name&&event.player?.name);
 if(passes.length<20)return null;
 const teams=[...new Set(passes.map(event=>event.team!.name!))].slice(0,2);
 const players=new Map<string,{team:string;name:string;x:number;y:number;made:number;received:number}>(),pairs=new Map<string,number>();
 const keyOf=(team:string,player:string)=>`${team}|${player}`;
 for(const event of passes){
  const team=event.team!.name!,key=keyOf(team,event.player!.name!),row=players.get(key)||{team,name:event.player!.name!,x:0,y:0,made:0,received:0};
  row.x+=event.location![0];row.y+=event.location![1];row.made+=1;players.set(key,row);
  const recipient=event.pass?.recipient?.name;
  if(recipient&&!event.pass?.outcome?.name){
   const other=keyOf(team,recipient),pair=[key,other].sort().join('>');
   pairs.set(pair,(pairs.get(pair)||0)+1);
  }
 }
 const rows=[...players.entries()],index=new Map(rows.map(([key],at)=>[key,at])),connected=new Map<string,number>();
 const links:number[]=[],weights:number[]=[],mostPair=Math.max(1,...pairs.values());
 for(const [pair,count] of pairs){
  if(count<MIN_PAIR_PASSES)continue;
  const [a,b]=pair.split('>'),left=index.get(a),right=index.get(b);
  if(left===undefined||right===undefined)continue;
  links.push(left,right);weights.push(count/mostPair);connected.set(a,(connected.get(a)||0)+count);connected.set(b,(connected.get(b)||0)+count);
 }
 const most=Math.max(...rows.map(([,row])=>row.made));
 const positions=new Float32Array(rows.length*3),byTouch=new Float32Array(rows.length*3),seen=[0,0];
 const ranked=[...rows].sort((a,b)=>b[1].made-a[1].made);
 const nodes:SceneNode[]=rows.map(([key,row],at)=>{
  const team=teams.indexOf(row.team),flip=team===0?1:-1;
  positions[at*3]=((row.x/row.made/120-.5)*flip)*3.1;positions[at*3+2]=((row.y/row.made/80-.5)*flip)*3.1*68/105;
  return {id:key,label:row.name,tone:0,group:`team-${team}`,size:.9+row.made/most*1.5,ref:{kind:'calculation',id:`${name}:${key}`},details:[['Team',row.team],['Passes made',String(row.made)],['Average spot, across the pitch',`${Math.round(row.x/row.made)} of 120 yards`],['Combined with teammates',`${connected.get(key)||0} passes, in pairs of ${MIN_PAIR_PASSES} or more`]]};
 });
 ranked.forEach(([key,row])=>{const at=index.get(key)!,team=teams.indexOf(row.team),order=seen[team]++;byTouch[at*3]=(team===0?-1:1)*(.25+(row.made/most)*1.45);byTouch[at*3+1]=1-order*.14;});
 const shared=new Uint32Array(links),linkWeights=Float32Array.from(weights);
 const surname=(player:string)=>{const parts=player.trim().split(/\s+/);return parts.length>1?parts[parts.length-1]:player;};
 return {version:1,title:`${name}: pass network`,space:'pitch',source:sourceNote,nodes,links:shared,labels:rows.map(([,row],at)=>({index:at,text:surname(row.name)})),
  groups:teams.map((team,at)=>({id:`team-${at}`,label:team,color:at?AWAY:HOME})),
  legend:`One dot per player, larger with more passes. Lines join pairs who completed at least ${MIN_PAIR_PASSES} passes together, stronger with more.`,
  basis:{kind:'calculation',note:`Calculated from every recorded pass in ${sourceNote}. Average spots include all of a player's minutes, so a substitute's dot covers less of the match.`},
  formations:[
   {id:'network',label:'Where they played',description:'Each player at the average spot of their passes, each team attacking its own way.',positions,axes:[{label:'Goal to goal'}],links:shared,linkWeights},
   {id:'volume',label:'Who passed most',description:'Ranked from the top by passes made. Further from the centre means more passes.',positions:byTouch,axes:[{label:'Passes made',low:'More',high:'More'}]},
  ]};
}
