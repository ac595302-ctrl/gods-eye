import { CodexResearchError } from './codexEngine';

/** Only code-owned failure text; never relay a native error/prompt/path. */
export function nativeResearchFailure(error: unknown): string | undefined {
  if (!(error instanceof CodexResearchError)) return undefined;
  const messages: Record<string, string> = {
    native_context: 'This chat is now too long for the model. The sources found so far are kept. Compact the chat or start a new one.',
    native_session_budget: 'This chat reached its usage budget. The sources found so far are kept. Check the budget before you continue.',
    native_usage_limit: 'Your account reached its usage limit. The sources found so far are kept. The search was not tried again and no other model was used.',
    native_rate_limit: 'Too many requests were sent in a short time. The sources found so far are kept. Wait a moment, then try again.',
    native_unavailable: 'The model you chose is not available now. The sources found so far are kept. No other model was used. Try again later or choose another model.',
    native_overloaded: 'The model service is busy. The sources found so far are kept. Try again in a few minutes.',
    native_service: 'The model service had a fault. The sources found so far are kept. Try again.',
    native_unauthorized: 'Your account was refused. The sources found so far are kept. Check that you are signed in and can use this model.',
    native_bad_request: 'The model service did not accept the request. The sources found so far are kept. An app update may be necessary.',
    native_policy: 'The model service blocked this request under its own rules. The sources found so far are kept. Change the question, then try again.',
    native_connection: 'The connection to the model service failed. The sources found so far are kept. Check your internet connection, then try again.',
    native_stream: 'The connection closed before the answer was complete. The sources found so far are kept. Try again.',
    native_interrupted: 'The search was stopped before it finished. The sources found so far are kept.',
    native_incomplete: 'The search stopped before it finished, and the model service gave no reason. The sources found so far are kept. Try again.',
    host_callback: 'The app could not handle part of the answer, so the search stopped safely. The sources found so far are kept.',
    protocol_output_budget: 'The search returned more data than the app accepts. The sources found so far are kept. Ask a narrower question.',
    protocol_message_budget: 'The model wrote without end and was stopped. The text and the sources so far are kept. Ask again, or choose another model.',
    protocol_compaction: 'The chat was compacted during the search and the app could not confirm it. The sources found so far are kept. Try again.',
    protocol_item: 'The model sent a type of content that this app does not support. The sources found so far are kept.',
    protocol_notification: 'The model sent an event that this app does not support. The sources found so far are kept. Try again.',
    protocol_tool_scope: 'The model asked for something this search does not allow, and the app refused it. The sources found so far are kept.',
    protocol_frame: 'The app could not read part of the answer (NR-01). The sources found so far are kept. Try again.',
    protocol_binding: 'Part of the answer did not belong to this chat (NR-02), so the app refused it. The sources found so far are kept.',
    protocol_web_shape: 'The app could not read a web result (NR-03). The sources found so far are kept. Try again.',
    protocol: 'The app could not read the answer. Try again.',
    sandbox_setup: 'Codex could not start its restricted mode. Check that Codex is installed, then refresh the model list.',
    thread_start: 'Codex could not start a chat. Refresh the model list, then try again.',
    turn_start: 'Codex could not start the search. Refresh the model list, then try again.',
    permissions: 'Codex could not confirm its restricted access, so the search did not run.',
    auth: 'Sign in to Codex first. Open the model picker to connect it.',
    timeout: 'Codex reached its response time limit. Try again, or ask a narrower question.',
    empty_final: 'Codex returned no answer. Try again.',
    tools: 'This version of Codex does not support the tools this search needs. Update the app, then start a new chat.',
    model: 'This model or reasoning level is no longer available. Refresh the model list and choose another.',
    account_binding: 'This saved chat belongs to a different account. Start a new chat.',
  };
  return Object.hasOwn(messages, error.code) ? messages[error.code] : undefined;
}
