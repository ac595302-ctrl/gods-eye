/** OpenCode lifetime and advisory milestones for Codex synthesis. */
export const ORDINARY_RESEARCH_POLICY={planDurationMs:180_000,durationMs:600_000,highEffortDurationMs:900_000,visualDurationMs:600_000,highEffortVisualDurationMs:900_000,synthesisReserveMs:90_000,visualSynthesisReserveMs:120_000} as const;
export function ordinaryResearchDelivery(engine:string,effort:string|undefined,mode:string|undefined,context?:{feed?:boolean;scene?:boolean}){
 const high=engine==='codex'&&mode!=='plan'&&['xhigh','max','ultra'].includes(effort||'');
 const visual=engine==='codex'&&mode!=='plan'&&context?.feed===true&&context.scene===true;
 return {durationMs:mode==='plan'?ORDINARY_RESEARCH_POLICY.planDurationMs:visual?(high?ORDINARY_RESEARCH_POLICY.highEffortVisualDurationMs:ORDINARY_RESEARCH_POLICY.visualDurationMs):high?ORDINARY_RESEARCH_POLICY.highEffortDurationMs:ORDINARY_RESEARCH_POLICY.durationMs,
  synthesisReserveMs:engine==='codex'&&mode!=='plan'?(visual?ORDINARY_RESEARCH_POLICY.visualSynthesisReserveMs:ORDINARY_RESEARCH_POLICY.synthesisReserveMs):undefined};
}
export const researchSynthesisInstructions =
 `RESEARCH DELIVERY LIFECYCLE: plan time for a useful answer with supported citations and a complete relevant visual when helpful. Establish the core findings before widening optional coverage. Retrieved candidates are not verified facts. End repetitive searches and optional media work once you can synthesize inspected evidence and precise gaps. Do not invent missing observations or imply exhaustive coverage. A same-turn reminder is a synthesis checkpoint and grants no additional tools or permissions.`;
