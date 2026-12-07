import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Module-level LIFO dialog stack so only the topmost open dialog handles Escape and Tab trapping. */
const openDialogStack: symbol[] = [];

function getVisibleFocusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') {
      return false;
    }
    if (el.closest('[hidden], [aria-hidden="true"]')) {
      return false;
    }
    return true;
  });
}

export interface UseDialogOptions {
  isOpen: boolean;
  onClose: () => void;
  dialogRef: RefObject<HTMLElement | null>;
}

/**
 * Unified accessible dialog hook:
 * - Tracks nested dialogs in a LIFO stack; only the top dialog traps Tab and closes on Escape.
 * - Moves focus into the dialog on open and restores focus to a connected opener on close
 *   (falling back to the first interactive main/header control when the opener unmounted).
 */
export function useDialog({ isOpen, onClose, dialogRef }: UseDialogOptions): void {
  const tokenRef = useRef<symbol | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const token = Symbol('dialog');
    tokenRef.current = token;
    openDialogStack.push(token);

    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (openDialogStack[openDialogStack.length - 1] !== token) {
        return;
      }
      if (event.defaultPrevented) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusables = getVisibleFocusables(dialogRef.current);
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) {
          event.preventDefault();
          dialogRef.current.focus();
          return;
        }
        const active = document.activeElement;
        const outsideDialog = !(active instanceof Node) || !dialogRef.current.contains(active);
        if (outsideDialog) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        } else if (event.shiftKey && (active === first || active === dialogRef.current)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const idx = openDialogStack.lastIndexOf(token);
      if (idx !== -1) {
        openDialogStack.splice(idx, 1);
      }
      if (tokenRef.current === token) {
        tokenRef.current = null;
      }
      if (opener && opener.isConnected) {
        opener.focus();
      } else {
        const fallback = document.querySelector<HTMLElement>('main button, main [tabindex], header button');
        fallback?.focus();
      }
    };
  }, [isOpen, dialogRef]);
}
