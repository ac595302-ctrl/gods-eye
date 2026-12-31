import {useState} from 'react';
import {FileText,Printer} from 'lucide-react';
import {useFileSystem} from '../../../hooks/useFileSystem';
import {useAppSession} from '../../../hooks/useAppSession';
import {analyticsReportSchema,analyticsConfigSchema,readSavedAnalyticsReport} from '../../../shared/analyticsReport';
import {ReportViewer} from './components/ReportViewer';
import {savedReportFiles} from './sourcePresentation';
const fallback={template:'document',style:'detailed',visualPreference:'balanced',textFormat:'paragraphs',tone:'professional',customInstructions:''} as const;
/** Existing authored reports remain readable; file intake never silently runs the old API agent. */
export default function SavedAnalyticsReports(){
 const {files:systemFiles}=useFileSystem();const [session]=useAppSession('analytics',{config:fallback,report:null});
 const initial=analyticsReportSchema.safeParse(session.report),config=analyticsConfigSchema.safeParse(session.config);
 const [selected,setSelected]=useState<{report:any;config:any}|null>(initial.success?{report:initial.data,config:config.success?config.data:fallback}:null),[error,setError]=useState('');
 const [pdf,setPdf]=useState<''|'busy'|'done'|'failed'>('');
 const exportPdf=async()=>{setPdf('busy');try{const {exportToPDF}=await import('../../../utils/pdfExport');await exportToPDF('analytics-report-content','analytics_report.pdf');setPdf('done');window.setTimeout(()=>setPdf(state=>state==='done'?'':state),3000);}catch{setPdf('failed');}};
 const files=savedReportFiles(systemFiles);
 return <div className="analytics-saved-reports"><aside><h3>Saved reports</h3>{files.map(file=><button key={file.id} onClick={()=>{try{setSelected(readSavedAnalyticsReport(typeof file.data==='string'?JSON.parse(file.data):file.data,fallback));setError('');}catch{setError('This saved report is incomplete. Its original file remains unchanged.');}}}><FileText size={15}/>{file.name}</button>)}</aside><main>{error&&<p role="alert">{error}</p>}{selected?<><div className="analytics-report-tools">{pdf&&<span role="status">{pdf==='busy'?'Exporting':pdf==='done'?'PDF saved':'PDF not saved'}</span>}<button onClick={()=>void exportPdf()} disabled={pdf==='busy'}><Printer size={15}/>Export PDF</button></div><ReportViewer report={selected.report} config={selected.config}/></>:<div className="analytics-empty"><FileText size={30}/><p>Open a saved report to read its narrative, tables and visuals.</p></div>}</main></div>;
}
