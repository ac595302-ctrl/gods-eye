import {profileSourceFields} from '../contracts/sourceProfile';
import {parentPort} from 'node:worker_threads';
import {extractIntake} from './intakeExtraction';
import {extractIntakePdf} from './intakePdf';
import {extractIntakeBinary,renderIntakeImageCover} from './intakeBinary';
import {renderIntakePdfPage} from './intakePdf';
parentPort!.once('message',async input=>{try{parentPort!.postMessage({result:input?.operation==='office-preview'?await (await import('./intakeOfficePreview')).renderOfficePreview(input.original):input?.operation==='source-profile'?{profile:profileSourceFields(input.headers,input.units,input.totalRows)}:input?.operation==='image-cover'?await renderIntakeImageCover(input.original):input?.operation==='pdf-page-image'?await renderIntakePdfPage(input.original,input.page):input&&'dataBase64' in input?input.mime==='application/pdf'?await extractIntakePdf(input):await extractIntakeBinary(input):extractIntake(input)});}catch(error){parentPort!.postMessage({error:error instanceof Error?error.message:'Local extraction failed.'});}});
