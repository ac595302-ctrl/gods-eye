import type {DateOptions} from '../contracts/statedDate';
import {Suspense} from 'react';
import { lazy } from '../../../platform/lazyView';
import SourceProfile from './SourceProfile';
import {ArrowRight} from 'lucide-react';
import type {IntakeSource} from '../contracts/intake';
const SourceCalculation=lazy(()=>import('./SourceCalculation'));
type Props = {
  dateOptions:DateOptions;setDateOptions(value:DateOptions):void;
  source: IntakeSource; selectedUnits:string[]; column: number; entityType: string; descriptionColumn: string; identifierKind:string;identifierColumn:number;setIdentifierKind(value:string):void;setIdentifierColumn(value:number):void;
  setColumn(value:number):void; setEntityType(value:string):void; setDescriptionColumn(value:string):void;
  visualPage:number;readAllowed:boolean;readVisual():void;
  map():void; busy:boolean; modelError:string; retryModels():void;
};
export default function SourcePreparation(props:Props) {
  return <aside className="analytics-preparation" aria-label="Prepare source records">
    <header><h2>Choose what to extract</h2></header>
    <div className="analytics-preparation-scroll">
      {props.source.headers.length>0&&<section>
        <h3>Map an identity field</h3>
        <p>One record for each different name. The numbers stay in the source.</p>
        <label>Identity field<select aria-label="Identity field" value={props.column} onChange={event=>props.setColumn(Number(event.target.value))}>{props.source.headers.map((header,index)=><option key={index} value={index}>{header||`Field ${index+1}`}</option>)}</select></label>
        <label>Record type<select aria-label="Mapped record type" value={props.entityType} onChange={event=>props.setEntityType(event.target.value)}>{['organization','person','location','concept'].map(value=><option key={value}>{value}</option>)}</select></label>
        <label>Description field <small>Optional</small><select aria-label="Description field" value={props.descriptionColumn} onChange={event=>props.setDescriptionColumn(event.target.value)}><option value="none">No description</option>{props.source.headers.map((header,index)=><option key={index} value={index}>{header||`Field ${index+1}`}</option>)}</select></label>
        <label>Exact identifier <small>Optional</small><select aria-label="Identifier namespace" value={props.identifierKind} onChange={event=>props.setIdentifierKind(event.target.value)}><option value="none">No identifier</option>{props.entityType==='organization'?<><option value="domain">Domain</option><option value="ticker">Exchange:ticker</option></>:props.entityType==='person'?<option value="email">Email address</option>:null}</select></label>
        {props.identifierKind!=='none'&&<><label>Identifier field<select aria-label="Identifier field" value={props.identifierColumn} onChange={event=>props.setIdentifierColumn(Number(event.target.value))}>{props.source.headers.map((header,index)=><option key={index} value={index}>{header||`Field ${index+1}`}</option>)}</select></label><p>{props.identifierKind==='ticker'?'Use an exchange-qualified value, such as NASDAQ:MSFT.':props.identifierKind==='domain'?'Use the exact domain, without a URL or path. Subdomains remain distinct.':'An address can suggest an existing person record. It is not proof of who controls it.'} Choose an existing target during review.</p></>}
        <SourceProfile source={props.source}/><Suspense fallback={null}><SourceCalculation key={props.source.id} source={props.source} selected={props.selectedUnits}/></Suspense>
        <button className="analytics-primary" disabled={props.busy} onClick={props.map}>Preview proposed identities <ArrowRight size={15}/></button>
      </section>}
      {props.source.format==='office'&&/\.xlsx$/i.test(props.source.name)&&props.source.unitCount>0&&!['extracting','mapping','structuring'].includes(props.source.status)&&<section>
        <h3>Calculate from a sheet</h3>
        <p>Totals, averages and grouped results from one sheet table, with units taken from the workbook's declared cell formats.</p>
        <Suspense fallback={null}><SourceCalculation key={props.source.id} source={props.source} selected={props.selectedUnits}/></Suspense>
      </section>}
      {['image','pdf'].includes(props.source.format)&&<section><h3>Read visible text</h3><p>{props.source.format==='pdf'?`Only page ${props.visualPage}, currently shown in the original preview, is sent.`:'The original image is sent to Codex.'} Compare recognized wording with the original before preparing records.</p><button className="analytics-primary" disabled={!props.readAllowed} onClick={props.readVisual}>{props.source.visualPages?.includes(props.visualPage)?'Text is read':props.source.format==='pdf'?`Read page ${props.visualPage} with Codex`:'Read image with Codex'}<ArrowRight size={15}/></button></section>}
      <section><h3>Structure with Codex</h3><p>Check rows or passages, then press <strong>Propose records from selection</strong>. Only those are sent. Each proposal quotes the source word for word, and an event needs a full date in the quote, such as 4 March 2026.</p><details className="analytics-date-convention"><summary>Date interpretation</summary><label>Source language<select aria-label="Source date language" disabled={props.busy} value={props.dateOptions.language||'en'} onChange={e=>props.setDateOptions({...props.dateOptions,language:e.target.value as DateOptions['language']})}>{[['en','English'],['es','Spanish'],['fr','French'],['de','German'],['it','Italian'],['pt','Portuguese']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><label>Numeric date order<select aria-label="Source numeric date order" disabled={props.busy} value={props.dateOptions.numericOrder||'reject'} onChange={e=>props.setDateOptions({...props.dateOptions,numericOrder:e.target.value as DateOptions['numericOrder']})}><option value="reject">ISO / month names; refuse ambiguous numbers</option><option value="day-first">Day / month / year</option><option value="month-first">Month / day / year</option></select></label><p>The order you choose is kept with each event. For workbooks, select the quoted event cell and its typed date cell in the same row. Stored date values are checked locally; Excel's fictitious leap day is refused.</p></details>{props.modelError&&<div className="analytics-model-unavailable"><p>{props.modelError}</p><button className="analytics-text-button" onClick={props.retryModels}>Connect again</button></div>}</section>
    </div>
  </aside>;
}
