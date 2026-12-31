import { useCallback, useState, type DragEvent } from 'react';
import { isNode } from '../platform/dom/realmSafe';

type UseFileDropOptions = {
  disabled?: boolean;
  multiple?: boolean;
  onFiles: (files: File[]) => void | Promise<void>;
};

export function useFileDrop({ disabled = false, multiple = true, onFiles }: UseFileDropOptions) {
  const [isDragging, setIsDragging] = useState(false);

  const stopEvent = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const handleDragEnter = useCallback((event: DragEvent<HTMLElement>) => {
    stopEvent(event);
    if (!disabled) setIsDragging(true);
  }, [disabled]);

  const handleDragOver = useCallback((event: DragEvent<HTMLElement>) => {
    stopEvent(event);
    if (!disabled) {
      event.dataTransfer.dropEffect = 'copy';
      setIsDragging(true);
    }
  }, [disabled]);

  const handleDragLeave = useCallback((event: DragEvent<HTMLElement>) => {
    stopEvent(event);
    const nextTarget = event.relatedTarget;
    if (isNode(nextTarget) && event.currentTarget.contains(nextTarget)) return;
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback((event: DragEvent<HTMLElement>) => {
    stopEvent(event);
    setIsDragging(false);
    if (disabled) return;

    const droppedFiles = Array.from(event.dataTransfer.files || []);
    const files = multiple ? droppedFiles : droppedFiles.slice(0, 1);
    if (!files.length) return;

    void Promise.resolve(onFiles(files)).catch((error) => {
      console.error('File drop failed:', error);
    });
  }, [disabled, multiple, onFiles]);

  return {
    isDragging,
    dropZoneProps: {
      onDragEnter: handleDragEnter,
      onDragOver: handleDragOver,
      onDragLeave: handleDragLeave,
      onDrop: handleDrop,
    },
  };
}
