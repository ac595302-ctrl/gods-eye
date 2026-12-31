import { useSyncExternalStore } from 'react';
import type { Flow } from './flowModel';

/**
 * The workflow that another feature, or a message, hands to the screen. It is a file of its own because the first view of
 * Tactical Tools asks for it: with the whole client, that view loaded 37 KB of steps that it does not show (22 Dec 2026).
 */
export type FlowRequest = { flow: Flow; /** The run to show. */ runId?: string; view: 'workflow' | 'automation'; sequence: number };
let request: FlowRequest | null = null;
const listeners = new Set<() => void>(), say = () => { for (const listener of listeners) listener(); };
export function askForFlow(next: FlowRequest) { request = next; say(); }
export const useFlowRequest = () => useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => request, () => null);
/** The screen has shown it. */
export function takeFlowRequest(sequence: number) { if (request?.sequence === sequence) { request = null; say(); } }
