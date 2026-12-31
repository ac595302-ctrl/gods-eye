import { notify } from '../../notifications/notify';

/** A file that opens in a studio is also kept as it was in Unified Memory. When that fails, the file still opens; the
 * person is told, because the file on their own disk is then the only original. */
export const originalNotKept = (name: string) => notify({ featureId: 'dossier', level: 'warning', title: 'The original file is not kept in Unified Memory', message: `“${name}” is open and you can work on it. Keep your own copy of the file.` });
