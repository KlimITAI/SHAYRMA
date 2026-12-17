import { useEffect, useRef, type RefObject } from 'react';

interface UseModalBehaviorOptions {
  isOpen: boolean;
  onClose: () => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
  lockScroll?: boolean;
  disableEscape?: boolean;
}

let activeScrollLocks = 0;
let savedBodyOverflow = '';
const escapeModalStack: symbol[] = [];

/**
 * Applies ref-counted modal scroll locking, one-time initial focus on open, and stacked Escape handling
 * so nested/consecutive modals never leave body scroll locked or close underlying layers.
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
    if (activeScrollLocks === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    activeScrollLocks += 1;
    return () => {
      activeScrollLocks = Math.max(0, activeScrollLocks - 1);
      if (activeScrollLocks === 0) {
        document.body.style.overflow = savedBodyOverflow;
      }
    };
  }, [isOpen, initialFocusRef, lockScroll]);

  useEffect(() => {
    if (!isOpen || disableEscape) return;
    const modalToken = Symbol('modal');
    escapeModalStack.push(modalToken);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && escapeModalStack[escapeModalStack.length - 1] === modalToken) {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const idx = escapeModalStack.lastIndexOf(modalToken);
      if (idx !== -1) {
        escapeModalStack.splice(idx, 1);
      }
    };
  }, [isOpen, disableEscape]);
}
