import React from 'react';
import { createPortal } from 'react-dom';

interface ModalPortalProps {
  children: React.ReactNode;
}

/**
 * Renders overlays and bottom-sheet modals directly into `document.body`.
 * Prevents parent `backdrop-filter`, `transform`, or `overflow` rules (e.g. `.erp-glass-surface`)
 * from creating a new `position: fixed` containing block that pushes mobile sheets off-screen.
 */
export const ModalPortal: React.FC<ModalPortalProps> = ({ children }) => {
  if (typeof document === 'undefined' || !document.body) {
    return <>{children}</>;
  }
  return createPortal(children, document.body);
};
