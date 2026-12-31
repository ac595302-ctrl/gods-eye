import React, { useEffect, useId, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useOwnerWindow } from '../../platform/windows/ownerWindow';
import { isHTMLElement } from '../../platform/dom/realmSafe';

interface ModalBaseProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
  maxHeight?: string;
  className?: string;
  contentClassName?: string;
  positionOffset?: { x: number; y: number };
  headerActions?: React.ReactNode;
}

export default function ModalBase({ 
  isOpen, 
  onClose, 
  title, 
  children, 
  maxWidth = 'max-w-2xl', 
  maxHeight = 'max-h-[70vh]',
  className = '',
  contentClassName = '',
  positionOffset = { x: 100, y: 0 },
  headerActions
}: ModalBaseProps) {
  const privacyBlur = useAppStore(state => state.privacyBlur);
  const togglePrivacyBlur = useAppStore(state => state.togglePrivacyBlur);
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();
  const ownerWindow = useOwnerWindow();

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const doc = ownerWindow.document;
    const previouslyFocused = isHTMLElement(doc.activeElement) ? doc.activeElement : null;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    doc.addEventListener('keydown', handleKeyDown);
    window.requestAnimationFrame(() => dialogRef.current?.focus());
    return () => {
      doc.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus();
    };
  }, [isOpen, ownerWindow]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="liquid-app-scope fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 backdrop-blur-md md:p-12">
          <motion.div 
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.985, x: positionOffset.x, y: positionOffset.y }}
            animate={{ opacity: 1, scale: 1, x: positionOffset.x, y: positionOffset.y }}
            exit={{ opacity: 0, x: positionOffset.x, y: positionOffset.y }}
            transition={{ duration: 0.14, ease: 'easeOut' }}
	            className={`${maxWidth} w-full ${maxHeight} ge-sheet-panel flex flex-col overflow-hidden ${className}`}
          >
            {/* The title at the left and one way to close at the right: a dialog is not a window that can be made small or wide. */}
            <div className="flex shrink-0 select-none items-center justify-between gap-4 px-[22px] pb-1 pt-4">
              <h2 id={titleId} className="m-0 text-[17px] font-semibold tracking-[-0.015em] text-(--ge-ink)">{privacyBlur ? 'Privacy mode' : title}</h2>
              <div className="flex items-center gap-2">
                {headerActions}
                <button type="button" aria-label={`Close ${title}`} title="Close" className="ge-btn ge-btn-icon ge-btn-small -mr-2" onClick={onClose}><X size={16} aria-hidden="true" /></button>
              </div>
            </div>

            {/* Window Content */}
            <div className={`relative flex min-h-0 flex-1 flex-col overflow-y-auto custom-scrollbar ${contentClassName}`}>
              <div className={`flex min-h-0 flex-1 flex-col ${privacyBlur ? 'invisible' : ''}`} aria-hidden={privacyBlur || undefined}>
                {children}
              </div>
              {privacyBlur && (
                <div className="absolute inset-0 z-20 flex items-center justify-center p-6">
                  <div className="ge-card max-w-sm p-6 text-center">
                    <div className="text-xs font-semibold text-(--ge-accent)">Privacy mode active</div>
                    <p className="mt-2 text-sm leading-relaxed text-(--ge-ink-3)">This window’s sensitive content is hidden. You can still close it safely or reveal all app content.</p>
                    <button
                      type="button"
                      onClick={togglePrivacyBlur}
                      className="ge-btn ge-btn-small mt-5"
                    >
                      Reveal content
                    </button>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
