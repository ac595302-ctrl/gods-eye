import assert from 'node:assert/strict';
import { DEFAULT_NOTIFICATION_FEATURES, useNotificationStore } from '../src/store/useNotificationStore';

const initial = useNotificationStore.getState();

try {
  useNotificationStore.setState({
    notifications: [],
    history: [],
    lastReadAllAt: undefined,
    preferences: {
      enabled: false,
      soundEnabled: false,
      visualIntensity: 'quiet',
      featureToggles: {
        ...DEFAULT_NOTIFICATION_FEATURES,
        sports: false,
      },
    },
  });

  const id = useNotificationStore.getState().pushNotification({
    featureId: 'sports',
    level: 'success',
    title: 'Sports refresh complete',
  });

  const mutedState = useNotificationStore.getState();
  assert.ok(id, 'completed jobs should still produce a durable notification id');
  assert.equal(mutedState.notifications.length, 0, 'muted preferences should suppress transient toasts');
  assert.equal(mutedState.history.length, 1, 'muted preferences must not erase notification history');
  assert.equal(mutedState.history[0]?.id, id);

  mutedState.updatePreferences({ enabled: true });
  mutedState.setFeatureEnabled('sports', true);
  const visibleId = useNotificationStore.getState().pushNotification({
    featureId: 'sports',
    level: 'info',
    title: 'Sports briefing ready',
  });

  const visibleState = useNotificationStore.getState();
  assert.equal(visibleState.notifications[0]?.id, visibleId, 'enabled features should still display a transient toast');
  assert.equal(visibleState.history.length, 2, 'visible notifications should share the same durable history');
} finally {
  useNotificationStore.setState(initial, true);
}

console.log('notification store tests passed');
