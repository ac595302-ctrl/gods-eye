import {instrumentFromQuote,type TypedInstrument} from './instrumentKey';
import {stableHash} from '../../../utils/stableHash';
/** A discounted cash flow you can open and change. Every input is either a reported figure or a
 * named setting, and nothing here predicts a price: it says what the settings imply. */
export type StatementYear={fiscalYearEnd:string;revenue?:number;costOfRevenue?:number;operatingExpense?:number;ebitda?:number;tax?:number;pretaxIncome?:number;depreciation?:number;capex?:number;freeCashFlow?:number;interestExpense?:number;netIncome?:number;dilutedEps?:number;stockholdersEquity?:number};
export type ValuationFacts={symbol:string;instrument?:TypedInstrument;issuerName?:string;instrumentType?:string;currency?:string;financialCurrency?:string;exchange?:string;price?:number;shares?:number;beta?:number;marketCap?:number;totalDebt?:number;cash?:number;riskFreePct?:number;/** Observation date of riskFreePct (FRED DGS10). */riskFreeDate?:string;statements:StatementYear[];source:string;retrievedAt:string};
export type ValuationAssumptions={growthPct:number;fcfMarginPct:number;discountPct:number;terminalGrowthPct:number;years:number;uncertainty:number};
export type DiscountBuild={riskFreePct:number;beta:number;equityPremiumPct:number;costOfEquityPct:number;costOfDebtPct:number;costOfDebtReported:boolean;taxPct:number;equityWeight:number;debtWeight:number;waccPct:number};
export type ProjectedYear={year:number;revenue:number;freeCashFlow:number;presentValue:number};
export type ValuationResult={years:ProjectedYear[];terminalValue:number;presentTerminal:number;enterpriseValue:number;equityValue:number;perShare:number;terminalShare:number};
export type SimulatedPath={freeCashFlow:number[];perShare:number;settings:{growthPct:number;fcfMarginPct:number;discountPct:number;terminalGrowthPct:number}};
export type ValuationSimulation={runs:number;seed:number;p5:number;median:number;p95:number;mean:number;chanceAbovePrice:number|null;paths:SimulatedPath[];bands:{p5:number[];median:number[];p95:number[]};histogram:{from:number;to:number;count:number}[]};

export const EQUITY_PREMIUM_DEFAULT_PCT=5;
const clamp=(value:number,low:number,high:number)=>Math.min(high,Math.max(low,value));
const finite=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value);
const percentile=(sorted:number[],share:number)=>{
 if(!sorted.length)return NaN;
 const at=(sorted.length-1)*share,low=Math.floor(at),high=Math.ceil(at);
 return sorted[low]+(sorted[high]-sorted[low])*(at-low);
};
const ordered=(facts:ValuationFacts)=>[...facts.statements].sort((a,b)=>a.fiscalYearEnd.localeCompare(b.fiscalYearEnd));

/** A cash flow model is only offered where its inputs mean something. The reason is shown as is. */
export function valuationFit(facts:ValuationFacts):{fits:true}|{fits:false;reason:string}{
 const type=String(facts.instrumentType||'').toUpperCase();
 if(type&&type!=='EQUITY')return {fits:false,reason:`This values a company's own cash flow, and ${facts.symbol} is a fund or other instrument with no company statements.`};
 const years=ordered(facts).filter(year=>finite(year.revenue)&&finite(year.freeCashFlow));
 if(years.length<2)return {fits:false,reason:`The provider didn't report at least two years of revenue and free cash flow for ${facts.symbol}.`};
 if(!years.some(year=>finite(year.capex)||finite(year.costOfRevenue)))return {fits:false,reason:`${facts.symbol}'s statements don't separate costs and capital spending, which is usual for banks and insurers. Free cash flow doesn't describe that kind of business, so this model isn't used.`};
 if(!finite(facts.shares)||facts.shares<=0)return {fits:false,reason:`The provider didn't report a share count for ${facts.symbol}.`};
 if(facts.financialCurrency&&facts.currency&&facts.financialCurrency.toUpperCase()!==facts.currency.toUpperCase())return {fits:false,reason:`${facts.symbol} reports in ${facts.financialCurrency} and trades in ${facts.currency}. No conversion is applied, so a value per share isn't given.`};
 return {fits:true};
}

/** The discount rate, built in the open: cost of equity from the risk-free rate, beta and an equity
 * premium, cost of debt from reported interest when there is any. */
export function buildDiscountRate(facts:ValuationFacts,equityPremiumPct=EQUITY_PREMIUM_DEFAULT_PCT):DiscountBuild{
 const latest=ordered(facts).at(-1),riskFreePct=finite(facts.riskFreePct)?facts.riskFreePct:4,beta=finite(facts.beta)?facts.beta:1;
 const taxPct=latest&&finite(latest.tax)&&finite(latest.pretaxIncome)&&latest.pretaxIncome>0?clamp(latest.tax/latest.pretaxIncome*100,0,40):21;
 const debt=finite(facts.totalDebt)?Math.max(0,facts.totalDebt):0,equity=finite(facts.marketCap)?Math.max(0,facts.marketCap):0;
 const reported=latest&&finite(latest.interestExpense)&&debt>0?Math.abs(latest.interestExpense)/debt*100:NaN;
 const costOfDebtReported=Number.isFinite(reported)&&reported>0&&reported<25;
 const costOfDebtPct=costOfDebtReported?reported:riskFreePct+1.5;
 const total=debt+equity,debtWeight=total>0?debt/total:0,equityWeight=1-debtWeight;
 const costOfEquityPct=riskFreePct+beta*equityPremiumPct;
 return {riskFreePct,beta,equityPremiumPct,costOfEquityPct,costOfDebtPct,costOfDebtReported,taxPct,equityWeight,debtWeight,waccPct:equityWeight*costOfEquityPct+debtWeight*costOfDebtPct*(1-taxPct/100)};
}

/** Starting settings read from the statements. A share of value can't rest on growth outlasting
 * the economy, so long-run growth stays at or under the risk-free rate. */
export function defaultAssumptions(facts:ValuationFacts):ValuationAssumptions{
 const years=ordered(facts).filter(year=>finite(year.revenue)&&year.revenue>0),first=years[0],last=years.at(-1);
 const span=first&&last?Math.max(1,years.length-1):1;
 const growth=first&&last&&first.revenue!>0?(Math.pow(last.revenue!/first.revenue!,1/span)-1)*100:0;
 const recent=years.slice(-3).filter(year=>finite(year.freeCashFlow));
 const margin=recent.length?recent.reduce((sum,year)=>sum+year.freeCashFlow!/year.revenue!,0)/recent.length*100:0;
 const discount=buildDiscountRate(facts).waccPct,riskFree=finite(facts.riskFreePct)?facts.riskFreePct:4;
 return {growthPct:round(clamp(growth,-10,25)),fcfMarginPct:round(clamp(margin,-30,60)),discountPct:round(clamp(discount,4,20)),terminalGrowthPct:round(Math.min(2.5,riskFree)),years:5,uncertainty:1};
}
const round=(value:number,places=1)=>Number(value.toFixed(places));

function project(baseRevenue:number,netCash:number,shares:number,growthPct:number,fcfMarginPct:number,discountPct:number,terminalGrowthPct:number,years:number):ValuationResult|null{
 if(discountPct-terminalGrowthPct<0.5)return null;
 const projected:ProjectedYear[]=[];let revenue=baseRevenue,present=0;
 for(let year=1;year<=years;year+=1){
  // Growth fades in a straight line to the long-run rate rather than running flat, then dropping.
  const rate=growthPct+(terminalGrowthPct-growthPct)*(year-1)/Math.max(1,years);
  revenue*=1+rate/100;
  const freeCashFlow=revenue*fcfMarginPct/100,presentValue=freeCashFlow/Math.pow(1+discountPct/100,year);
  present+=presentValue;projected.push({year,revenue,freeCashFlow,presentValue});
 }
 const lastCash=projected[projected.length-1].freeCashFlow;
 const terminalValue=lastCash*(1+terminalGrowthPct/100)/((discountPct-terminalGrowthPct)/100);
 const presentTerminal=terminalValue/Math.pow(1+discountPct/100,years);
 const enterpriseValue=present+presentTerminal,equityValue=enterpriseValue+netCash;
 return {years:projected,terminalValue,presentTerminal,enterpriseValue,equityValue,perShare:equityValue/shares,terminalShare:enterpriseValue>0?presentTerminal/enterpriseValue:0};
}
const baseFacts=(facts:ValuationFacts)=>({revenue:ordered(facts).filter(year=>finite(year.revenue)).at(-1)?.revenue??0,netCash:(facts.cash??0)-(facts.totalDebt??0),shares:facts.shares??0});

export function valueCompany(facts:ValuationFacts,assumptions:ValuationAssumptions):ValuationResult|null{
 const {revenue,netCash,shares}=baseFacts(facts);
 if(!(revenue>0)||!(shares>0))return null;
 return project(revenue,netCash,shares,assumptions.growthPct,assumptions.fcfMarginPct,assumptions.discountPct,assumptions.terminalGrowthPct,assumptions.years);
}

/** Small and repeatable, so one set of settings always draws the same futures. */
function generator(seed:number){
 let state=seed>>>0;
 const uniform=()=>{state=(state+0x6D2B79F5)>>>0;let t=state;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};
 return ()=>Math.sqrt(-2*Math.log(Math.max(uniform(),1e-9)))*Math.cos(2*Math.PI*uniform());
}

export function simulateValuation(facts:ValuationFacts,assumptions:ValuationAssumptions,{runs=1600,keptPaths=240,seed=20261031,bins=18}:{runs?:number;keptPaths?:number;seed?:number;bins?:number}={}):ValuationSimulation|null{
 const {revenue,netCash,shares}=baseFacts(facts);
 if(!(revenue>0)||!(shares>0))return null;
 const normal=generator(seed),spread=assumptions.uncertainty,all:SimulatedPath[]=[];
 for(let run=0;run<runs;run+=1){
  const discount=clamp(assumptions.discountPct+normal()*1*spread,3,30);
  const terminal=Math.min(assumptions.terminalGrowthPct+normal()*.5*spread,discount-1);
  const growthPct=assumptions.growthPct+normal()*3*spread,fcfMarginPct=assumptions.fcfMarginPct+normal()*2*spread;
  const result=project(revenue,netCash,shares,growthPct,fcfMarginPct,discount,terminal,assumptions.years);
  if(result)all.push({freeCashFlow:[revenue*assumptions.fcfMarginPct/100,...result.years.map(year=>year.freeCashFlow)],perShare:result.perShare,settings:{growthPct,fcfMarginPct,discountPct:discount,terminalGrowthPct:terminal}});
 }
 if(!all.length)return null;
 const values=all.map(path=>path.perShare).sort((a,b)=>a-b),low=percentile(values,.02),high=percentile(values,.98),width=Math.max((high-low)/bins,1e-9);
 const histogram=Array.from({length:bins},(_,index)=>({from:low+index*width,to:low+(index+1)*width,count:0}));
 for(const value of values)histogram[clamp(Math.floor((value-low)/width),0,bins-1)].count+=1;
 const column=(share:number)=>all[0].freeCashFlow.map((_,year)=>percentile(all.map(path=>path.freeCashFlow[year]).sort((a,b)=>a-b),share));
 const stride=Math.max(1,Math.floor(all.length/keptPaths));
 return {runs:all.length,seed,p5:percentile(values,.05),median:percentile(values,.5),p95:percentile(values,.95),mean:values.reduce((sum,value)=>sum+value,0)/values.length,
  chanceAbovePrice:finite(facts.price)?values.filter(value=>value>facts.price!).length/values.length:null,
  paths:all.filter((_,index)=>index%stride===0).slice(0,keptPaths),bands:{p5:column(.05),median:column(.5),p95:column(.95)},histogram};
}

/** Turns the question around: the one setting that would make today's price the answer, with the
 * others left alone. A figure a person can judge, which says more than "cheap" or "expensive". */
export function whatPriceRequires(facts:ValuationFacts,assumptions:ValuationAssumptions):{growthPct:number|null;discountPct:number|null}{
 if(!finite(facts.price))return {growthPct:null,discountPct:null};
 const target=facts.price;
 const solve=(low:number,high:number,value:(setting:number)=>number|undefined)=>{
  const atLow=value(low),atHigh=value(high);
  if(atLow===undefined||atHigh===undefined||(atLow-target)*(atHigh-target)>0)return null;
  let from=low,to=high;
  for(let step=0;step<50;step+=1){
   const middle=(from+to)/2,at=value(middle);
   if(at===undefined)return null;
   if((at-target)*(atLow-target)>0)from=middle;else to=middle;
  }
  return round((from+to)/2);
 };
 return {
  growthPct:solve(-30,80,growthPct=>valueCompany(facts,{...assumptions,growthPct})?.perShare),
  discountPct:solve(assumptions.terminalGrowthPct+.6,40,discountPct=>valueCompany(facts,{...assumptions,discountPct})?.perShare),
 };
}

export type LatestBridge={fiscalYearEnd:string;steps:{label:string;value:number;kind:'total'|'cost'}[]};
/** How last year's revenue became free cash flow, from reported lines only. Other items are shown
 * as their own step so the bridge still adds up to the reported figure. */
export function latestCashBridge(facts:ValuationFacts):LatestBridge|null{
 const year=ordered(facts).filter(item=>finite(item.revenue)&&finite(item.freeCashFlow)).at(-1);
 if(!year)return null;
 const steps:LatestBridge['steps']=[{label:'Revenue',value:year.revenue!,kind:'total'}];let left=year.revenue!;
 for(const [label,value] of [['Cost of sales',year.costOfRevenue],['Running costs',year.operatingExpense],['Tax',year.tax],['Investment',finite(year.capex)?Math.abs(year.capex):undefined]] as const){
  if(finite(value)){steps.push({label,value:-Math.abs(value),kind:'cost'});left-=Math.abs(value);}
 }
 const other=year.freeCashFlow!-left;
 if(Math.abs(other)>year.revenue!*.0005)steps.push({label:'Other items',value:other,kind:other<0?'cost':'total'});
 steps.push({label:'Free cash flow',value:year.freeCashFlow!,kind:'total'});
 return {fiscalYearEnd:year.fiscalYearEnd,steps};
}

export type SettingChange={key:keyof ValuationAssumptions;label:string;from:number;to:number};
const SETTING_LABELS:Partial<Record<keyof ValuationAssumptions,string>>={growthPct:'Revenue growth',fcfMarginPct:'Cash margin',discountPct:'Discount rate',terminalGrowthPct:'Long-run growth'};
/** Plain requests that map to a setting, with no model involved. Anything else is reported as not
 * understood rather than guessed at. */
export function readValuationRequest(text:string,current:ValuationAssumptions):{changes:SettingChange[];understood:boolean}{
 const input=text.toLowerCase(),changes:SettingChange[]=[];
 const set=(key:keyof ValuationAssumptions,to:number)=>{if(Number.isFinite(to)&&!changes.some(change=>change.key===key))changes.push({key,label:SETTING_LABELS[key]||key,from:current[key],to:round(to)});};
 const number=(pattern:RegExp)=>{const match=input.match(pattern);return match?Number(match[1]):NaN;};
 const sign=/\b(fall|falls|drop|drops|shrink|shrinks|lower|down|lose|loses|decline|declines)\b/.test(input)?-1:1;
 const longRun=number(/(?:long[- ]run|terminal|long[- ]term|forever)[^\d-]*(-?\d+(?:\.\d+)?)/);
 if(Number.isFinite(longRun))set('terminalGrowthPct',longRun);
 const discount=number(/(?:discount(?: rate)?|wacc|required return|hurdle)[^\d-]*(-?\d+(?:\.\d+)?)/);
 if(Number.isFinite(discount))set('discountPct',discount);
 const marginPoints=number(/margins?[^\d]*?(\d+(?:\.\d+)?)\s*(?:points?|pts?)/);
 if(Number.isFinite(marginPoints))set('fcfMarginPct',current.fcfMarginPct+sign*marginPoints);
 else{const margin=number(/margins?[^\d-]*(-?\d+(?:\.\d+)?)\s*%/);if(Number.isFinite(margin))set('fcfMarginPct',margin);}
 if(!/(?:long[- ]run|terminal|long[- ]term|forever) growth/.test(input)){
  const growthPoints=number(/(?:growth|revenue|sales)[^\d]*?(\d+(?:\.\d+)?)\s*(?:points?|pts?)/);
  if(Number.isFinite(growthPoints))set('growthPct',current.growthPct+sign*growthPoints);
  else{const growth=number(/(?:growth|grows?|revenue|sales)[^\d-]*(-?\d+(?:\.\d+)?)\s*%/);if(Number.isFinite(growth))set('growthPct',sign*Math.abs(growth)===growth?growth:-Math.abs(growth));}
 }
 return {changes,understood:changes.length>0};
}

export function valuationSummary(facts:ValuationFacts,result:ValuationResult,simulation:ValuationSimulation|null){
 const money=(value:number)=>`${value.toFixed(2)} ${facts.currency||''}`.trim();
 return `Estimated ${money(result.perShare)} per share, with ${simulation?`${money(simulation.p5)} to ${money(simulation.p95)} across ${simulation.runs} simulated futures`:'no simulated range'}${finite(facts.price)?`, against ${money(facts.price)} at the time`:''}. ${Math.round(result.terminalShare*100)}% of the value lies beyond the forecast years. This follows from the settings and is not a forecast.`;
}

/** The instrument a valuation is about. Older cached inputs lack the typed field, so it's derived the same way. */
export function valuationInstrument(facts:Pick<ValuationFacts,'symbol'|'instrument'|'exchange'|'instrumentType'|'currency'>):TypedInstrument{
 return facts.instrument??instrumentFromQuote({symbol:facts.symbol,exchange:facts.exchange,quoteType:facts.instrumentType,currency:facts.currency,providerNamespace:'provider:yahoo-finance'});
}
/** The instrument's valuation series: every kept result for one listing shares it. */
export const valuationRecordId=(instrument:Pick<TypedInstrument,'key'>)=>`valuation:${instrument.key}`;
/** One kept result: changed settings or inputs make a new result, never a relabelled old one
 * (connected analysis plan §6). Keeping the same settings on the same inputs finds the same one. */
export function valuationResultId(instrument:Pick<TypedInstrument,'key'>,facts:Pick<ValuationFacts,'price'|'shares'|'totalDebt'|'cash'|'riskFreePct'|'beta'|'statements'|'source'>,assumptions:ValuationAssumptions){
 return `${valuationRecordId(instrument)}:${stableHash({assumptions,price:facts.price,shares:facts.shares,totalDebt:facts.totalDebt,cash:facts.cash,riskFreePct:facts.riskFreePct,beta:facts.beta,statements:facts.statements,source:facts.source})}`;
}
/** What changed between two kept results: settings first, then the value per share. */
export function compareValuations(before:{assumptions:ValuationAssumptions;perShare:number},after:{assumptions:ValuationAssumptions;perShare:number}){
 const labels:Record<keyof ValuationAssumptions,string>={growthPct:'Revenue growth',fcfMarginPct:'Cash margin',discountPct:'Discount rate',terminalGrowthPct:'Long-run growth',years:'Forecast years',uncertainty:'Uncertainty'};
 const changes:SettingChange[]=(Object.keys(labels) as Array<keyof ValuationAssumptions>).filter(key=>before.assumptions[key]!==after.assumptions[key])
  .map(key=>({key,label:labels[key],from:before.assumptions[key],to:after.assumptions[key]}));
 return {changes,perShare:{from:before.perShare,to:after.perShare}};
}

export type MultipleKey='pe'|'evEbitda'|'evRevenue'|'pb';
export interface TradingMultiple{key:MultipleKey;label:string;numerator:string;denominator:string;value:number|null;status:'value'|'not-meaningful'|'unavailable';reason?:string}
/** Trading multiples from the current price and the latest reported fiscal year (plan §6). Each
 * names its numerator, denominator and period. A loss or negative equity gives "not meaningful",
 * a missing input gives "unavailable"; nothing is estimated, derived from another share basis
 * or converted between currencies. */
export function tradingMultiples(facts:ValuationFacts):{period:string|null;basis:string;enterpriseValue:number|null;multiples:TradingMultiple[]}{
 const latest=ordered(facts).filter(year=>[year.revenue,year.ebitda,year.dilutedEps,year.stockholdersEquity].some(finite)).at(-1);
 const basis='Current price and market value over the latest reported annual figures. Not forward estimates.';
 const mismatch=facts.financialCurrency&&facts.currency&&facts.financialCurrency.toUpperCase()!==facts.currency.toUpperCase()
  ?`${facts.symbol} reports in ${facts.financialCurrency} and trades in ${facts.currency}. No conversion is applied.`:'';
 const enterpriseValue=finite(facts.marketCap)&&finite(facts.totalDebt)&&finite(facts.cash)?facts.marketCap+facts.totalDebt-facts.cash:null;
 const ratio=(key:MultipleKey,label:string,numerator:string,denominator:string,top:number|null|undefined,bottom:number|undefined,missing:string,negative:string):TradingMultiple=>{
  const base={key,label,numerator,denominator};
  if(mismatch)return {...base,value:null,status:'unavailable',reason:mismatch};
  if(!latest)return {...base,value:null,status:'unavailable',reason:'No reported annual figures.'};
  if(!finite(top)||!finite(bottom))return {...base,value:null,status:'unavailable',reason:missing};
  if(bottom<=0)return {...base,value:null,status:'not-meaningful',reason:negative};
  return {...base,value:top/bottom,status:'value'};
 };
 const period=latest?`Fiscal year ending ${latest.fiscalYearEnd}`:null;
 return {period,basis,enterpriseValue,multiples:[
  ratio('pe','Price to earnings','Share price','Diluted earnings per share',facts.price,latest?.dilutedEps,'The provider did not report diluted earnings per share.','Earnings were a loss, so price to earnings is not meaningful.'),
  ratio('evEbitda','Enterprise value to EBITDA','Market value + debt − cash','EBITDA',enterpriseValue,latest?.ebitda,enterpriseValue===null?'Market value, debt or cash is missing.':'The provider did not report EBITDA.','EBITDA was zero or negative, so this multiple is not meaningful.'),
  ratio('evRevenue','Enterprise value to revenue','Market value + debt − cash','Revenue',enterpriseValue,latest?.revenue,enterpriseValue===null?'Market value, debt or cash is missing.':'The provider did not report revenue.','Revenue was zero or negative.'),
  ratio('pb','Price to book','Market value','Shareholders\' equity',facts.marketCap,latest?.stockholdersEquity,'Market value or shareholders\' equity is missing.','Shareholders\' equity was negative, so price to book is not meaningful.'),
 ]};
}

/** One column of a scenario comparison: a kept result, or the current settings that are not kept yet. */
export type ScenarioColumn={id:string;label:string;current?:boolean;assumptions:ValuationAssumptions;perShare:number;range?:{p5:number;p95:number}|null;
 priceAtTime?:number;retrievedAt?:string;source?:string;statements?:unknown};
export type ScenarioRow={key:string;label:string;unit:'%'|'years'|'times'|'money'|'text';values:Array<number|string|null>;differs:boolean[]};
/** Side-by-side kept scenarios for one listing (22 Nov). Each cell is compared with the first column. When two
 * columns rest on different inputs (statements, price or source read at another time), the difference in value is
 * not only the settings', and the table says so rather than crediting the settings with it. No recalculation. */
export function scenarioComparison(columns:ScenarioColumn[]){
 const settingRows:Array<{key:keyof ValuationAssumptions;label:string;unit:ScenarioRow['unit']}>=[
  {key:'growthPct',label:'Revenue growth',unit:'%'},{key:'fcfMarginPct',label:'Cash margin',unit:'%'},{key:'discountPct',label:'Discount rate',unit:'%'},
  {key:'terminalGrowthPct',label:'Long-run growth',unit:'%'},{key:'years',label:'Forecast years',unit:'years'},{key:'uncertainty',label:'Uncertainty',unit:'times'}];
 const differs=(values:Array<number|string|null>)=>values.map((value,index)=>index>0&&value!==values[0]);
 const rows:ScenarioRow[]=settingRows.map(row=>{const values=columns.map(column=>finite(column.assumptions[row.key])?column.assumptions[row.key]:null);return {key:row.key,label:row.label,unit:row.unit,values,differs:differs(values)};});
 const per=columns.map(column=>finite(column.perShare)?round(column.perShare,2):null);
 rows.push({key:'perShare',label:'Value per share',unit:'money',values:per,differs:differs(per)});
 const range=columns.map(column=>column.range&&finite(column.range.p5)&&finite(column.range.p95)?`${column.range.p5.toFixed(2)} to ${column.range.p95.toFixed(2)}`:null);
 rows.push({key:'range',label:'Simulated range (5th to 95th)',unit:'text',values:range,differs:differs(range)});
 const price=columns.map(column=>finite(column.priceAtTime)?round(column.priceAtTime!,2):null);
 rows.push({key:'price',label:'Price at the time',unit:'money',values:price,differs:differs(price)});
 const inputKey=(column:ScenarioColumn)=>stableHash({statements:column.statements??null,price:column.priceAtTime??null,source:column.source??null});
 const inputs=columns.map(inputKey),sameInputs=inputs.map(key=>key===inputs[0]);
 const read=columns.map(column=>column.retrievedAt?new Date(column.retrievedAt).toISOString().slice(0,10):null);
 rows.push({key:'inputs',label:'Inputs read',unit:'text',values:read,differs:sameInputs.map(same=>!same)});
 const mixed=sameInputs.some(same=>!same);
 return {rows,sameInputs,note:mixed?'Some columns rest on different inputs (statements or price read at another time), so their difference in value is not only the settings’.':'All columns rest on the same inputs, so differences in value come from the settings alone.'};
}
