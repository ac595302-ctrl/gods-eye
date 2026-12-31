import { useEffect } from 'react';

const GUARD_ATTR = 'data-gods-eye-asset-guarded';

type GuardedMedia = HTMLVideoElement | HTMLAudioElement;

function scheduleIdle(callback: () => void) {
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    const id = window.requestIdleCallback(callback, { timeout: 1500 });
    return () => window.cancelIdleCallback?.(id);
  }

  const id = globalThis.setTimeout(callback, 120);
  return () => globalThis.clearTimeout(id);
}

export function tuneImage(node: HTMLImageElement) {
  if (node.getAttribute(GUARD_ATTR)) return;
  node.setAttribute(GUARD_ATTR, 'true');

  if (!node.hasAttribute('loading')) node.loading = 'lazy';
  if (!node.hasAttribute('decoding')) node.decoding = 'async';
  if (!node.hasAttribute('fetchpriority')) node.setAttribute('fetchpriority', 'low');
  if (!node.referrerPolicy) node.referrerPolicy = 'no-referrer';

  let hiddenByGuard = false;
  let originalVisibility = '';
  node.addEventListener('error', () => {
    node.removeAttribute('srcset');
    node.dataset.assetFailed = 'true';
    if (!node.closest('[data-preserve-broken-asset]')) {
      if (!hiddenByGuard) originalVisibility = node.style.visibility;
      hiddenByGuard = true;
      node.style.visibility = 'hidden';
    }
  });
  node.addEventListener('load', () => {
    // React may reuse an image element for a retry/new story. A past failure
    // must not leave the successfully loaded replacement permanently hidden.
    if (hiddenByGuard && node.style.visibility === 'hidden') node.style.visibility = originalVisibility;
    hiddenByGuard = false;
    delete node.dataset.assetFailed;
  });
}

function tuneFrame(node: HTMLIFrameElement) {
  if (node.getAttribute(GUARD_ATTR)) return;
  node.setAttribute(GUARD_ATTR, 'true');

  if (!node.hasAttribute('loading')) node.loading = 'lazy';
  if (!node.referrerPolicy) node.referrerPolicy = 'strict-origin-when-cross-origin';
}

function tuneMedia(node: GuardedMedia) {
  if (node.getAttribute(GUARD_ATTR)) return;
  node.setAttribute(GUARD_ATTR, 'true');

  if (!node.hasAttribute('preload')) node.preload = 'metadata';
}

function tuneNode(node: Element) {
  if (node instanceof HTMLImageElement) tuneImage(node);
  if (node instanceof HTMLIFrameElement) tuneFrame(node);
  if (node instanceof HTMLVideoElement || node instanceof HTMLAudioElement) tuneMedia(node);

  if (!node.querySelector) return;
  const mediaNodes = node.querySelectorAll('img,iframe,video,audio');
  mediaNodes.forEach((media) => {
    if (media instanceof HTMLImageElement) tuneImage(media);
    if (media instanceof HTMLIFrameElement) tuneFrame(media);
    if (media instanceof HTMLVideoElement || media instanceof HTMLAudioElement) tuneMedia(media);
  });
}

function collectMediaNodes(node: Element, target: Set<Element>) {
  if (
    node instanceof HTMLImageElement ||
    node instanceof HTMLIFrameElement ||
    node instanceof HTMLVideoElement ||
    node instanceof HTMLAudioElement
  ) {
    target.add(node);
    return;
  }

  if (!node.querySelector) return;
  node.querySelectorAll('img,iframe,video,audio').forEach((media) => target.add(media));
}

function syncMediaVisibility() {
  document.querySelectorAll('video,audio').forEach((item) => {
    const media = item as GuardedMedia;
    if (document.hidden) {
      media.dataset.wasPlayingBeforeHidden = media.paused ? 'false' : 'true';
      media.pause();
      return;
    }

    if (media.dataset.wasPlayingBeforeHidden === 'true' && media.autoplay) {
      void media.play().catch(() => undefined);
    }
    delete media.dataset.wasPlayingBeforeHidden;
  });
}

export function useAssetMemoryGuard() {
  useEffect(() => {
    let cancelInitial = scheduleIdle(() => tuneNode(document.body));
    const pendingNodes = new Set<Element>();
    let cancelPendingIdle: (() => void) | null = null;

    const flushPendingNodes = () => {
      cancelPendingIdle = null;
      const nodes = Array.from(pendingNodes);
      pendingNodes.clear();
      nodes.filter((node) => node.isConnected).forEach(tuneNode);
    };

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        mutation.addedNodes.forEach((node) => {
          if (node instanceof Element) collectMediaNodes(node, pendingNodes);
        });
      }
      if (pendingNodes.size === 0 || cancelPendingIdle) return;

      cancelPendingIdle = scheduleIdle(flushPendingNodes);
    });

    const observe = () => observer.observe(document.body, { childList: true, subtree: true });
    const handleVisibilityChange = () => {
      syncMediaVisibility();
      if (document.hidden) {
        observer.disconnect();
        cancelPendingIdle?.();
        cancelPendingIdle = null;
        pendingNodes.clear();
        return;
      }
      observe();
      cancelInitial();
      cancelInitial = scheduleIdle(() => tuneNode(document.body));
    };

    if (!document.hidden) observe();
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelInitial();
      cancelPendingIdle?.();
      observer.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);
}
