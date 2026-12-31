/** The panel reads a typed /goal without the validation library; the server and answers use researchGoalSchema.ts. */
export type ResearchGoal=import('./researchGoalSchema').ResearchGoal;
export type ResearchGoalCommand=import('./researchGoalSchema').ResearchGoalCommand;
export function parseGoalCommand(text:string):ResearchGoalCommand|null{
 const match=/^\/goal(?:\s+(.*))?$/is.exec(text.trim());if(!match)return null;const argument=match[1]?.trim()||'';
 const action=argument.toLowerCase();if(!argument)return{action:'get'};
 if(action==='pause'||action==='resume'||action==='clear')return{action};
 if(argument.length>4000)throw Error('A goal can have at most 4,000 characters.');
 return{action:'set',objective:argument};
}
