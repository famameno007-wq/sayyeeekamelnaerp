import { useCallback, useRef } from 'react';
import type React from 'react';

/**
 * Returns backdrop event handlers (`onPointerDown`, `onClick`) that invoke `onClose`
 * ONLY when a pointer interaction both started and ended directly on the backdrop
 * element (`e.target === e.currentTarget`), preventing accidental closes when dragging
 * text selections from inside the modal out onto the overlay.
 */
export function useBackdropClose(onClose: () => void, disabled = false) {
  const startedOnBackdropRef = useRef(false);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    startedOnBackdropRef.current = e.target === e.currentTarget;
  }, []);

  const onClick = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      const startedOnBackdrop = startedOnBackdropRef.current;
      startedOnBackdropRef.current = false;
      if (disabled) return;
      if (startedOnBackdrop && e.target === e.currentTarget) {
        onClose();
      }
    },
    [onClose, disabled]
  );

  return { onPointerDown, onClick };
}
