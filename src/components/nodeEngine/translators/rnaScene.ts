import {fitPositions,type NodeScene,type SceneNode} from '../nodeScene';

export const MAX_FOLD_LENGTH=1200,MAX_RNA_LENGTH=6000;
/** Measured, and held to the real figure by a test, so the sentence on screen can't go stale. */
export const FOLD_BENCHMARK={known:20,correct:7};
const BASE_COLORS:Record<string,string>={A:'#7fb6e8',U:'#e89a7c',G:'#7fd4bd',C:'#c6b1e6'};
const CODONS:Record<string,string>={UUU:'F',UUC:'F',UUA:'L',UUG:'L',CUU:'L',CUC:'L',CUA:'L',CUG:'L',AUU:'I',AUC:'I',AUA:'I',AUG:'M',GUU:'V',GUC:'V',GUA:'V',GUG:'V',UCU:'S',UCC:'S',UCA:'S',UCG:'S',CCU:'P',CCC:'P',CCA:'P',CCG:'P',ACU:'T',ACC:'T',ACA:'T',ACG:'T',GCU:'A',GCC:'A',GCA:'A',GCG:'A',UAU:'Y',UAC:'Y',UAA:'*',UAG:'*',CAU:'H',CAC:'H',CAA:'Q',CAG:'Q',AAU:'N',AAC:'N',AAA:'K',AAG:'K',GAU:'D',GAC:'D',GAA:'E',GAG:'E',UGU:'C',UGC:'C',UGA:'*',UGG:'W',CGU:'R',CGC:'R',CGA:'R',CGG:'R',AGU:'S',AGC:'S',AGA:'R',AGG:'R',GGU:'G',GGC:'G',GGA:'G',GGG:'G'};
const AMINO_NAMES:Record<string,string>={A:'Alanine',R:'Arginine',N:'Asparagine',D:'Aspartate',C:'Cysteine',Q:'Glutamine',E:'Glutamate',G:'Glycine',H:'Histidine',I:'Isoleucine',L:'Leucine',K:'Lysine',M:'Methionine',F:'Phenylalanine',P:'Proline',S:'Serine',T:'Threonine',W:'Tryptophan',Y:'Tyrosine',V:'Valine','*':'Stop'};

/** A pasted strand: letters only after spaces, numbers and a FASTA header are removed. DNA reads as its RNA. */
export function readSequence(text:string):string|null{
 const body=text.split(/\r?\n/).filter(line=>!line.startsWith('>')).join('').replace(/[\s\d]/g,'').toUpperCase().replace(/T/g,'U');
 return body.length>=12&&body.length<=MAX_RNA_LENGTH&&/^[ACGU]+$/.test(body)?body:null;
}

export type Translation={start:number;stop:number|null;protein:string;complete:boolean};
/** The standard genetic code, read from the first AUG to the first stop codon in that frame. */
export function translateRna(sequence:string):Translation|null{
 const start=sequence.indexOf('AUG');
 if(start<0)return null;
 let protein='';
 for(let at=start;at+3<=sequence.length;at+=3){
  const amino=CODONS[sequence.slice(at,at+3)];
  if(amino==='*')return {start,stop:at,protein,complete:true};
  protein+=amino;
 }
 return {start,stop:null,protein,complete:false};
}

// Turner 2004 stacking energies in kcal/mol, keyed by the pair 5'->3' then the pair stacked on it.
const STACK:Record<string,Record<string,number>>={
 AU:{AU:-.93,CG:-2.24,GC:-2.08,UA:-1.10,GU:-.55,UG:-1.36},CG:{AU:-2.11,CG:-3.26,GC:-2.36,UA:-2.08,GU:-1.41,UG:-2.11},GC:{AU:-2.35,CG:-3.42,GC:-3.26,UA:-2.24,GU:-1.53,UG:-2.51},
 UA:{AU:-1.33,CG:-2.35,GC:-2.11,UA:-.93,GU:-1.00,UG:-1.27},GU:{AU:-1.27,CG:-2.51,GC:-2.11,UA:-1.36,GU:+.47,UG:+1.29},UG:{AU:-1.00,CG:-1.53,GC:-1.41,UA:-.55,GU:+.30,UG:+.47}};
const HAIRPIN=[0,0,0,5.4,5.6,5.7,5.4,6.0,5.5,6.4],BULGE=[0,3.8,2.8,3.2,3.6,4.0,4.4,4.59,4.7,4.8,4.9],INTERIOR=[0,0,.5,1.6,1.1,2.0,2.0,2.2,2.3,2.4,2.5];
const growth=(table:number[],size:number)=>size<table.length?table[size]:table[table.length-1]+1.08*Math.log(size/(table.length-1));
const canPair=(a:string,b:string)=>(a+b) in STACK;
const END_PENALTY=(pair:string)=>pair==='AU'||pair==='UA'||pair==='GU'||pair==='UG'?.45:0;
const MULTI_A=3.4,MULTI_B=0,MULTI_C=.4,MAX_LOOP=30;
// Average values in place of the full tables: a mismatch closing a hairpin, and dangling bases beside a stem.
const HAIRPIN_MISMATCH=-.8,STEM_DANGLE=-.4;

/** A minimum-free-energy fold in the Zuker style, using stacking and loop-length terms only. It leaves
 * out dangling ends and terminal mismatches, so it's a useful sketch and not a substitute for ViennaRNA. */
export function foldRna(sequence:string):{pairs:Int32Array;energy:number}{
 const n=sequence.length,pairs=new Int32Array(n).fill(-1);
 if(n>MAX_FOLD_LENGTH)throw Error(`Folding is limited to ${MAX_FOLD_LENGTH} bases.`);
 const V=new Float32Array(n*n).fill(Infinity),W=new Float32Array(n*n).fill(0),M=new Float32Array(n*n).fill(Infinity),at=(i:number,j:number)=>i*n+j;
 const pair=(i:number,j:number)=>sequence[i]+sequence[j];
 const hairpin=(i:number,j:number)=>growth(HAIRPIN,j-i-1)+(j-i-1>3?HAIRPIN_MISMATCH:END_PENALTY(pair(i,j)));
 const stemEnd=(i:number,j:number)=>END_PENALTY(pair(i,j))+STEM_DANGLE;
 const inner=(i:number,j:number,k:number,l:number)=>{
  const left=k-i-1,right=j-l-1;
  if(!left&&!right)return STACK[pair(i,j)]?.[pair(k,l)]??0;
  if(!left||!right){const size=left+right;return growth(BULGE,size)+(size===1?STACK[pair(i,j)]?.[pair(k,l)]??0:END_PENALTY(pair(i,j))+END_PENALTY(pair(k,l)));}
  return growth(INTERIOR,left+right)+Math.min(3,.6*Math.abs(left-right))+(END_PENALTY(pair(i,j))+END_PENALTY(pair(k,l)))*1.5;
 };
 for(let span=4;span<n;span+=1)for(let i=0;i+span<n;i+=1){
  const j=i+span;
  if(canPair(sequence[i],sequence[j])){
   let best=hairpin(i,j);
   for(let k=i+1;k<j-4&&k-i-1<=MAX_LOOP;k+=1)for(let l=j-1;l>k+3&&(k-i-1)+(j-l-1)<=MAX_LOOP;l-=1){
    const inside=V[at(k,l)];
    if(inside!==Infinity){const energy=inner(i,j,k,l)+inside;if(energy<best)best=energy;}
   }
   for(let k=i+2;k<j-1;k+=1){const energy=M[at(i+1,k-1)]+M[at(k,j-1)]+MULTI_A+MULTI_C+END_PENALTY(pair(i,j));if(energy<best)best=energy;}
   V[at(i,j)]=best;
  }
  let multi=Math.min(M[at(i+1,j)]+MULTI_B,M[at(i,j-1)]+MULTI_B,V[at(i,j)]+MULTI_C+(V[at(i,j)]===Infinity?0:stemEnd(i,j)));
  for(let k=i+1;k<j;k+=1){const energy=M[at(i,k)]+M[at(k+1,j)];if(energy<multi)multi=energy;}
  M[at(i,j)]=multi;
  let open=Math.min(W[at(i+1,j)],W[at(i,j-1)],V[at(i,j)]===Infinity?Infinity:V[at(i,j)]+stemEnd(i,j));
  for(let k=i+1;k<j;k+=1){const energy=W[at(i,k)]+W[at(k+1,j)];if(energy<open)open=energy;}
  W[at(i,j)]=open;
 }
 const close=(a:number,b:number)=>Math.abs(a-b)<1e-3;
 const stack:Array<['W'|'V'|'M',number,number]>=n>1?[['W',0,n-1]]:[];
 while(stack.length){
  const [table,i,j]=stack.pop()!;
  if(i>=j)continue;
  if(table==='W'){
   const value=W[at(i,j)];
   if(close(value,W[at(i+1,j)])){stack.push(['W',i+1,j]);continue;}
   if(close(value,W[at(i,j-1)])){stack.push(['W',i,j-1]);continue;}
   if(V[at(i,j)]!==Infinity&&close(value,V[at(i,j)]+stemEnd(i,j))){stack.push(['V',i,j]);continue;}
   for(let k=i+1;k<j;k+=1)if(close(value,W[at(i,k)]+W[at(k+1,j)])){stack.push(['W',i,k],['W',k+1,j]);break;}
  }else if(table==='V'){
   pairs[i]=j;pairs[j]=i;
   const value=V[at(i,j)];
   if(close(value,hairpin(i,j)))continue;
   let done=false;
   for(let k=i+1;k<j-4&&k-i-1<=MAX_LOOP&&!done;k+=1)for(let l=j-1;l>k+3&&(k-i-1)+(j-l-1)<=MAX_LOOP;l-=1){
    if(V[at(k,l)]!==Infinity&&close(value,inner(i,j,k,l)+V[at(k,l)])){stack.push(['V',k,l]);done=true;break;}
   }
   if(done)continue;
   for(let k=i+2;k<j-1;k+=1)if(close(value,M[at(i+1,k-1)]+M[at(k,j-1)]+MULTI_A+MULTI_C+END_PENALTY(pair(i,j)))){stack.push(['M',i+1,k-1],['M',k,j-1]);break;}
  }else{
   const value=M[at(i,j)];
   if(close(value,M[at(i+1,j)]+MULTI_B)){stack.push(['M',i+1,j]);continue;}
   if(close(value,M[at(i,j-1)]+MULTI_B)){stack.push(['M',i,j-1]);continue;}
   if(V[at(i,j)]!==Infinity&&close(value,V[at(i,j)]+MULTI_C+stemEnd(i,j))){stack.push(['V',i,j]);continue;}
   for(let k=i+1;k<j;k+=1)if(close(value,M[at(i,k)]+M[at(k+1,j)])){stack.push(['M',i,k],['M',k+1,j]);break;}
  }
 }
 return {pairs,energy:W[at(0,n-1)]};
}
export const dotBracket=(pairs:Int32Array)=>Array.from(pairs,(partner,index)=>partner<0?'.':partner>index?'(':')').join('');

/** Read a reference map supplied with a sequence. This only validates and
 * displays the recorded pairs. It makes no claim about physical folding. */
export function readReferencePairs(structure:string,length:number):Int32Array{
 if(structure.length!==length||length>MAX_FOLD_LENGTH||!/^[.()]+$/.test(structure))throw Error('The reference must have one dot or parenthesis per base, up to 1,200 bases.');
 const pairs=new Int32Array(length).fill(-1),open:number[]=[];
 for(let at=0;at<length;at++){
  if(structure[at]==='(')open.push(at);
  if(structure[at]!==')')continue;
  const partner=open.pop();
  if(partner===undefined)throw Error('The reference has an unmatched closing parenthesis.');
  pairs[partner]=at;pairs[at]=partner;
 }
 if(open.length)throw Error('The reference has an unmatched opening parenthesis.');
 return pairs;
}

export function readRnaReferenceFile(text:string){
 const lines=text.trim().split(/\r?\n/).map(line=>line.trim()).filter(line=>line&&!line.startsWith('>'));
 const structure=lines.pop()||'',sequence=readSequence(lines.join(''));
 if(!sequence)throw Error('The reference file needs an RNA sequence followed by a dot-bracket line.');
 readReferencePairs(structure,sequence.length);
 return {sequence,structure};
}


/** Lays a fold out flat: each loop is a circle, each stem runs straight out of it. */
export function layoutFold(pairs:Int32Array):Float32Array{
 const n=pairs.length,positions=new Float32Array(n*3),STEP=1,RUNG=1.1;
 const place=(index:number,x:number,y:number)=>{positions[index*3]=x;positions[index*3+1]=y;};
 const loop=(first:number,last:number,cx:number,cy:number,heading:number,closed:boolean)=>{
  const members:Array<{at:number;stem:boolean}>=[];
  for(let index=first;index<=last;index+=1){
   members.push({at:index,stem:pairs[index]>index});
   if(pairs[index]>index)index=pairs[index];
  }
  const slots=members.reduce((sum,member)=>sum+(member.stem?2:1),closed?2:0)+(closed?0:1);
  const radius=Math.max(1.1,slots*STEP/(2*Math.PI));
  let angle=heading+(closed?Math.PI+2*Math.PI/slots*1.5:Math.PI/2),gap=2*Math.PI/slots;
  for(const member of members){
   if(!member.stem){place(member.at,cx+Math.cos(angle)*radius,cy+Math.sin(angle)*radius);angle+=gap;continue;}
   const mid=angle+gap/2,dirX=Math.cos(mid),dirY=Math.sin(mid),sideX=-dirY,sideY=dirX;
   let i=member.at,j=pairs[i],out=radius,lastI=i,lastJ=j;
   while(j>i){
    place(i,cx+dirX*out+sideX*-RUNG/2,cy+dirY*out+sideY*-RUNG/2);
    place(j,cx+dirX*out+sideX*RUNG/2,cy+dirY*out+sideY*RUNG/2);
    lastI=i;lastJ=j;out+=STEP;
    if(pairs[i+1]===j-1&&j-1>i+1){i+=1;j-=1;}else break;
   }
   const innerSlots=Math.max(4,(lastJ-lastI));
   const innerRadius=Math.max(1.1,innerSlots*STEP/(2*Math.PI));
   loop(lastI+1,lastJ-1,cx+dirX*(out-STEP+innerRadius),cy+dirY*(out-STEP+innerRadius),mid,true);
   angle+=gap*2;
  }
 };
 loop(0,n-1,0,0,0,false);
 return positions;
}

/** The strand's translator. Every base is a node. Reading and pairing are calculated from the letters. */
export function rnaScene(sequence:string,name='Pasted RNA',structure?:string):NodeScene{
 const n=sequence.length,translation=translateRna(sequence),canFold=n<=MAX_FOLD_LENGTH;
 const fold=structure!==undefined?{pairs:readReferencePairs(structure,n),energy:null}:canFold?foldRna(sequence):null;
 const codonOf=(index:number)=>{
  if(!translation||index<translation.start)return null;
  const end=translation.stop===null?n:translation.stop+3;
  if(index>=end)return null;
  const offset=index-translation.start,number=Math.floor(offset/3),start=translation.start+number*3;
  const codon=sequence.slice(start,start+3);
  return codon.length===3?{number,codon,amino:CODONS[codon]}:null;
 };
 const nodes:SceneNode[]=Array.from(sequence,(base,index)=>{
  const read=codonOf(index),partner=fold?fold.pairs[index]:-1;
  return {id:`base-${index}`,label:`${base}${index+1}`,tone:0,group:base,ref:{kind:'calculation',id:`${name}:base:${index+1}`},
   details:[['Base',base],['Position',String(index+1)],['Codon',read?`${read.codon}, number ${read.number+1}`:'Outside the reading frame'],['Amino acid',read?AMINO_NAMES[read.amino]:'None'],['Paired with',partner>=0?`${sequence[partner]}${partner+1}`:fold?'Unpaired':'Not folded']]};
 });
 const backbone=new Uint32Array((n-1)*2);
 for(let index=0;index<n-1;index+=1){backbone[index*2]=index;backbone[index*2+1]=index+1;}
 // The strand: a gentle coil, so a long sequence still reads as one continuous thing.
 const strand=new Float32Array(n*3),turns=Math.max(1,n/34),radius=.55;
 for(let index=0;index<n;index+=1){const t=n>1?index/(n-1):0,angle=t*turns*2*Math.PI;strand[index*3]=(t-.5)*Math.max(4,n*.022);strand[index*3+1]=Math.cos(angle)*radius;strand[index*3+2]=Math.sin(angle)*radius;}
 const formations:NodeScene['formations']=[{id:'strand',label:'The strand',description:'Every base in order, five prime to three prime, coiled so its length fits. The coil is only for display.',positions:fitPositions(strand,3.2),axes:[{label:"5' to 3'",low:'Start',high:'End'}],links:backbone}];
 if(translation&&translation.protein.length){
  const codons=new Float32Array(n*3),columns=Math.ceil(Math.sqrt(translation.protein.length*2.2));
  const outside=[...Array(n).keys()].filter(index=>!codonOf(index));
  for(let index=0;index<n;index+=1){
   const read=codonOf(index);
   if(read){const offset=(index-translation.start)%3,column=read.number%columns,row=Math.floor(read.number/columns);codons[index*3]=column*4+offset;codons[index*3+1]=-row*3;}
  }
  const rows=Math.ceil(translation.protein.length/columns);
  outside.forEach((index,order)=>{codons[index*3]=(order%(columns*4))*1;codons[index*3+1]=-(rows+1+Math.floor(order/(columns*4)))*3;codons[index*3+2]=-1;});
  formations.push({id:'codons',label:'Reading it',description:`Three bases per block, read from the first AUG. It makes ${translation.protein.length} amino acids${translation.complete?' and reaches a stop codon':' with no stop codon before the sequence ends'}. Bases outside the frame sit below.`,positions:fitPositions(codons,3.2),axes:[{label:'Codon order',low:'First',high:'Last'}]});
 }
 if(fold){
  const links=[...backbone];
  for(let index=0;index<n;index+=1)if(fold.pairs[index]>index)links.push(index,fold.pairs[index]);
  const paired=Array.from(fold.pairs).filter(partner=>partner>=0).length/2;
  formations.unshift({id:'fold',label:fold.energy===null?'Reference pairing':'How it folds',description:fold.energy===null?`${paired} pairs from the supplied reference. The app did not predict a fold or calculate an energy.`:`A calculated sketch: ${paired} base pairs at about ${fold.energy.toFixed(1)} kcal/mol. It uses stacking and loop energies only, not a full solver, and real folding depends on conditions.`,positions:fitPositions(layoutFold(fold.pairs),3),axes:[{label:'Flat layout of the pairing. Distance has no physical meaning'}],links:new Uint32Array(links)});
 }
 return {version:1,title:`${name}: ${n} bases`,space:'molecule',source:name,nodes,formations,links:backbone,
  groups:Object.entries(BASE_COLORS).map(([id,color])=>({id,label:{A:'Adenine',U:'Uracil',G:'Guanine',C:'Cytosine'}[id]!,color})),
  legend:`One dot per base.${translation?` Protein of ${translation.protein.length} amino acids${translation.protein.length>42?`, starting ${translation.protein.slice(0,42)}`:`: ${translation.protein}`}`:' No AUG, so nothing is read.'}`,
  basis:{kind:'calculation',note:structure!==undefined?'Pairings are drawn from the supplied reference. Only the layout and reading frame are calculated.':canFold?`Reading is exact, from the letters you supplied. The fold is a rough sketch: on yeast tRNA-Phe, a hard test case, this method recovers ${FOLD_BENCHMARK.correct} of its ${FOLD_BENCHMARK.known} known pairs. For study only, never clinical use.`:`Calculated from the letters. Sequences over ${MAX_FOLD_LENGTH} bases aren't folded.`}};
}

/** The start of the human beta-globin (HBB) coding sequence, a well-known public example. */
export const EXAMPLE_RNA='AUGGUGCAUCUGACUCCUGAGGAGAAGUCUGCCGUUACUGCCCUGUGGGGCAAGGUGAACGUGGAUGAAGUUGGUGGUGAGGCCCUGGGCAGG';
