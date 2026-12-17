import React from 'react';
import { createPortal } from 'react-dom';
import { useBodyScrollLock } from '../../lib/useBodyScrollLock';

interface ModalPortalProps {
  children: React.ReactNode;
  lockScroll?: boolean;
}

/**
 * Renders overlays and bottom-sheet modals directly into `document.body`.
 * Prevents parent `backdrop-filter`, `transform`, or `overflow` rules (e.g. `.erp-glass-surface`)
 * from creating a new `position: fixed` containing block that pushes mobile sheets off-screen,
 * and locks background page scrolling while the modal is open.
 */
export const ModalPortal: React.FC<ModalPortalProps> = ({ children, lockScroll = true }) => {
  useBodyScrollLock(lockScroll);

  if (typeof document === 'undefined' || !document.body) {
    return <>{children}</>;
  }
  return createPortal(children, document.body);
};
