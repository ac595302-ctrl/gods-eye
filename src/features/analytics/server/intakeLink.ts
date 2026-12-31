import {z} from 'zod';
import {safeExternalFetch} from '../../../platform/network/server/safeExternalFetch';
import {INTAKE_FORMATS,INTAKE_BINARY_EXTENSIONS} from '../contracts/intake';
const schema=z.object({url:z.string().url().max(4096),name:z.string().trim().max(180).optional()}).strict();
const types:Record<string,string>={'application/pdf':'pdf','image/png':'png','image/jpeg':'jpg','image/webp':'webp','text/csv':'csv','text/tab-separated-values':'tsv','application/json':'json','text/plain':'txt','application/zip':'zip','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'xlsx','application/vnd.openxmlformats-officedocument.presentationml.presentation':'pptx','application/vnd.oasis.opendocument.text':'odt','application/vnd.oasis.opendocument.spreadsheet':'ods','application/vnd.oasis.opendocument.presentation':'odp'};
/** Direct public downloads only. Never attach app cookies or connector credentials. */
export async function readIntakeLink(raw:unknown,signal:AbortSignal,fetchFile:typeof safeExternalFetch=safeExternalFetch){
 const input=schema.parse(raw),url=new URL(input.url);
 if(url.protocol!=='https:'||url.username||url.password)throw Error('Use an HTTPS file download link without embedded credentials.');
 signal=AbortSignal.any([signal,AbortSignal.timeout(20000)]);
 signal.throwIfAborted();
 const {response}=await fetchFile(url.toString(),{method:'GET',headers:{Accept:'application/pdf,image/png,image/jpeg,image/webp,text/plain,text/csv,application/octet-stream'}},{signal,timeoutMs:20000,retries:0,maxRedirects:3});
 if(!response.ok){await response.body?.cancel();throw Error('The download link was unavailable. Private account files require a local/synced copy.');}
 const mime=(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
 if(['text/html','application/xhtml+xml'].includes(mime)){await response.body?.cancel();throw Error('This is a share/sign-in webpage. Use its direct download link, or choose a local/synced file.');}
 if(Number(response.headers.get('content-length')||0)>6*1024*1024){await response.body?.cancel();throw Error('The linked file exceeds 6 MiB.');}
 const reader=response.body?.getReader();if(!reader)throw Error('The link returned no file.');const chunks:Uint8Array[]=[];let bytes=0;
 try{while(true){signal.throwIfAborted();const value=await reader.read();if(value.done)break;bytes+=value.value.length;if(bytes>6*1024*1024)throw Error('The linked file exceeds 6 MiB.');chunks.push(value.value);}}finally{await reader.cancel();}
 signal.throwIfAborted();if(!bytes)throw Error('The linked file is empty.');
 let name=(input.name||decodeURIComponent(url.pathname.split('/').at(-1)||'')).replace(/[\u0000-\u001f/\\]/g,'_').slice(0,180);
 let extension=name.split('.').at(-1)?.toLowerCase()||'';
 if(![...INTAKE_BINARY_EXTENSIONS,...INTAKE_FORMATS.flatMap(item=>item.extensions)] .includes(extension as never)){
  if(!types[mime])throw Error('Choose a file name with a supported extension.');extension=types[mime];name=(name||'Imported source').slice(0,165)+'.'+extension;
 }
 const data=Buffer.concat(chunks);const originUrl=url.toString();
 return{originHost:url.hostname,input:(INTAKE_BINARY_EXTENSIONS as readonly string[]).includes(extension)?{name,originUrl,mime:extension==='pdf'?'application/pdf':['png','jpg','jpeg','webp'].includes(extension)?extension==='png'?'image/png':extension==='webp'?'image/webp':'image/jpeg':'application/octet-stream',dataBase64:data.toString('base64')}:{name,originUrl,mime:'text/plain',text:new TextDecoder('utf-8',{fatal:true}).decode(data)}};
}
