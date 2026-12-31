import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { SheetNote } from '../shared/sheetDocument';
import { noteProblem } from '../shared/sheetNotes';

/** Notes on cells (F-407 C1d-3b): the card shown while the pointer rests on a cell with a note, and the box that writes
 * one. Both sit next to their cell, as in both suites, so the cell and its neighbours stay in view. */

export const NOTE_WIDTH = 280;
/** The tallest the note box's text grows before it scrolls (no bar is shown; the box fades at its edge). */
const FIELD_MOST = 260;

type Box = { x: number; y: number; w: number; h: number };

/** Right of the cell; left of it when the grid has no room there; under it when neither side has room. Inside the grid. */
export function notePlace(box: Box, size: { width: number; height: number }, tall = 120): CSSProperties {
  let left = box.x + box.w + 6, top = box.y;
  if (left + NOTE_WIDTH > size.width - 4) left = box.x - NOTE_WIDTH - 6;
  if (left < 4) { left = Math.max(4, Math.min(box.x, size.width - NOTE_WIDTH - 4)); top = box.y + box.h + 4; }
  top = Math.max(4, Math.min(top, size.height - tall - 4));
  return { left, top, width: NOTE_WIDTH, maxHeight: Math.max(96, size.height - top - 8) };
}

/** The note on a cell, shown while the pointer rests there. It takes no pointer, so the cells under it stay usable. A
 * long note fades at the card's foot, which says how to read all of it. */
export function NoteCard({ note, style }: { note: SheetNote; style: CSSProperties }) {
  const textRef = useRef<HTMLDivElement | null>(null);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const element = textRef.current;
    setLong(Boolean(element && element.scrollHeight > element.clientHeight + 1));
  }, [note.text]);
  return (
    <div className="ge-sheet-note-card" role="tooltip" style={style}>
      {note.author && <div className="ge-sheet-note-author">{note.author}</div>}
      <div ref={textRef} className={`ge-sheet-note-text${long ? ' is-long' : ''}`}>{note.text}</div>
      {long && <div className="ge-sheet-note-more">Edit note shows all of it (Shift+F2).</div>}
    </div>
  );
}

/** Writes a cell's note. Leaving the box keeps what was written, as do Escape and Command or Control+Enter; Undo takes
 * it back. Text with only spaces deletes the note. A note too long to keep stays open with the reason. If the box goes
 * away another way (the sheet changes, the editor closes), what was written is kept too. */
export function NoteBox({ address, note, style, onDone, onDelete }: {
  address: string;
  note: SheetNote | undefined;
  style: CSSProperties;
  /** Keeps the text; false when it was refused (the box stays open). `back`: the keyboard returns to the cells (Escape,
   * Done); leaving by clicking elsewhere keeps the focus where the click put it. */
  onDone(text: string, back: boolean): boolean;
  onDelete(): void;
}) {
  const [text, setText] = useState(note?.text ?? '');
  const boxRef = useRef<HTMLDivElement | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const finished = useRef(false);
  const problem = noteProblem(text.replace(/\s+$/, ''));
  const latest = useRef({ text, onDone });
  latest.current = { text, onDone };
  useEffect(() => () => {
    if (finished.current || noteProblem(latest.current.text.replace(/\s+$/, ''))) return;
    finished.current = true;
    latest.current.onDone(latest.current.text, false);
  }, []);

  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }, []);
  // The field grows with its text up to a height, then scrolls.
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${Math.min(field.scrollHeight + 2, FIELD_MOST)}px`;
  }, [text]);

  const finish = (back: boolean) => {
    if (finished.current || problem) return;
    finished.current = onDone(text, back);
  };
  return (
    <div
      ref={boxRef}
      className="ge-sheet-note"
      role="dialog"
      aria-label={`Note on ${address}`}
      style={style}
      onBlur={event => {
        const next = event.relatedTarget as Node | null;
        if (next && boxRef.current?.contains(next)) return;
        finish(false);
      }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) { event.preventDefault(); finish(true); }
      }}
    >
      <div className="ge-sheet-note-head">
        <span>Note on {address}</span>
        {note?.author && <span className="ge-sheet-note-author">{note.author}</span>}
      </div>
      <textarea
        ref={fieldRef}
        className="ge-sheet-note-field"
        value={text}
        onChange={event => setText(event.target.value)}
        aria-label={`Note on ${address}`}
        aria-invalid={problem ? true : undefined}
        rows={3}
      />
      {problem && <p className="ge-sheet-note-problem" role="alert">{problem}</p>}
      <div className="ge-sheet-note-foot">
        <span className="ge-sheet-note-hint">Kept when you leave the note. Undo takes it back.</span>
        <span className="ge-sheet-note-actions">
          {note && <button type="button" className="ge-sheet-filter-button" onClick={() => { finished.current = true; onDelete(); }}>Delete note</button>}
          <button type="button" className="ge-sheet-filter-button is-primary" disabled={Boolean(problem)} onClick={() => finish(true)}>Done</button>
        </span>
      </div>
    </div>
  );
}
