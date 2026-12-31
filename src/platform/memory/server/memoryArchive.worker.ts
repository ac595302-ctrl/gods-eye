import {parentPort,workerData} from 'node:worker_threads';
import {databaseLoaded} from '../../process/server/databaseWorker';
import {exportMemoryArchive,restoreMemoryArchive} from './memoryArchive';
import {uploadMemoryArchiveToDrive} from '../../../features/external-apps/server/drive/driveArchiveUpload';
import {checkSnapshotInDrive,uploadSnapshotToDrive} from '../../../features/external-apps/server/drive/driveSnapshots';
import {checkpointDatabase} from './walCheckpoint';
databaseLoaded();
const progress=(value:unknown)=>parentPort!.postMessage({progress:value});
void(async()=>{try{const result=workerData.operation==='export'?await exportMemoryArchive(workerData.input):workerData.operation==='restore'?await restoreMemoryArchive(workerData.input):workerData.operation==='drive-upload'?await uploadMemoryArchiveToDrive(workerData.input,progress):workerData.operation==='drive-snapshot'?await uploadSnapshotToDrive(workerData.input,progress):workerData.operation==='drive-snapshot-check'?await checkSnapshotInDrive(workerData.input,progress):workerData.operation==='checkpoint'?await checkpointDatabase(workerData.input):(()=>{throw Error('Unsupported archive operation.');})();parentPort!.postMessage({result});}
catch(error){parentPort!.postMessage({error:error instanceof Error?error.message:'Memory recovery failed.'});}
})();
