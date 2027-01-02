import {keepsDeskEvidence} from '../../../shared/deskWithdrawal';
import { create } from 'zustand';
import { z } from 'zod';
import { studioReportSchema, type StudioReport } from '../contracts/report';
import { isMapReport, markStudioDisplay, requireStudioDraft, isStudioDisplay, STUDIO_DISPLAY_LIMIT } from '../contracts/reportScope';
import { MAP_REPORT_DEVICE_SCOPE, MAP_REPORT_LOCAL_ONLY, confirmStudioReport, nextReportRevision, sameStudioReport, watchStudioReport, retainStudioReport, readStudioStatus, readStudioStatusBody, readStudioDeliveryBody, studioReportPin } from './reportMemory';

export const REPORT_LIBRARY_KEY = 'gods-eye:report-studio:v1';
const MAX_LIBRARY_BYTES = 4 * 1024 * 1024;
const basisSchema=z.object({pin:z.string().regex(/^[a-f0-9]{64}$/),updatedAt:z.number().finite()}).strict();
const librarySchema = z.object({ version: z.literal(0), state: z.object({ reports: z.array(studioReportSchema), selected: z.string().nullable(), bases:z.record(z.string().uuid(),basisSchema).optional() }).strict() }).strict();
export type ReportDeliveryOutcome={state:'committed'|'unconfirmed'|'superseded';message?:string};
type Library = z.infer<typeof librarySchema>['state'];
type ReportStorage = Pick<Storage, 'getItem' | 'setItem'>;
export class ReportStorageError extends Error {
  constructor(message: string) { super(message); this.name = 'ReportStorageError'; }
}
interface Reports extends Library {
  persistenceError: string | null;
  readWarning: string | null;
  memoryErrors: Record<string, string>;
  retryMemory(report: StudioReport): Promise<ReportDeliveryOutcome>;
  /** Exact read projections never enter the ordinary draft collection. */
  retainedReports:StudioReport[];
  retiredIds:string[];
  retireRetained(id:string):void;
  select(id: string | null): void;
  save(report: StudioReport, expectedUpdatedAt?: number | null): void;
  refresh(): StudioReport[];
  /** Opens an exact Memory copy without replacing a device draft. */
  mergeRetained(retained: StudioReport[]): number;
  releaseRetained(id:string):void;
}
function read(storage: ReportStorage): Library {
  const raw = storage.getItem(REPORT_LIBRARY_KEY);
  if (raw === null) return { reports: [], selected: null };
  if (new TextEncoder().encode(raw).byteLength > MAX_LIBRARY_BYTES) throw new ReportStorageError('The report library is too large to open safely. Existing data has not been changed.');
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new ReportStorageError('The report library could not be read. Existing data has not been changed.'); }
  const result = librarySchema.safeParse(parsed);
  if (!result.success || new Set(result.data.state.reports.map(report => report.id)).size !== result.data.state.reports.length) throw new ReportStorageError('The report library needs recovery. Existing data has not been changed.');
  const { reports, selected, bases } = result.data.state;
  return { reports, selected: reports.some(report => report.id === selected) ? selected : reports[0]?.id || null, ...(bases?{bases:Object.fromEntries(Object.entries(bases).filter(([id])=>reports.some(report=>report.id===id)))}:{}) };
}
function write(storage: ReportStorage, library: Library) {
  const serialized = JSON.stringify({ state: library, version: 0 });
  if (new TextEncoder().encode(serialized).byteLength > MAX_LIBRARY_BYTES) throw new ReportStorageError('The report library is full. Download the unsaved report; existing reports are preserved.');
  try {
    // Replace one key atomically. Never delete the previous snapshot to make
    // room, or announce success from a deferred/in-memory-only write.
    storage.setItem(REPORT_LIBRARY_KEY, serialized);
    if (storage.getItem(REPORT_LIBRARY_KEY) !== serialized) throw new Error('Unconfirmed write');
  } catch { throw new ReportStorageError('The report could not be saved on this device. Retry saving or download the unsaved report.'); }
}
const safeMessage = (error: unknown) => error instanceof ReportStorageError ? error.message : 'Report storage is unavailable. Existing reports have not been changed.';

/** Primary reports are never evictable cache. Preserve the v1 envelope and
 * publish a save only after its durable write confirms. */
export function createReportStudioStore(getStorage: () => ReportStorage = () => window.localStorage) {
  return create<Reports>((set, get) => {
    let initial: Library = { reports: [], selected: null }, persistenceError: string | null = null;
    try { initial = read(getStorage()); } catch (error) { persistenceError = safeMessage(error); }
    const current = (report: StudioReport) => get().reports.some(item => sameStudioReport(item,report));
    const attempts=new Map<string,{body:StudioReport;previous?:StudioReport;revision:number;basis?:string|null;abort:AbortController;task?:Promise<ReportDeliveryOutcome>}>();
    let overflow:StudioReport[]=[];
    const displayIds=new Set<string>();

    const failed = (report: StudioReport, reason?: unknown) => {
      if (!current(report)) return;
      const message = isMapReport(report)
        ? (reason instanceof Error && reason.message === MAP_REPORT_DEVICE_SCOPE ? MAP_REPORT_DEVICE_SCOPE : MAP_REPORT_LOCAL_ONLY)
        : 'Saved on this device. Unified Memory has not confirmed this edition. Check Report Studio access in Unified Files, then retry.';
      set({ memoryErrors: { ...get().memoryErrors, [report.id]: message } });
    };
    const release=new Map<string,()=>void>();
    const forget=(id:string)=>{
      release.get(id)?.();release.delete(id);
      overflow=overflow.filter(item=>item.id!==id);
    };
    const retire=(report:StudioReport)=>{
      if(!overflow.includes(report))return;
      forget(report.id);
      set({retainedReports:[...overflow],retiredIds:[...new Set([...get().retiredIds,report.id])].slice(-32),readWarning:'The saved edition or access changed. Review it in Unified Files, then reopen the report.'});
    };
    return {
      ...initial, retainedReports:[], retiredIds:[], persistenceError, readWarning:null, memoryErrors: {},
      async retryMemory(report) {
        requireStudioDraft(report);
        // An explicit retry after a restart is allowed, only from the exact
        // device draft. Never publish from a Memory reading projection.
        if(!current(report))return {state:'superseded'};
        let attempt=attempts.get(report.id);
        if(!attempt||!sameStudioReport(attempt.body,report)){
          if(attempt)return {state:'superseded'};
          attempt={body:report,revision:nextReportRevision(report),abort:new AbortController()};
          attempts.set(report.id,attempt);
        }
        const job=attempt;
        if(job.task)return job.task;
        const owns=()=>attempts.get(report.id)===job&&current(report);
        const remember=(pin:string)=>{
          const storage=getStorage(),latest=read(storage);
          if(!latest.reports.some(item=>sameStudioReport(item,report)))throw Error('The device draft changed.');
          const bases={...latest.bases,[report.id]:{pin,updatedAt:report.updatedAt}};
          write(storage,{...latest,bases});
          set({bases});
        };
        const send=async():Promise<ReportDeliveryOutcome>=>{
          try {
            const local=read(getStorage());
            if(!local.reports.some(item=>sameStudioReport(item,report)))throw Error('The device draft changed.');
            const signal=AbortSignal.any([job.abort.signal,AbortSignal.timeout(30_000)]);
            const status=await readStudioStatus(report.id,signal);
            if(!owns())return {state:'superseded'};
            if(status.state==='available'){
              // Reopening or retrying an already committed identical body
              // obtains its actual receipt without advancing a save number.
              if(job.basis!==status.pin){
                const found=await readStudioDeliveryBody(status,report,signal,
                  ()=>owns()&&read(getStorage()).reports.some(item=>sameStudioReport(item,report)));
                if(!owns())return {state:'superseded'};
                if(sameStudioReport(found,report)){
                  remember(status.pin);
                  attempts.delete(report.id);
                  const errors={...get().memoryErrors};delete errors[report.id];set({memoryErrors:errors});
                  return {state:'committed'};
                }
                // A legacy draft may establish its starting basis only by
                // equality with the previous durable body, never by age.
                if(local.bases?.[report.id]?.pin!==status.pin&&(!job.previous||!sameStudioReport(job.previous,found)))
                  throw Error('The canonical edition differs from this device draft.');
                job.basis=status.pin;
              }
            }else{
              if(local.bases?.[report.id]||job.basis&&job.basis!==null)throw Error('The previous saved edition is unavailable.');
              job.basis=null;
            }
            const staged=await retainStudioReport(report,undefined,signal,job.revision,job.basis);
            if(!owns())return {state:'superseded'};
            let pin:string|undefined;
            if(!await confirmStudioReport(report,staged,signal,undefined,async(id,abort)=>{const status=await readStudioStatus(id,abort);return status.state==='available'?readStudioStatusBody(status,abort):null;},found=>{pin=studioReportPin(found);})||!pin)throw Error('Unconfirmed save');
            if(!owns())return {state:'superseded'};
            remember(pin);
            attempts.delete(report.id);
            const errors={...get().memoryErrors};delete errors[report.id];set({memoryErrors:errors});
            return {state:'committed'};
          } catch(reason) {
            if(!owns())return {state:'superseded'};
            failed(report,reason);
            return {state:'unconfirmed',message:reason instanceof Error?reason.message:'The current edition was not confirmed.'};
          }
        };
        job.task=send().finally(()=>{job.task=undefined;});
        return job.task;
      },
      refresh() {
        try {
          const latest=read(getStorage());
          const localIds=new Set(latest.reports.map(item=>item.id));
          for(const item of overflow)if(localIds.has(item.id))forget(item.id);
          for(const [id,job] of attempts)if(!latest.reports.some(item=>sameStudioReport(item,job.body))){
            job.abort.abort();attempts.delete(id);
          }
          const reports=latest.reports;
          const selected=overflow.some(item=>item.id===get().selected)?get().selected:latest.selected;
          set({reports,retainedReports:[...overflow],bases:latest.bases,selected,persistenceError:null});
          return reports;
        }
        catch (error) { const message = safeMessage(error); set({ persistenceError: message }); throw new ReportStorageError(message); }
      },
      mergeRetained(retained) {
        // A canonical view is not an independent local draft. Keep only
        // requested bodies in RAM and never serialize them on preference writes.
        const known=new Set([...get().reports,...overflow].map(item=>item.id));
        const fresh=retained.filter(item=>{
          if(known.has(item.id))return false;
          known.add(item.id);return true;
        });
        if(!fresh.length)return 0;
        const held=[...overflow,...fresh];
        if(held.length>16||held.reduce((n,item)=>n+new TextEncoder().encode(JSON.stringify(item)).byteLength,0)>16*1024*1024)
          throw new ReportStorageError('Close a report opened from Memory and try again.');
        if(displayIds.size+fresh.filter(item=>!displayIds.has(item.id)).length>2000)throw new ReportStorageError('Too many distinct saved reports were opened in this session. Reopen Report Studio to continue.');
        for(const item of fresh){markStudioDisplay(item);displayIds.add(item.id);}
        overflow=held;
        for(const item of fresh)release.set(item.id,watchStudioReport(item,()=>retire(item)));
        set({retainedReports:[...overflow],retiredIds:get().retiredIds.filter(id=>!fresh.some(item=>item.id===id)),readWarning:null});
        return fresh.length;
      },
      retireRetained(id){const item=overflow.find(report=>report.id===id);if(item)retire(item);},
      releaseRetained(id){
        if(!overflow.some(item=>item.id===id))return;
        forget(id);
        set({retainedReports:[...overflow]});
      },
      select(id) {
        const selected = [...get().reports,...overflow].some(report => report.id === id) ? id : null;
        if(overflow.some(item=>item.id===selected)){set({selected});return;}
        // A failed preference write must not prevent reading an already-saved
        // document or replace another window's newer report collection.
        try { const storage = getStorage(), latest = read(storage); write(storage, { ...latest, selected }); set({ selected, persistenceError: null }); }
        catch (error) { set({ selected, persistenceError: safeMessage(error) }); }
      },
      save(value, expectedUpdatedAt) {
        if(isStudioDisplay(value))throw new ReportStorageError(STUDIO_DISPLAY_LIMIT);
        const report = studioReportSchema.parse(value);
        try {
          const storage = getStorage(), latest = read(storage);
          const previousReport=latest.reports.find(item=>item.id===report.id);
          if(!previousReport&&(displayIds.has(report.id)||overflow.some(item=>item.id===report.id)))throw new ReportStorageError(STUDIO_DISPLAY_LIMIT);
          // A stale tab can carry a graph after another user removed it. Require
          // a version on every graph transition, including a legacy re-save.
          if(!keepsDeskEvidence(previousReport?.graphReferences,report.graphReferences))
            throw new ReportStorageError('Revoke and remove the desk reference before replacing this version.');
          const graphTransition=!!(previousReport?.graphReferences?.length||report.graphReferences?.length);
          if(expectedUpdatedAt===undefined&&graphTransition)
            throw new ReportStorageError('This report uses protected graph references. Reopen the saved report before changing it.');
          if(expectedUpdatedAt!==undefined&&(previousReport?.updatedAt??null)!==expectedUpdatedAt)
            throw new ReportStorageError('The report changed while you were editing. Open it again.');
          const known=get().reports.find(item=>item.id===report.id);
          if(previousReport&&(!known||!sameStudioReport(known,previousReport)))
            throw new ReportStorageError('The report changed while you were editing. Open it again.');
          if(previousReport&&report.updatedAt<=previousReport.updatedAt)
            throw new ReportStorageError('This report revision is outdated. Open the saved report again.');
          const reports = [...latest.reports.filter(item => item.id !== report.id), report].sort((a, b) => b.updatedAt - a.updatedAt);
          write(storage, { reports, selected: report.id, bases:latest.bases });
          // Keep reports shown from Memory that this device could not cache.
          forget(report.id);
          set({ reports, retainedReports:[...overflow], bases:latest.bases, selected: report.id, persistenceError: null });
          // The confirmed local save also becomes a revision of the report's one
          // canonical Memory record (durable outbox; a delivery failure is retried).
          attempts.get(report.id)?.abort.abort();
          attempts.set(report.id,{body:report,previous:previousReport,revision:nextReportRevision(report),abort:new AbortController()});
          void get().retryMemory(report);
          // A report that shows (or showed) a live dataset records that use on the dataset; the module loads only then.
          const previous = latest.reports.find(item => item.id === report.id);
          if (/```godseye-dataset/.test(report.answer) || (previous && /```godseye-dataset/.test(previous.answer))) void import('./reportDatasets').then(module => module.syncReportDatasetUses(report)).catch(() => undefined);
        } catch (error) {
          const message = safeMessage(error); set({ persistenceError: message });
          throw new ReportStorageError(message);
        }
      },
    };
  });
}
export const useReportStudioStore = createReportStudioStore();
