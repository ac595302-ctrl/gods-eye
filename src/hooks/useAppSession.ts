import { useCallback, useRef } from 'react';
import { useAppStore } from '../store/useAppStore';

export function useAppSession<T>(appId: string, initialState: T): [T, (newState: T | ((prevState: T) => T)) => ReturnType<ReturnType<typeof useAppStore.getState>['addAppData']>] {
  const appData = useAppStore(state => state.storage[appId]);
  const sessionData = appData?.find(item => item.type === 'session');
  const initialStateRef = useRef(initialState);
  
  const state = (sessionData ? sessionData.content : initialStateRef.current) as T;

  const setState = useCallback((newState: T | ((prevState: T) => T)) => {
    const store = useAppStore.getState();
    const currentSessionData = (store.storage[appId] || []).find(item => item.type === 'session');
    const nextState = typeof newState === 'function'
      ? (newState as (prevState: T) => T)(currentSessionData ? currentSessionData.content : initialStateRef.current)
      : newState;
    return store.addAppData(appId, {
      ...(currentSessionData ? { id: currentSessionData.id } : {}),
      type: 'session',
      content: nextState,
    }, {memory:{intent:'working-state'}});
  }, [appId]);

  return [state, setState];
}
