import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useOwnerWindow } from '../../windows/ownerWindow';
import type { DeckSlide, DeckThemeId } from '../shared/deckModel';
import { SLIDE_HEIGHT, SLIDE_WIDTH, SlideCanvas } from './SlideCanvas';

export interface DeckPresentModeProps {
  slides: readonly DeckSlide[];
  theme: DeckThemeId;
  activeIndex: number;
  onSelectIndex: (index: number) => void;
  onExit: () => void;
}

const CONTROL_HIDE_MS = 2000;

export const DeckPresentMode: React.FC<DeckPresentModeProps> = ({
  slides,
  theme,
  activeIndex,
  onSelectIndex,
  onExit,
}) => {
  const win = useOwnerWindow();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const pointerOverControlsRef = useRef(false);
  const controlsFocusedRef = useRef(false);

  const [controlsVisible, setControlsVisible] = useState(false);
  const [scale, setScale] = useState(() => Math.min(win.innerWidth / SLIDE_WIDTH, win.innerHeight / SLIDE_HEIGHT));

  const safeIndex = Math.max(0, Math.min(slides.length - 1, activeIndex));
  const slide = slides[safeIndex] ?? slides[0];

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      win.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, [win]);

  const scheduleHide = useCallback(() => {
    clearHideTimer();
    if (pointerOverControlsRef.current || controlsFocusedRef.current) return;
    hideTimerRef.current = win.setTimeout(() => {
      hideTimerRef.current = null;
      setControlsVisible(false);
    }, CONTROL_HIDE_MS);
  }, [clearHideTimer, win]);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    scheduleHide();
  }, [scheduleHide]);

  // Measure viewport synchronously before first paint so Present opens in 16:9 with zero layout shift.
  useLayoutEffect(() => {
    const el = rootRef.current;
    const measure = () => {
      const vw = el && el.clientWidth > 0 ? el.clientWidth : win.innerWidth;
      const vh = el && el.clientHeight > 0 ? el.clientHeight : win.innerHeight;
      if (vw <= 0 || vh <= 0) return;
      const next = Math.min(vw / SLIDE_WIDTH, vh / SLIDE_HEIGHT);
      setScale(prev => (Math.abs(prev - next) > 0.0005 ? next : prev));
    };
    measure();
    win.addEventListener('resize', measure);
    const winRO = (win as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    const RO = typeof winRO === 'function' ? winRO : typeof ResizeObserver === 'function' ? ResizeObserver : null;
    const observer = RO && el ? new RO(measure) : null;
    if (observer && el) observer.observe(el);
    return () => {
      win.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, [win]);

  // Focus the dialog on mount and clean up hide timer on unmount.
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
    return () => clearHideTimer();
  }, [clearHideTimer]);

  const goPrev = useCallback(() => {
    if (safeIndex > 0) onSelectIndex(safeIndex - 1);
  }, [onSelectIndex, safeIndex]);

  const goNext = useCallback(() => {
    if (safeIndex < slides.length - 1) onSelectIndex(safeIndex + 1);
  }, [onSelectIndex, safeIndex, slides.length]);

  const goFirst = useCallback(() => {
    if (safeIndex !== 0) onSelectIndex(0);
  }, [onSelectIndex, safeIndex]);

  const goLast = useCallback(() => {
    const last = Math.max(0, slides.length - 1);
    if (safeIndex !== last) onSelectIndex(last);
  }, [onSelectIndex, safeIndex, slides.length]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onExit();
        return;
      }
      if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault();
        goNext();
        return;
      }
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        goPrev();
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        goFirst();
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        goLast();
      }
    };
    win.addEventListener('keydown', onKeyDown, true);
    return () => win.removeEventListener('keydown', onKeyDown, true);
  }, [win, goNext, goPrev, goFirst, goLast, onExit]);

  if (!slide) return null;

  return createPortal(
    <div
      ref={rootRef}
      tabIndex={-1}
      className="ge-deck-present-root"
      role="dialog"
      aria-modal="true"
      aria-label="Presentation mode"
      data-testid="deck-present-mode"
      onPointerMove={revealControls}
      onMouseMove={revealControls}
    >
      <div
        className="ge-deck-present-stage"
        data-testid="deck-present-stage"
        onClick={goNext}
      >
        <SlideCanvas slide={slide} theme={theme} mode="present" scale={scale} />
      </div>

      <div
        className={`ge-deck-present-controls${controlsVisible ? ' is-visible' : ''}`}
        data-testid="deck-present-controls"
        aria-hidden={!controlsVisible}
        onClick={event => event.stopPropagation()}
        onPointerEnter={() => {
          pointerOverControlsRef.current = true;
          clearHideTimer();
          setControlsVisible(true);
        }}
        onPointerLeave={() => {
          pointerOverControlsRef.current = false;
          scheduleHide();
        }}
        onFocus={() => {
          controlsFocusedRef.current = true;
          clearHideTimer();
          setControlsVisible(true);
        }}
        onBlur={event => {
          const next = event.relatedTarget as Node | null;
          if (!next || !event.currentTarget.contains(next)) {
            controlsFocusedRef.current = false;
            scheduleHide();
          }
        }}
      >
        <button
          type="button"
          className="ge-deck-present-btn"
          aria-label="Previous slide"
          title="Previous slide (←)"
          disabled={safeIndex === 0}
          onClick={goPrev}
        >
          <ChevronLeft size={16} strokeWidth={1.75} />
        </button>
        <span className="ge-deck-present-counter" data-testid="deck-present-counter">
          {safeIndex + 1} / {slides.length}
        </span>
        <button
          type="button"
          className="ge-deck-present-btn"
          aria-label="Next slide"
          title="Next slide (→)"
          disabled={safeIndex >= slides.length - 1}
          onClick={goNext}
        >
          <ChevronRight size={16} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className="ge-deck-present-btn"
          aria-label="Exit present"
          title="Exit presentation (Esc)"
          onClick={onExit}
        >
          <X size={16} strokeWidth={1.75} />
        </button>
      </div>
    </div>,
    win.document.body,
  );
};
