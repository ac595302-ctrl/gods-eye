import type {DeskView} from '../../../../shared/deskDocument';
import SportsReviewSection,{sportsReviewTime} from '../../../global-feed/ui/sports/SportsReviewSection';
import './deskDocument.css';

const statementNames={income:'Income statement',balance:'Balance sheet',cash:'Cash flow'} as const;
// Add grouping for large figures without rounding fractional filings to the locale's default precision.
function filedNumber(value:number){
  return Number.isSafeInteger(value)?value.toLocaleString():String(value);
}

export default function DeskDocumentView({view}:{view:DeskView}){
  const state=view.review==='verified'?'Verified':'Unreviewed';
  if(view.profile==='sports-panels-v1')return <div className="desk-document-reading">
    <div className="desk-document-heading">
      <strong>{view.title}</strong>
      <span>ESPN · {state} · Listing checked <time dateTime={view.checkedAt}>{sportsReviewTime(view.checkedAt)}</time></span>
    </div>
    {view.panels.map(panel=><SportsReviewSection key={panel.sourceId} panel={panel} compact showSource={false}/>)}
    <details className="desk-document-receipts"><summary>Sources and check times</summary>
      <dl>
        <dt>Listing · {sportsReviewTime(view.checkedAt)}</dt><dd>{view.rootSource}</dd>
        {view.panels.map((panel,i)=><div key={panel.sourceId}>
          <dt>Section {i+1} · {sportsReviewTime(panel.checkedAt)}</dt><dd>{panel.sourceId}</dd>
        </div>)}
      </dl>
      <p>ESPN · Provider terms</p>
    </details>
  </div>;
  const f=view.fact;
  return <div className="desk-document-reading">
    <div className="desk-document-heading">
      <strong>{f.label}</strong>
      <span>{statementNames[f.statement]} · {f.view==='annual'?'Annual':'Quarterly'} · CIK {view.cik}</span>
    </div>
    <div className="desk-document-amount">
      <b>{filedNumber(f.value)} <small>{f.unit}</small></b>
      <span>{f.start?f.start+' to '+f.end:'As of '+f.end}</span>
    </div>
    {f.revised&&<p>Revised from {filedNumber(f.revised.first)} {f.unit}, filed {f.revised.firstFiled}.</p>}
    {f.beforeSplit&&<p>Reported before a split with factor {f.beforeSplit}. This is the original unadjusted figure.</p>}
    <p>{f.form} · Filed {f.filed} · Accession {f.accession}</p>
    <p>SEC EDGAR XBRL company facts · Public domain · {state}</p>
    <details className="desk-document-receipts"><summary>Source record</summary><p>{view.sourceId}</p></details>
  </div>;
}
