import type { CanonicalParentPin } from '../../../shared/canonicalParentPins';
import {ORIGINAL_MAX_BYTES,type OriginalRole,type RetainedOriginal} from '../shared/originals';
export const originalContentUrl=(id:string,download=false)=>'/api/workspace/originals/'+encodeURIComponent(id)+'/content'+(download?'?download=1':'');
async function checked(response:Response){const value=await response.json();if(!response.ok)throw Error(value.error||'Original could not be retained.');return value;}
/** Files over 32 MiB go to the large-original tier: streamed from disk, compressed losslessly and encrypted in chunk
 * files (up to 2 GiB each). Smaller files keep the single-blob path. Either way the result is one ordinary original. */
export async function retainOriginal(file: File, signal: AbortSignal,
  options: { role?: OriginalRole; mapParent?: CanonicalParentPin } = {}): Promise<RetainedOriginal> {
  const query = new URLSearchParams({ name: file.name, mimeType: file.type, ...(options.role ? { role: options.role } : {}) });
  const route = file.size > ORIGINAL_MAX_BYTES ? '/api/workspace/originals/large?' : '/api/workspace/originals?';
  const headers = new Headers({ 'Content-Type': 'application/octet-stream' });
  // Keep the source version out of URLs and request logs. The host reads
  // the authoritative grant on admission and on each subsequent byte read.
  if (options.mapParent) headers.set('X-GodsEye-Map-Parent', JSON.stringify({ version: 1, pin: options.mapParent }));
  return (await checked(await fetch(route + query, { method: 'POST', headers, body: file, signal }))).original;
}
