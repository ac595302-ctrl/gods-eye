import {createRoot} from 'react-dom/client';
import Analytics from '../../../src/features/analytics/ui';
import {useAppStore} from '../../../src/store/useAppStore';
import './appStyles';
(window as any).intakeFixtureStore=useAppStore;
const root=createRoot(document.getElementById('root')!);
(window as any).intakeFixtureUnmount=()=>root.unmount();
const render=(data:any={})=>root.render(<div style={{height:'100dvh',display:'flex',flexDirection:'column'}}><div style={{padding:'4px 16px',background:'#07121e',color:'#7daabc',fontSize:10}}>Actual Analytics components · synthetic files · native protocol fixture · no real account or model request</div><div style={{flex:1,minHeight:0}}><Analytics {...data}/></div></div>);
(window as any).intakeFixtureOpenSource=render;
render();

(window as any).intakeFixtureCaptureBrief=async(id:string)=>{const [{conversationClient},{captureReportWithOutputs},{useReportStudioStore}]=await Promise.all([import('../../../src/features/ask-ai/ui/research/conversationClient'),import('../../../src/features/investigations/ui/captureReport'),import('../../../src/features/report-studio/runtime/reportStore')]);const snapshot=await captureReportWithOutputs(await conversationClient.read(id));const report={version:1 as const,id:crypto.randomUUID(),title:'Regional evidence brief',question:'How do regional totals compare?',answer:'Captured total 13; retained input context describes its basis.',citations:[],createdAt:Date.now(),updatedAt:Date.now(),investigationSnapshot:snapshot};useReportStudioStore.getState().save(report);return report;};

(window as any).intakeFixtureOpenHost=async(data:any)=>{const [{default:WindowRenderer},{MemoryRouter}]=await Promise.all([import('../../../src/components/windows/WindowRenderer'),import('react-router-dom')]);root.render(<MemoryRouter><div style={{height:'100dvh',display:'flex',flexDirection:'column'}}><div style={{fontSize:10,color:'#7daabc',background:'#07121e',padding:'4px 16px'}}>Actual floating feature host · synthetic retained outputs · no live account or model request</div><div style={{flex:1,minHeight:0}}><WindowRenderer windowId="fixture-output-host" type="analytics" data={data}/></div></div></MemoryRouter>);};
