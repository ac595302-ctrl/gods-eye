import type {ToolResult} from './investigate';

/** The summary as the page's answer: the title above already names the subject, so the line does not begin with it. A
 * saved finding reads the same way, whatever its age. */
export function answerLine(result:ToolResult):string{
 let line=result.summary.trim();
 for(const start of [`Bitcoin address ${result.subject}: `,`Ethereum address ${result.subject}: `,`${result.title}: `,`${result.subject}: `])if(line.startsWith(start)){line=line.slice(start.length);break;}
 if(line===result.summary.trim()){
  // "Name (US): owned by …" and "8.8.8.8, held by …: 2 open services."
  const name=[result.title,result.subject,(result.extra as {ip?:string}|null)?.ip].find(value=>value&&line.startsWith(value))||'';
  const rest=name?line.slice(name.length).match(/^(?: \([A-Z]{2}\): |, |: )(.+)$/s)?.[1]:'';
  if(rest)line=rest;
 }
 // Said by the parts below, each in its own place.
 if(result.tool==='mail')line=line.replace(/ Sender checks: .*$/s,'');
 if(result.tool==='username')line=line.replace(' The same name can belong to different people.','');
 return line.charAt(0).toUpperCase()+line.slice(1);
}
