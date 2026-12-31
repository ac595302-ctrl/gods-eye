import {notificationFeatureLabel,notificationTitle} from '../../platform/notifications/presentation';
import './appNotifications.css';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLiquidLens } from '../../shared/ui/liquidLens';
import { lazy } from '../../platform/lazyView';
import { CheckCircle2, Info, TriangleAlert, X, XCircle } from 'lucide-react';
import { useNotificationStore, type AppNotification, type AppNotificationLevel } from '../../store/useNotificationStore';
import { executeNotificationAction } from '../../platform/notifications/notificationActions';
const MemoryDeliveryNotice=lazy(()=>import('../../features/unified-memory/ui/MemoryDeliveryNotice'));

function toneForLevel(level: AppNotificationLevel) {
  if (level === 'success') return { icon: CheckCircle2, frequency: 740 };
  if (level === 'warning') return { icon: TriangleAlert, frequency: 520 };
  if (level === 'error') return { icon: XCircle, frequency: 260 };
  return { icon: Info, frequency: 620 };
}

let sharedNotificationAudioContext: AudioContext | null = null;
let notificationAudioGestureSeen = false;

function getNotificationAudioContext() {
  if (typeof window === 'undefined') return null;
  const AudioContextCtor = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioContextCtor) return null;
  if (!sharedNotificationAudioContext) {
    sharedNotificationAudioContext = new AudioContextCtor();
  }
  return sharedNotificationAudioContext;
}

/** Opening an audio device blocks the main thread for hundreds of milliseconds, so it waits for
 * the first tone. Creating it on the first click froze that click. */
function playNotificationTone(level: AppNotificationLevel, intensity: 'quiet' | 'standard' | 'high') {
  if (typeof window === 'undefined' || !notificationAudioGestureSeen) return;
  const play = () => {
    const context = getNotificationAudioContext();
    if (!context) return;
    if (context.state === 'suspended') void context.resume().then(() => playTone(context, level, intensity)).catch(() => undefined);
    else playTone(context, level, intensity);
  };
  if (sharedNotificationAudioContext) play();
  else if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(play, { timeout: 400 });
  else window.setTimeout(play, 0);
}

function playTone(context: AudioContext, level: AppNotificationLevel, intensity: 'quiet' | 'standard' | 'high') {
  try {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const { frequency } = toneForLevel(level);
    const volume = intensity === 'quiet' ? 0.025 : intensity === 'high' ? 0.075 : 0.045;

    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(frequency, context.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(frequency * 1.35, context.currentTime + 0.11);
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(volume, context.currentTime + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.28);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.3);
  } catch {
    // Browsers can block audio until a user gesture. Visual notification still works.
  }
}

export default function AppNotifications() {
  const notifications = useNotificationStore((state) => state.notifications);
  const preferences = useNotificationStore((state) => state.preferences);
  const dismissNotification = useNotificationStore((state) => state.dismissNotification);
  const markNotificationRead = useNotificationStore((state) => state.markNotificationRead);
  const seenRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const unlock = () => { notificationAudioGestureSeen = true; };
    // The person may have pressed something before this code was there.
    if (navigator.userActivation?.hasBeenActive) unlock();
    document.addEventListener('pointerdown', unlock, { once: true });
    document.addEventListener('keydown', unlock, { once: true });
    return () => {
      document.removeEventListener('pointerdown', unlock);
      document.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(() => {
    const currentIds = new Set(notifications.map((notification) => notification.id));
    notifications.forEach((notification) => {
      if (seenRef.current.has(notification.id)) return;
      seenRef.current.add(notification.id);
      if (preferences.soundEnabled && !notification.passing) {
        playNotificationTone(notification.level, preferences.visualIntensity);
      }
    });
    seenRef.current.forEach((id) => {
      if (!currentIds.has(id)) seenRef.current.delete(id);
    });
  }, [notifications, preferences.soundEnabled, preferences.visualIntensity]);

  const timersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const currentIds = new Set(notifications.map((notification) => notification.id));

    // Schedule a dismiss timer once per notification. Scheduling per-id (instead of
    // rebuilding all timers on every change) means a new toast does not reset the
    // countdown of toasts already on screen.
    notifications.forEach((notification) => {
      if (notification.timeoutMs === 0) return;
      if (timersRef.current.has(notification.id)) return;
      const timer = window.setTimeout(() => {
        dismissNotification(notification.id);
        timersRef.current.delete(notification.id);
      }, notification.timeoutMs || 7_500);
      timersRef.current.set(notification.id, timer);
    });

    // Clear timers for notifications that have been dismissed/removed.
    timersRef.current.forEach((timer, id) => {
      if (!currentIds.has(id)) {
        window.clearTimeout(timer);
        timersRef.current.delete(id);
      }
    });
  }, [dismissNotification, notifications]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const compact = preferences.visualIntensity === 'quiet';
  const shown = (preferences.enabled ? notifications : notifications.filter(notification => notification.passing)).slice(0, 3);
  const deck = useNotificationDeck(shown.map(notification => notification.id));
  return (
    <aside ref={deck.stack} className="app-notification-stack" aria-label="Recent notifications" data-deck={deck.state} onPointerEnter={deck.open} onPointerLeave={deck.closeSoon} onFocus={deck.open} onBlur={deck.closeOnBlur}>
      <React.Suspense fallback={null}><MemoryDeliveryNotice/></React.Suspense>
      {deck.state === 'open' && <div className="app-notification-deck-bar">
        <span>{shown.length} notifications</span>
        <button type="button" onClick={deck.close}>Show less</button>
        <button type="button" onClick={() => shown.forEach(notification => dismissNotification(notification.id))}>Dismiss all</button>
      </div>}
      {shown.map((notification, index) => (
        <NotificationCard key={notification.id} notification={notification} compact={compact} behind={deck.state === 'stacked' ? index : 0}
          onOpen={() => { markNotificationRead(notification.id); if (executeNotificationAction(notification)) dismissNotification(notification.id); }}
          onDismiss={() => dismissNotification(notification.id)} />
      ))}
    </aside>
  );
}

/** One notification: frosted glass with a lens made for its size (liquidLens.ts). */
function NotificationCard({ notification, compact, behind, onOpen, onDismiss }: { notification: AppNotification; compact: boolean; behind: number; onOpen(): void; onDismiss(): void }) {
  const card = useRef<HTMLElement>(null);
  useLiquidLens(card);
  const Icon = toneForLevel(notification.level).icon;
  const content = <><small>{notificationFeatureLabel(notification.featureId)}</small><strong>{notificationTitle(notification.featureId, notification.title)}</strong>{!compact && notification.message && <p>{notification.message}</p>}</>;
  return (
    <article ref={card} data-note={notification.id} className="app-notification" data-level={notification.level} data-compact={compact} data-behind={behind || undefined}
      inert={behind > 0} aria-hidden={behind > 0 || undefined} style={behind ? { '--behind': behind } as React.CSSProperties : undefined}
      role={notification.level === 'error' ? 'alert' : 'status'}>
      <Icon className="app-notification-icon" size={19} aria-hidden="true" />
      {notification.action ? <button className="app-notification-content" onClick={onOpen}>{content}</button> : <div className="app-notification-content">{content}</div>}
      <button className="app-notification-dismiss" onClick={onDismiss} aria-label="Dismiss notification"><X size={15}/></button>
    </article>
  );
}


/**
 * Two or more notifications stack like a deck (reference: the glass notification stack in the owner's 6 Dec 2026
 * examples): the newest on top, the older ones peeking below it. Pointing at the stack or moving focus into it opens the
 * deck into a list, with Show less and Dismiss all; leaving it closes the deck again. Cards move between the two
 * arrangements with transforms only (first, last, invert, play), so nothing is laid out during the motion.
 */
function useNotificationDeck(ids: string[]) {
  const stack = useRef<HTMLElement>(null);
  const [opened, setOpened] = useState(false);
  const closing = useRef(0);
  // Where each card stood after the last change: the start of its next move.
  const placed = useRef(new Map<string, DOMRect>());
  const state: 'single' | 'stacked' | 'open' = ids.length < 2 ? 'single' : opened ? 'open' : 'stacked';
  const change = (next: boolean) => {
    window.clearTimeout(closing.current);
    setOpened(next);
  };
  useLayoutEffect(() => {
    const root = stack.current;
    if (!root) return;
    const view = root.ownerDocument.defaultView;
    const reduced = view?.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The launcher's settle (--ge-liquid, glass.css), as every glass arrival uses.
    const motion = { duration: 380, easing: view?.getComputedStyle(root).getPropertyValue('--ge-liquid').trim() || 'ease-out' };
    const cards = [...root.querySelectorAll<HTMLElement>('[data-note]')];
    const now = new Map(cards.map(card => [card.dataset.note!, card.getBoundingClientRect()] as const));
    for (const card of cards) {
      const first = placed.current.get(card.dataset.note!), last = now.get(card.dataset.note!)!;
      if (!first || reduced) continue;
      const dx = first.left - last.left, dy = first.top - last.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      const end = view?.getComputedStyle(card).transform;
      const settled = end && end !== 'none' ? end : 'none';
      card.animate([{ transform: `translate(${dx}px, ${dy}px) ${settled === 'none' ? '' : settled}`.trim() }, { transform: settled }], motion);
    }
    placed.current = now;
  }, [state, ids.join('|')]);
  useEffect(() => () => window.clearTimeout(closing.current), []);
  useEffect(() => { if (ids.length < 2) setOpened(false); }, [ids.length]);
  return {
    stack, state,
    open: () => change(true),
    close: () => change(false),
    closeSoon: () => { window.clearTimeout(closing.current); closing.current = window.setTimeout(() => { if (!stack.current?.contains(stack.current.ownerDocument.activeElement)) change(false); }, 420); },
    closeOnBlur: (event: React.FocusEvent) => { if (!stack.current?.contains(event.relatedTarget as Node | null) && !stack.current?.matches(':hover')) change(false); },
  };
}
