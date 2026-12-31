import {existsSync} from 'node:fs';
import path from 'node:path';

const CHROME_APP='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const WRAPPER=path.resolve(import.meta.dirname,'../../../scripts/e2eChrome.sh');

/**
 * Launch options for the tests' branded Chrome (F-365, 7 Dec 2026). On macOS, Chrome starts through scripts/e2eChrome.sh,
 * which writes Chrome's output to GE_CHROME_STDERR (or discards it): a crash handler that outlived Chrome held Playwright's
 * output pipes open, and browser.close() then waited without end. Elsewhere, and when Chrome is not at its usual place,
 * the options are unchanged. `args` are a configuration's own Chrome switches.
 */
export function e2eChromeLaunch(args?:string[]){
 return {...(process.platform==='darwin'&&existsSync(CHROME_APP)?{executablePath:WRAPPER}:{}),...(args?{args}:{})};
}
