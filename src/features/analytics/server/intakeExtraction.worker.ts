import {parentPort} from 'node:worker_threads';

// The parent sends one input at a time. Keep Office, image and PDF readers
// out of the startup path for batches of text and CSV files.
parentPort!.on('message', async input => {
  try {
    let result;
    switch (input?.operation) {
      case 'office-preview':
        result = await (await import('./intakeOfficePreview')).renderOfficePreview(input.original);
        break;
      case 'source-profile': {
        const {profileSourceFields} = await import('../contracts/sourceProfile');
        result = {profile: profileSourceFields(input.headers, input.units, input.totalRows)};
        break;
      }
      case 'image-cover':
        result = await (await import('./intakeBinary')).renderIntakeImageCover(input.original);
        break;
      case 'pdf-page-image':
        result = await (await import('./intakePdf')).renderIntakePdfPage(input.original, input.page);
        break;
      default:
        if (input && 'dataBase64' in input) {
          result = input.mime === 'application/pdf'
            ? await (await import('./intakePdf')).extractIntakePdf(input)
            : await (await import('./intakeBinary')).extractIntakeBinary(input);
        } else {
          result = (await import('./intakeExtraction')).extractIntake(input);
        }
    }
    parentPort!.postMessage({result});
  } catch (error) {
    parentPort!.postMessage({error: error instanceof Error ? error.message : 'Local extraction failed.'});
  }
});
