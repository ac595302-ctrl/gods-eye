import {safeExternalFetch} from '../../../platform/network/server/safeExternalFetch';
import {walletChain,type ToolResult,type ToolSection,type WalletExtra,type WalletFlow} from '../contracts/investigate';
import {gather,getJson,nothingAnswered,toolError,type ToolFetch} from './toolFetch';
import {sanctionMatch,sanctionsList,type SanctionsList} from './sanctionsList';

type Json=Record<string,any>;
const list=(value:unknown):Json[]=>Array.isArray(value)?value:[];
interface Move{tx:string;time:string;counterparty:string;label?:string;amount:number;direction:'in'|'out'}
/** One bitcoin transaction as moves with this address: what it paid to others, or who paid it. Change that returns to the
 * same address is not a payment. */
export function bitcoinMoves(transactions:Json[],address:string):Move[]{
 return transactions.flatMap((tx):Move[]=>{
  const time=tx.status?.block_time?new Date(tx.status.block_time*1000).toISOString():'',inputs=list(tx.vin).map(item=>item.prevout||{}),outputs=list(tx.vout),own=inputs.filter(item=>item.scriptpubkey_address===address).reduce((sum,item)=>sum+Number(item.value||0),0);
  const totalIn=inputs.reduce((sum,item)=>sum+Number(item.value||0),0)||1;
  if(own){
   // With several payers, only this address's share of each output is its own.
   const share=own/totalIn;
   return outputs.filter(item=>item.scriptpubkey_address&&item.scriptpubkey_address!==address).map(item=>({tx:tx.txid,time,counterparty:item.scriptpubkey_address,amount:Number(item.value||0)*share/1e8,direction:'out' as const}));
  }
  const received=outputs.filter(item=>item.scriptpubkey_address===address).reduce((sum,item)=>sum+Number(item.value||0),0);
  if(!received)return [];
  return inputs.filter(item=>item.scriptpubkey_address).map(item=>({tx:tx.txid,time,counterparty:item.scriptpubkey_address,amount:received*(Number(item.value||0)/totalIn)/1e8,direction:'in' as const}));
 });
}
export function ethereumMoves(transactions:Json[],address:string):Move[]{
 const me=address.toLowerCase();
 return transactions.flatMap((tx):Move[]=>{
  const from=String(tx.from?.hash||''),to=String(tx.to?.hash||''),amount=Number(tx.value||0)/1e18;
  if(!amount||!from||!to||tx.status==='error')return [];
  const out=from.toLowerCase()===me,other=out?tx.to:tx.from;
  return [{tx:String(tx.hash),time:String(tx.timestamp||''),counterparty:out?to:from,...(other?.name||other?.ens_domain_name?{label:String(other.ens_domain_name||other.name).slice(0,80)}:{}),amount,direction:out?'out' as const:'in' as const}];
 });
}
export function walletFlows(moves:Move[],listed:(address:string)=>ReturnType<typeof sanctionMatch>|undefined):WalletFlow[]{
 const flows=new Map<string,WalletFlow&{txs:Set<string>}>();
 for(const move of moves){
  const flow=flows.get(move.counterparty)||{address:move.counterparty,inAmount:0,outAmount:0,transactions:0,txs:new Set<string>(),...(move.label?{label:move.label}:{})};
  if(move.direction==='in')flow.inAmount+=move.amount;else flow.outAmount+=move.amount;
  flow.txs.add(move.tx);
  flows.set(move.counterparty,flow);
 }
 return [...flows.values()].map(({txs,...flow})=>{const match=listed(flow.address);return {...flow,transactions:txs.size,...(match?{listed:match}:{})};}).sort((a,b)=>Number(Boolean(b.listed))-Number(Boolean(a.listed))||(b.inAmount+b.outAmount)-(a.inAmount+a.outAmount));
}
const amount=(value:number,unit:string)=>`${value.toLocaleString('en-US',{maximumFractionDigits:value>=100?2:6})} ${unit}`;

export async function walletTrace(input:string,options:{signal:AbortSignal;fetchUrl?:ToolFetch;sanctions?:()=>Promise<SanctionsList>;now?:Date}):Promise<ToolResult<WalletExtra>>{
 const address=input.trim(),chain=walletChain(address);
 if(!chain)throw toolError('Enter a Bitcoin or Ethereum address.');
 const {signal}=options,fetchUrl=options.fetchUrl||safeExternalFetch,retrievedAt=(options.now||new Date()).toISOString(),unit=chain==='bitcoin'?'BTC':'ETH';
 const name=chain==='bitcoin'?'mempool.space':'Blockscout';
 const {values,failed}=await gather({
  [name]:async()=>{
   if(chain==='bitcoin'){
    const [summary,transactions]=await Promise.all([getJson<Json>(fetchUrl,`https://mempool.space/api/address/${address}`,signal),getJson<Json[]>(fetchUrl,`https://mempool.space/api/address/${address}/txs`,signal,{limit:8*1024*1024})]);
    const stats=summary.chain_stats||{};
    return {balance:(Number(stats.funded_txo_sum||0)-Number(stats.spent_txo_sum||0))/1e8,received:Number(stats.funded_txo_sum||0)/1e8,sent:Number(stats.spent_txo_sum||0)/1e8,total:Number(stats.tx_count||0),moves:bitcoinMoves(list(transactions),address),sampled:list(transactions).length,label:'',contract:false,scam:false};
   }
   const base=`https://eth.blockscout.com/api/v2/addresses/${address}`,[summary,counters,page]=await Promise.all([getJson<Json>(fetchUrl,base,signal),getJson<Json>(fetchUrl,base+'/counters',signal).catch(()=>({}) as Json),getJson<Json>(fetchUrl,base+'/transactions',signal,{limit:8*1024*1024})]);
   const transactions=list(page.items);
   return {balance:Number(summary.coin_balance||0)/1e18,received:NaN,sent:NaN,total:Number(counters.transactions_count||0),moves:ethereumMoves(transactions,address),sampled:transactions.length,label:String(summary.ens_domain_name||summary.name||''),contract:summary.is_contract===true&&summary.proxy_type!=='eip7702',scam:summary.is_scam===true};
  },
  'OFAC sanctions list':()=>(options.sanctions||(()=>sanctionsList(fetchUrl)))(),
 },signal);
 const chainData=(values as Json)[name] as {balance:number;received:number;sent:number;total:number;moves:Move[];sampled:number;label:string;contract:boolean;scam:boolean}|undefined,sanctions=(values as Json)['OFAC sanctions list'] as SanctionsList|undefined;
 if(!chainData){const reason=failed.find(item=>item.source===name)?.reason||'';throw nothingAnswered([{reason}],`${name} did not answer for this address. ${reason}`.trim());};
 const listed=(value:string)=>{const entry=sanctions?.wallets.get(value.toLowerCase());return entry?sanctionMatch(entry,1):undefined;};
 const flows=walletFlows(chainData.moves,listed),own=listed(address),flagged=flows.filter(flow=>flow.listed);
 const explorer=(value:string)=>chain==='bitcoin'?`https://mempool.space/address/${value}`:`https://eth.blockscout.com/address/${value}`;
 const sections:ToolSection[]=[{id:'wallet',title:'Address',facts:[{label:'Network',value:chain==='bitcoin'?'Bitcoin':'Ethereum'},...(chainData.label?[{label:'Public name',value:chainData.label}]:[]),...(chainData.contract?[{label:'Kind',value:'Contract'}]:[]),{label:'Balance',value:amount(chainData.balance,unit)},...(Number.isFinite(chainData.received)?[{label:'Received in all',value:amount(chainData.received,unit)},{label:'Sent in all',value:amount(chainData.sent,unit)}]:[]),{label:'Transactions',value:chainData.total?chainData.total.toLocaleString('en-US'):'Not given'},...(chainData.scam?[{label:'Explorer warning',value:'Marked as a scam by the explorer',warn:true}]:[]),
  {label:'US sanctions list',value:own?`Listed under ${own.name}`:sanctions?'This address is not on the list':'Not checked',warn:Boolean(own),...(own?{url:own.url}:{})}],note:`Counterparties come from the ${chainData.sampled} most recent transactions, not the whole history.`}];
 if(flows.length)sections.push({id:'flows',title:'Counterparties',table:{columns:['Address','Received from',`Sent to`,'Transactions'],rows:flows.slice(0,60).map(flow=>({cells:[flow.label?`${flow.label} (${flow.address})`:flow.address,flow.inAmount?amount(flow.inAmount,unit):'',flow.outAmount?amount(flow.outAmount,unit):'',String(flow.transactions)],url:explorer(flow.address),warn:Boolean(flow.listed)})),...(flows.length>60?{more:flows.length-60}:{})},note:chain==='bitcoin'?'A bitcoin payment can have many payers; amounts are shared in proportion. An address is not a person.':'Plain transfers of ETH only; token transfers are not included.'});
 const series=chainData.moves.filter(move=>move.time).sort((a,b)=>a.time.localeCompare(b.time)).map(({time,amount:value,direction,counterparty,tx})=>({time,amount:value,direction,counterparty,tx}));
 return {tool:'wallet',subject:address,title:chainData.label||address,retrievedAt,
  summary:`${chain==='bitcoin'?'Bitcoin':'Ethereum'} address ${address}: balance ${amount(chainData.balance,unit)}, ${flows.length} counterpart${flows.length===1?'y':'ies'} in its ${chainData.sampled} most recent transactions${own?'; the address itself is on the US sanctions list':flagged.length?`; ${flagged.length} of them on the US sanctions list`:''}.`,
  sections,sources:[{name,url:explorer(address),retrievedAt},...(sanctions?[{name:'US Treasury OFAC SDN list',url:'https://sanctionssearch.ofac.treas.gov/',retrievedAt:sanctions.readAt}]:[])],failed,
  entities:[{key:`wallet:${chain}:${address.toLowerCase()}`,kind:'wallet',label:chainData.label||address,url:explorer(address)},...flows.slice(0,24).map(flow=>({key:`wallet:${chain}:${flow.address.toLowerCase()}`,kind:'wallet' as const,label:flow.label||flow.address,url:explorer(flow.address)}))],
  links:flows.slice(0,24).map(flow=>({from:`wallet:${chain}:${address.toLowerCase()}`,to:`wallet:${chain}:${flow.address.toLowerCase()}`,relation:'linked_to' as const,text:`${flow.inAmount?`Received ${amount(flow.inAmount,unit)} from`:''}${flow.inAmount&&flow.outAmount?' and ':''}${flow.outAmount?`sent ${amount(flow.outAmount,unit)} to`:''} ${flow.address} in ${flow.transactions} recent transaction${flow.transactions===1?'':'s'}.`,source:name})),
  extra:{chain,unit,balance:chainData.balance,received:chainData.received,sent:chainData.sent,transactions:chainData.total,flows:flows.slice(0,120),series:series.slice(-200),sampled:chainData.sampled,...(own?{listed:own}:{})}};
}
