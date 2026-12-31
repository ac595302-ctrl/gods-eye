export interface ResearchRunReadiness {
 active:boolean;restoringChat:boolean;chatRestoreFailed:boolean;running:boolean;goalBusy:boolean;uploading:boolean;
 enginesLoaded:boolean;scopeFresh:boolean;
 /** The last permission check could not reach a busy or starting server, and an automatic retry is scheduled. */
 scopeRechecking?:boolean;engineReady:boolean;hasModel:boolean;
 hasSelectedSources:boolean;hasValidDateRange:boolean;processingAllowed:boolean;hasQuestion:boolean;
}

export const EMPTY_QUESTION_BLOCKER='Write a question to continue.';
/** One cause for every submit guard. A disabled arrow is never the only explanation, except for an empty composer,
 * whose reason is plain (the panel does not print that one). */
export function researchRunBlocker(state:ResearchRunReadiness):string|null{
 if(!state.active)return 'Open this research view to send your question.';
 if(state.restoringChat)return 'Opening the saved conversation. Your draft is kept.';
 if(state.chatRestoreFailed)return 'The saved conversation could not be opened. Retry it or start a new chat.';
 if(state.running)return 'A research run is active. Wait for it or use Stop.';
 if(state.goalBusy)return 'Checking the current goal. Your draft is kept.';
 if(state.uploading)return 'Wait for the attached files to finish uploading.';
 if(!state.enginesLoaded)return 'Checking available models. Retry model discovery if it does not finish.';
 if(!state.scopeFresh)return state.scopeRechecking
  ? 'God\'s Eye is still starting. Source permissions will be checked again automatically. Your draft is kept.'
  : 'Source permissions could not be checked. Refresh source access before sending.';
 if(!state.engineReady)return 'Connect and sign in to a research engine in the model picker.';
 if(!state.hasModel)return 'Choose an available model and reasoning level in the model picker.';
 if(!state.hasSelectedSources)return 'Review the selected sources and their permissions.';
 if(!state.hasValidDateRange)return 'Choose a valid source date range in Sources.';
 if(!state.processingAllowed)return 'Prompt processing is off. Review Sources before sending.';
 if(!state.hasQuestion)return EMPTY_QUESTION_BLOCKER;
 return null;
}
