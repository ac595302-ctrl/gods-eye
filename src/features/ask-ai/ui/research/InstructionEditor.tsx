import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import DictationControl from '../../../../components/ai/DictationControl';
import { appendDictation } from '../../../../shared/dictation';
import { isHTMLElement } from '../../../../platform/dom/realmSafe';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';

const INSTRUCTION_LIMIT = 6_000;

export interface InstructionEditorProps {
  value: string;
  enabled: boolean;
  onSave: (value: string, enabled: boolean) => void;
  onClose: () => void;
  busy?: boolean;
  error?: string;
}

export default function InstructionEditor({ value, enabled, onSave, onClose, busy = false, error }: InstructionEditorProps) {
  const [draft, setDraft] = useState(() => value.slice(0, INSTRUCTION_LIMIT));
  const [draftEnabled, setDraftEnabled] = useState(enabled);
  const [confirmingRestore, setConfirmingRestore] = useState(false);
  const [restoredDraft, setRestoredDraft] = useState(false);
  const dialogRef = useRef<HTMLElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const ownerWindow = useOwnerWindow();
  useEffect(() => {
    const ownerDocument = ownerWindow.document;
    const previouslyFocused = ownerDocument.activeElement;
    previousFocusRef.current = isHTMLElement(previouslyFocused) && previouslyFocused !== ownerDocument.body
      ? previouslyFocused
      : null;
    (textareaRef.current || closeButtonRef.current)?.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = [...dialog.querySelectorAll<HTMLElement>(
        'button:not(:disabled), textarea:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
      )].filter((element) => !element.hasAttribute('hidden'));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = ownerDocument.activeElement;
      if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    ownerDocument.addEventListener('keydown', handleKeyDown);
    return () => {
      ownerDocument.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus({ preventScroll: true });
      previousFocusRef.current = null;
    };
  }, [ownerWindow]);

  const save = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!busy) onSave(draft, draftEnabled);
  };

  const confirmRestore = () => {
    setDraft('');
    setDraftEnabled(false);
    setConfirmingRestore(false);
    setRestoredDraft(true);
  };

  return (
    <div
      className="instruction-editor-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCloseRef.current();
      }}
    >
      <section
        ref={dialogRef}
        className="instruction-editor-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="instruction-editor-title"
        aria-describedby="instruction-editor-description"
        tabIndex={-1}
      >
        <header className="instruction-editor-header">
          <div className="instruction-editor-heading">
            <h2 id="instruction-editor-title">System prompt</h2>
          </div>
          <button
            ref={closeButtonRef}
            className="instruction-editor-close"
            type="button"
            aria-label="Close system prompt editor"
            onClick={() => onCloseRef.current()}
          >
            <X size={17} aria-hidden="true" />
          </button>
        </header>

        <form className="instruction-editor-form" onSubmit={save}>
          <div className="instruction-editor-content">
            <p id="instruction-editor-description" className="instruction-editor-description">
              Add custom developer guidance for research responses. It can shape how research is presented, but cannot override system rules, security safeguards, or required approvals.
            </p>

            <label className="instruction-editor-switch-row" htmlFor="instruction-editor-enabled">
              <span className="instruction-editor-switch-copy">
                <strong>Use custom instructions</strong>
                <small>When off, your saved text is kept but not applied.</small>
              </span>
              <input
                id="instruction-editor-enabled"
                className="instruction-editor-switch"
                type="checkbox"
                role="switch"
                aria-label="Use custom instructions"
                checked={draftEnabled}
                disabled={busy}
                onChange={(event) => setDraftEnabled(event.currentTarget.checked)}
              />
            </label>

            <label className="instruction-editor-field-label" htmlFor="instruction-editor-text">
              Your instructions
            </label>
            <div className="instruction-editor-textarea-wrap">
              <textarea
                ref={textareaRef}
                id="instruction-editor-text"
                value={draft}
                maxLength={INSTRUCTION_LIMIT}
                disabled={busy}
                placeholder="For example: lead with the key finding, distinguish evidence from inference, and keep summaries concise."
                onChange={(event) => {
                  setDraft(event.currentTarget.value.slice(0, INSTRUCTION_LIMIT));
                  setRestoredDraft(false);
                }}
                spellCheck
              />
              <div className="instruction-editor-field-foot">
                <DictationControl disabled={busy} onTranscript={text => { setDraft(current => appendDictation(current, text, INSTRUCTION_LIMIT)); setRestoredDraft(false); textareaRef.current?.focus(); }} />
                <div className="instruction-editor-counter" aria-live="polite">
                  {draft.length.toLocaleString()} / {INSTRUCTION_LIMIT.toLocaleString()} characters
                </div>
              </div>
            </div>

            {restoredDraft && <p className="instruction-editor-status" role="status">Defaults restored in this draft. Save to apply the change.</p>}
            {error && <p className="instruction-editor-error" role="alert">{error}</p>}

            <div className="instruction-editor-restore-area">
              {confirmingRestore ? (
                <div className="instruction-editor-confirm" role="group" aria-label="Confirm restore defaults">
                  <p>This clears the saved prompt and turns it off after you save. Continue?</p>
                  <div className="instruction-editor-confirm-actions">
                    <button type="button" className="instruction-editor-button instruction-editor-button-danger" disabled={busy} onClick={confirmRestore}>
                      Clear and disable
                    </button>
                    <button type="button" className="instruction-editor-cancel" disabled={busy} onClick={() => setConfirmingRestore(false)}>
                      Keep editing
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="instruction-editor-restore"
                  disabled={busy || (!draft && !draftEnabled)}
                  onClick={() => { setRestoredDraft(false); setConfirmingRestore(true); }}
                >
                  <RotateCcw size={13} aria-hidden="true" /> Restore defaults
                </button>
              )}
            </div>
          </div>

          <footer className="instruction-editor-footer">
            <span className="instruction-editor-private-note">Saved securely by the app.</span>
            <button type="submit" className="instruction-editor-button instruction-editor-button-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
