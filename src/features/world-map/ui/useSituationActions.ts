import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';
import type { GeoFeedSituation } from './components/LiveGeoFeed';
import type { WatchedScene } from './components/Situation';
import { answerSituation, clearVerified, isSituationVerified, toggleVerified } from './situation';
import { confirmedSituationSource, openSituationReport, situationStories } from './situationReport';
import { activeSituation, changeSituation, focusSituation, requestSituationCheck, revalidateActiveSituation, useActiveSituation, watchSituation } from './situationStore';
import { cardKey } from '../contracts/situationCards';
import { positionLayerCard, type CardControls } from './situationCards';
import { useSituationChecks } from './situationChecks';

import { notifyWorldMemorySourceInvalidated } from '../../unified-memory/runtime/worldMemoryInvalidation';
import type { CanonicalParentPin } from '../../../shared/canonicalParentPins';
import { useAppStore } from '../../../store/useAppStore';

type Action = 'edit' | 'report' | 'alert' | 'access';
type Review = { pin: CanonicalParentPin; allowed: boolean; open: boolean };
const message = (error: unknown, fallback: string) =>
  error instanceof Error && error.name !== 'ZodError' ? error.message : fallback;

/** The chip and the single Live Geo Feed share one selection and one pending action.
 * A save already in progress may finish in storage, but cannot update a different view. */
export function useSituationActions(points: readonly NewsGeoPoint[], showFeed: () => void, context?: import('./useSituationCoverage').SituationContext,
  displayedRows?: NewsGeoPoint[]) {
  const { scene, focus, issue, checking, confirmed, pending: waitingForMemory } = useActiveSituation();
  const watched = scene?.watch ? scene as WatchedScene : null;
  const ready = !!(confirmed && !waitingForMemory && !issue);
  const checks = useSituationChecks(scene, ready);
  const filter = ready ? watched?.watch : undefined;
  // One dated projection feeds the board, map layers, feed and report.
  const rows = useMemo(() => filter ? displayedRows ?? situationStories(points, filter, 5000) : [],
    [points, filter, displayedRows]);
  const [notice, setNotice] = useState('');
  // Keep only selection intent while the board is withheld. Never retain readings or media.
  const [detail, setDetail] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (detail && (issue || (ready && !watched?.watch.cards?.some(card => cardKey(card) === detail)))) setDetail(null);
  }, [detail, issue, ready, watched]);
  const [review, setReview] = useState<Review>();
  const [failed, setFailed] = useState<Action>();
  const [pending, setPending] = useState<Action | null>(null);
  const operation = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    setDetail(null);
    setNotice('');
    setPending(null);
    setReview(undefined);
    setFailed(undefined);
    return () => { operation.current?.abort(); operation.current = null; };
  }, [watched?.id]);
  useLayoutEffect(() => { setReview(undefined); }, [watched?.watch.revisedAt]);

  if (!watched) return { watched, rows, feed: points, controls: undefined };
  const { id, watch } = watched;
  const availableMarks = checks.state === 'ready' ? checks.entries.flatMap(entry => entry.state === 'unavailable' ? [] : [entry.mark]) : [];
  const isCurrent = () => activeSituation().scene?.id === id;
  const run = async (action: Action, change?: Parameters<typeof changeSituation>[0]) => {
    if (operation.current || !ready || !isCurrent()) return;
    const controller = new AbortController();
    operation.current = controller;
    setPending(action);
    setNotice('');
    setFailed(undefined);
    setReview(undefined);
    const current = () => !controller.signal.aborted && isCurrent();
    try {
      if (change) {
        const result = await changeSituation(change, id, controller.signal);
        if (current() && result.memory !== 'queued') {
          setNotice('Saved on this device. Open Situations to retry sending the change to Unified Memory.');
        }
      } else if (action === 'alert') {
        const { openSituationAlert } = await import('./situationAlert');
        if (current()) await openSituationAlert(watched, controller.signal);
      } else if (action === 'access' && review) {
        const { pin, allowed } = review;
        const response = await fetch('/api/world-map/situation-report-access', {
          method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true, pin, allow: !allowed }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
        });
        if (!response.ok || (await response.json()).allowed !== !allowed)
          throw Error('Access could not be changed. Check the saved version and try again.');
        notifyWorldMemorySourceInvalidated(pin.sources[0].sourceId);
        if (!current()) return;
        if (!allowed && review.open) await openSituationReport(watched, rows, undefined, controller.signal);
        else setNotice(allowed ? 'Report Studio access removed.' : 'Report Studio access allowed.');
      } else {
        const latest = await revalidateActiveSituation(id, controller.signal);
        if (!current()) return;
        if (!latest.watch || JSON.stringify(latest.watch) !== JSON.stringify(watch) || latest.name !== watched.name)
          throw Error('The situation changed. Check the latest brief before opening the report.');
        // Distinguish a valid watch with an Alerts grant from a stale record.
        // Report Studio still performs its own independent policy and revision checks.
        const checkAccess = () => confirmedSituationSource(watched, AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]), 'world-map');
        if (action === 'access') {
          const { pin, reportGrant } = await checkAccess();
          if (!current()) return;
          if (reportGrant === undefined) setNotice('Report Studio checks the saved source each time you open a draft.');
          else setReview({ pin, allowed: reportGrant, open: false });
        } else {
          try { await openSituationReport(watched, rows, undefined, controller.signal); }
          catch (error) {
            const { MAP_SOURCE_UNAVAILABLE } = await import('../../report-studio/runtime/reportMapSource');
            if (!(error instanceof Error) || error.message !== MAP_SOURCE_UNAVAILABLE || !current()) throw error;
            const { pin, reportGrant } = await checkAccess();
            if (reportGrant !== false || !current()) throw error;
            setReview({ pin, allowed: false, open: true });
            showFeed();
          }
        }
      }
    } catch (error) {
      if (current()) {
        setNotice(message(error, change ? 'Could not save that change.' : action === 'alert' ? 'Could not open Alerts.' : 'Could not open Report Studio.'));
        if (!change) { setFailed(action); showFeed(); }
      }
    } finally {
      if (operation.current === controller) { operation.current = null; setPending(null); }
    }
  };
  const edit = (change: Parameters<typeof changeSituation>[0]) => { void run('edit', change); };
  const controls: GeoFeedSituation = {
    scene: watched, focus, inArea: rows.length, context: ready ? context : undefined, checks,
    onReviewAccess: () => { if (!review) void run('access'); },
    review: ready && review ? { ...review, confirm: () => void run('access'), cancel: () => setReview(undefined) } : undefined,
    onRetry: failed ? () => void run(failed) : undefined,
    onReviewSource: context?.objectId ? () => useAppStore.getState().openWindow('files', 'Unified Files', {objectId:context.objectId}) : undefined,
    notice: issue || notice || (waitingForMemory ? 'Saved on this device. Waiting for Unified Memory. Open Situations to review or retry.'
      : !confirmed ? 'Checking the saved situation in Unified Memory…' : ''),
    unavailable: !ready, checking, onCheck: requestSituationCheck,
    accessLabel: checking ? 'Checking situation access' : issue ? 'Situation needs checking'
      : waitingForMemory ? 'Saving situation to Unified Memory' : 'Checking situation access',
    busy: pending === 'edit' || pending === 'alert' || pending === 'access', accessing: pending === 'access', reporting: pending === 'report', creatingAlert: pending === 'alert',
    onFocus: next => {
      if (ready && !focusSituation(next, id) && isCurrent()) setNotice('Could not change the story filter.');
    },
    onStop: () => {
      if (!watchSituation(null, id) && isCurrent()) {
        setNotice('Could not stop watching. Check the saved view.');
        showFeed();
      }
    },
    onAlert: () => { void run('alert'); },
    onReport: () => { void run('report'); },
    onAnswer: answer => edit(before => {
      if (before.question !== watch.question || before.answer !== watch.answer || before.checkedAt !== watch.checkedAt)
        throw Error('This question or answer changed. Read the latest version before checking again.');
      return answerSituation(before, answer);
    }),
    onClearVerified: key => edit(before => {
      const seen = watch.verified.find(mark => mark.id === key);
      const current = before.verified.find(mark => mark.id === key);
      if (!seen || !current || seen.at !== current.at || seen.canonicalRevisionId !== current.canonicalRevisionId ||
          seen.canonicalArticleId !== current.canonicalArticleId || seen.title !== current.title || seen.url !== current.url)
        throw Error('That check changed. Review the latest version before clearing it.');
      return clearVerified(before, key);
    }),
    verified: point => isSituationVerified(point, { verified: availableMarks }),
    checkable: point => checks.state === 'ready' && (!isSituationVerified(point, watch) || isSituationVerified(point, { verified: availableMarks })),
    // Two windows marking the same revision must not undo each other's check.
    onVerify: point => edit(before => isSituationVerified(point, before) === isSituationVerified(point, watch)
      ? toggleVerified(before, point) : before),
  };
  const pins: CardControls = {
    detail, setDetail,
    sceneId: id, name: watched.name, cards: watch.cards ?? [], disabled: !ready || !!pending, notice: controls.notice || '',
    set: (layer, where) => edit(before => positionLayerCard(before, layer, where)),
  };
  return { pins: ready ? pins : undefined, watched: ready ? watched : null, rows, controls, feed: !focus ? points : ready && context?.related.length ? [...rows, ...context.related] : rows };
}
