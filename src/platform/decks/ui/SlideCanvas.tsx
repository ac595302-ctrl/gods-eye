import React, { memo } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { lazy } from '../../lazyView';
import type { DeckElement, DeckSlide, DeckThemeId } from '../shared/deckModel';

/** Logical 16:9 slide coordinate system shared by filmstrip thumbnails, editor stage, and Present mode. */
export const SLIDE_WIDTH = 1280;
export const SLIDE_HEIGHT = 720;

export type SlideCanvasProps = {
  slide: DeckSlide;
  theme: DeckThemeId;
  mode: 'thumb' | 'edit' | 'present';
  scale: number;
  selectedElementId?: string | null;
  onSelectElement?(elementId: string | null): void;
  onUpdateMeta?(fields: { title?: string; subtitle?: string }): void;
  onUpdateElement?(elementId: string, updater: (el: DeckElement) => DeckElement): void;
  onDeleteElement?(elementId: string): void;
  onOpenElementMenu?(elementId: string, anchor: HTMLElement): void;
  /** Optional inline AI highlight text when previewing a proposed slide. */
  isProposed?: boolean;
};

const StudioLiveData = lazy(() => import('../../studio/ui/StudioLiveData'));
const LIVE_KIND = { table: 'Live table', chart: 'Live chart', number: 'Live figure', compare: 'Live comparison' } as const;

function isBlankElement(el: DeckElement): boolean {
  if (el.kind === 'text') return !el.text.trim();
  if (el.kind === 'bullets') return el.items.every(item => !item.trim());
  if (el.kind === 'metric') return !el.label.trim() && !el.value.trim() && !(el.delta ?? '').trim();
  if (el.kind === 'table') return el.rows.every(row => row.every(cell => !String(cell ?? '').trim()));
  return false;
}

function isWideElement(el: DeckElement): boolean {
  return el.kind === 'table' || el.kind === 'bullets' || el.kind === 'text' || el.kind === 'live-dataset';
}

export const SlideCanvas = memo(function SlideCanvas({
  slide,
  theme,
  mode,
  scale,
  selectedElementId,
  onSelectElement,
  onUpdateMeta,
  onUpdateElement,
  onDeleteElement,
  onOpenElementMenu,
  isProposed,
}: SlideCanvasProps) {
  const editable = mode === 'edit';
  // Outside the editor an element nobody has filled in is not drawn: a slide never shows empty boxes.
  const elements = editable ? slide.elements : slide.elements.filter(el => !isBlankElement(el));
  const isHeroTitle = slide.layout === 'title' && elements.length === 0;
  const isMetricsOnly = elements.length > 0 && elements.every(el => el.kind === 'metric');

  const scaledW = Math.round(SLIDE_WIDTH * scale * 100) / 100;
  const scaledH = Math.round(SLIDE_HEIGHT * scale * 100) / 100;

  return (
    <div
      className="ge-slide-viewport"
      style={{ width: scaledW, height: scaledH }}
    >
      <article
        className={`ge-slide-canvas ge-deck-slide-paper${isHeroTitle ? ' is-hero' : ''}${isMetricsOnly ? ' is-metrics' : ''}${isProposed ? ' is-proposed' : ''}`}
        data-theme={theme}
        data-mode={mode}
        aria-label={mode === 'edit' ? 'Slide canvas' : undefined}
        style={{
          width: SLIDE_WIDTH,
          height: SLIDE_HEIGHT,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }}
        onClick={event => {
          if (editable && event.target === event.currentTarget) {
            onSelectElement?.(null);
          }
        }}
      >
        <div className="ge-slide-header">
          {editable ? (
            <>
              <input
                aria-label="Slide title"
                data-shared={`words|${slide.id}|title`}
                className="ge-slide-title-input"
                value={slide.title}
                placeholder="Slide title"
                onFocus={() => onSelectElement?.(null)}
                onChange={e => onUpdateMeta?.({ title: e.target.value })}
              />
              {(slide.layout === 'title' || slide.subtitle !== undefined) && (
                <input
                  aria-label="Slide subtitle"
                  data-shared={`words|${slide.id}|subtitle`}
                  className="ge-slide-subtitle-input"
                  placeholder="Subtitle"
                  value={slide.subtitle ?? ''}
                  onFocus={() => onSelectElement?.(null)}
                  onChange={e => onUpdateMeta?.({ subtitle: e.target.value })}
                />
              )}
            </>
          ) : (
            <>
              <h1 className="ge-slide-title-text">{slide.title}</h1>
              {slide.subtitle && <p className="ge-slide-subtitle-text">{slide.subtitle}</p>}
            </>
          )}
        </div>

        {elements.length > 0 && (
          <div
            className="ge-slide-elements"
            data-columns={isMetricsOnly ? Math.min(3, Math.max(1, elements.length)) : slide.layout === 'two-column' ? 2 : undefined}
            onClick={event => {
              if (editable && event.target === event.currentTarget) {
                onSelectElement?.(null);
              }
            }}
          >
            {elements.map((el, elIdx) => {
              const selected = editable && selectedElementId === el.id;
              return (
                <div
                  key={el.id}
                  className={`ge-slide-el ge-slide-el-${el.kind}${selected ? ' is-selected' : ''}`}
                  data-wide={isWideElement(el) && slide.layout !== 'two-column' ? 'true' : undefined}
                  tabIndex={editable ? 0 : undefined}
                  onClick={event => {
                    if (!editable) return;
                    event.stopPropagation();
                    onSelectElement?.(el.id);
                  }}
                  onKeyDown={event => {
                    if (!editable) return;
                    if ((event.key === 'Delete' || event.key === 'Backspace') && event.target === event.currentTarget) {
                      event.preventDefault();
                      onDeleteElement?.(el.id);
                    }
                  }}
                >
                  {selected && onOpenElementMenu && (
                    <button
                      type="button"
                      className="ge-slide-el-menu"
                      aria-label={`Element ${elIdx + 1} actions`}
                      aria-haspopup="menu"
                      title="Element actions"
                      onClick={event => {
                        event.stopPropagation();
                        onOpenElementMenu(el.id, event.currentTarget);
                      }}
                    >
                      <MoreHorizontal size={16} strokeWidth={1.75} />
                    </button>
                  )}

                  {el.kind === 'text' && (
                    editable ? (
                      <textarea
                        aria-label={`Text element ${elIdx + 1}`}
                        data-shared={`words|${el.id}|text`}
                        className="ge-slide-inline-textarea"
                        value={el.text}
                        placeholder="Write text"
                        onFocus={() => onSelectElement?.(el.id)}
                        onChange={e => onUpdateElement?.(el.id, cur => (cur.kind === 'text' ? { ...cur, text: e.target.value } : cur))}
                      />
                    ) : (
                      <p className="ge-slide-body-text">{el.text}</p>
                    )
                  )}

                  {el.kind === 'bullets' && (
                    <ul className={`ge-slide-bullets${el.ordered ? ' is-ordered' : ''}`}>
                      {el.items.map((item, iIdx) => (!editable && !item.trim() ? null : (
                        <li key={iIdx}>
                          <span className="ge-slide-bullet-dot" aria-hidden="true">{el.ordered ? `${iIdx + 1}.` : '•'}</span>
                          {editable ? (
                            <input
                              aria-label={`Bullet ${iIdx + 1}`}
                              data-shared={`points|${el.id}|${iIdx}`}
                              className="ge-slide-inline-input"
                              value={item}
                              placeholder="Bullet point"
                              onFocus={() => onSelectElement?.(el.id)}
                              onChange={e => {
                                const val = e.target.value;
                                onUpdateElement?.(el.id, cur => (
                                  cur.kind === 'bullets'
                                    ? { ...cur, items: cur.items.map((it, idx) => (idx === iIdx ? val : it)) }
                                    : cur
                                ));
                              }}
                              onKeyDown={e => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  onUpdateElement?.(el.id, cur => {
                                    if (cur.kind !== 'bullets') return cur;
                                    const next = [...cur.items];
                                    next.splice(iIdx + 1, 0, '');
                                    return { ...cur, items: next };
                                  });
                                } else if (e.key === 'Backspace' && item === '' && el.items.length > 1) {
                                  e.preventDefault();
                                  onUpdateElement?.(el.id, cur => (
                                    cur.kind === 'bullets'
                                      ? { ...cur, items: cur.items.filter((_, idx) => idx !== iIdx) }
                                      : cur
                                  ));
                                }
                              }}
                            />
                          ) : (
                            <span>{item}</span>
                          )}
                        </li>
                      )))}
                    </ul>
                  )}

                  {el.kind === 'metric' && (
                    <div className="ge-slide-metric">
                      {editable ? (
                        <>
                          <input
                            aria-label={`KPI label ${elIdx + 1}`}
                            data-shared={`words|${el.id}|label`}
                            className="ge-slide-metric-label-input"
                            value={el.label}
                            placeholder="Metric label"
                            onFocus={() => onSelectElement?.(el.id)}
                            onChange={e => onUpdateElement?.(el.id, cur => (cur.kind === 'metric' ? { ...cur, label: e.target.value } : cur))}
                          />
                          <input
                            aria-label={`KPI value ${elIdx + 1}`}
                            data-shared={`words|${el.id}|value`}
                            className="ge-slide-metric-value-input"
                            value={el.value}
                            placeholder="Value"
                            onFocus={() => onSelectElement?.(el.id)}
                            onChange={e => onUpdateElement?.(el.id, cur => (cur.kind === 'metric' ? { ...cur, value: e.target.value } : cur))}
                          />
                          <input
                            aria-label={`KPI delta ${elIdx + 1}`}
                            data-shared={`words|${el.id}|delta`}
                            className="ge-slide-metric-delta-input"
                            placeholder="Change"
                            value={el.delta ?? ''}
                            onFocus={() => onSelectElement?.(el.id)}
                            onChange={e => onUpdateElement?.(el.id, cur => (cur.kind === 'metric' ? { ...cur, delta: e.target.value } : cur))}
                          />
                        </>
                      ) : (
                        <>
                          <div className="ge-slide-metric-label">{el.label}</div>
                          <div className="ge-slide-metric-value">{el.value}</div>
                          {el.delta && <div className="ge-slide-metric-delta">{el.delta}</div>}
                        </>
                      )}
                    </div>
                  )}

                  {el.kind === 'table' && (
                    <table className="ge-slide-table">
                      <thead>
                        <tr>
                          {el.headers.map((h, cIdx) => (
                            <th key={cIdx}>
                              {editable ? (
                                <input
                                  aria-label={`Slide table header ${cIdx + 1}`}
                                  data-shared={`cell|${el.id}|-1|${cIdx}`}
                                  value={h}
                                  onFocus={() => onSelectElement?.(el.id)}
                                  onChange={e => {
                                    const val = e.target.value;
                                    onUpdateElement?.(el.id, cur => (
                                      cur.kind === 'table'
                                        ? { ...cur, headers: cur.headers.map((x, i) => (i === cIdx ? val : x)) }
                                        : cur
                                    ));
                                  }}
                                />
                              ) : h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {el.rows.map((row, rIdx) => (
                          <tr key={rIdx}>
                            {row.map((cell, cIdx) => (
                              <td key={cIdx}>
                                {editable ? (
                                  <input
                                    aria-label={`Slide table row ${rIdx + 1} col ${cIdx + 1}`}
                                    data-shared={`cell|${el.id}|${rIdx}|${cIdx}`}
                                    value={cell}
                                    onFocus={() => onSelectElement?.(el.id)}
                                    onChange={e => {
                                      const val = e.target.value;
                                      onUpdateElement?.(el.id, cur => (
                                        cur.kind === 'table'
                                          ? { ...cur, rows: cur.rows.map((r, ri) => (ri === rIdx ? r.map((x, ci) => (ci === cIdx ? val : x)) : r)) }
                                          : cur
                                      ));
                                    }}
                                  />
                                ) : cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}

                  {el.kind === 'shape' && (
                    editable ? (
                      <textarea
                        aria-label={`Shape text ${elIdx + 1}`}
                        data-shared={`words|${el.id}|text`}
                        className="ge-slide-inline-textarea"
                        value={el.text ?? ''}
                        onFocus={() => onSelectElement?.(el.id)}
                        onChange={e => onUpdateElement?.(el.id, cur => (cur.kind === 'shape' ? { ...cur, text: e.target.value } : cur))}
                      />
                    ) : (
                      <div className="ge-slide-body-text">{el.text}</div>
                    )
                  )}

                  {el.kind === 'live-dataset' && (mode === 'thumb' ? (
                    // A thumbnail names the live item; only the slide on the stage reads the dataset.
                    <div className="ge-slide-live">
                      <strong>{el.title}</strong>
                      <span>{LIVE_KIND[el.display?.view ?? 'table']}</span>
                    </div>
                  ) : (
                    <div className="ge-slide-live-data">
                      <React.Suspense fallback={<div className="ge-slide-live" role="status"><strong>{el.title}</strong><span>Reading the live dataset…</span></div>}>
                        <StudioLiveData item={el} />
                      </React.Suspense>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </article>
    </div>
  );
});
