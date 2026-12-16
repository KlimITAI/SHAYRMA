import { useEffect, useRef, type RefObject } from 'react';

interface UseModalBehaviorOptions {
  isOpen: boolean;
  onClose: () => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
  lockScroll?: boolean;
  disableEscape?: boolean;
}

/**
 * Applies modal scroll locking, one-time initial focus on open, and Escape handling
 * without re-focusing when parent re-renders pass new callback identities.
 */
export function useModalBehavior({
  isOpen,
  onClose,
  initialFocusRef,
  lockScroll = true,
  disableEscape = false,
}: UseModalBehaviorOptions): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    // Focus only when opening so typing or state updates never steal focus back to header buttons.
    initialFocusRef?.current?.focus();

    if (!lockScroll) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isOpen, initialFocusRef, lockScroll]);

  useEffect(() => {
    if (!isOpen || disableEscape) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, disableEscape]);
}
