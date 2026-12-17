import { useEffect } from 'react';

let activeLockCount = 0;
let savedScrollY = 0;
let prevBodyStyles: {
  position: string;
  top: string;
  left: string;
  right: string;
  width: string;
  overflow: string;
} | null = null;
let touchMoveListener: ((e: TouchEvent) => void) | null = null;

function isInsideScrollableModalContainer(target: EventTarget | null): boolean {
  let el = target instanceof HTMLElement ? target : null;
  while (el && el !== document.body && el !== document.documentElement) {
    if (el.id === 'root') {
      return false;
    }
    if (
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      (el.tagName === 'INPUT' && el.getAttribute('type') === 'range')
    ) {
      return true;
    }
    const style = window.getComputedStyle(el);
    const overflowY = style.overflowY;
    const isScrollableY =
      (overflowY === 'auto' || overflowY === 'scroll') &&
      el.scrollHeight > el.clientHeight + 1;
    if (isScrollableY) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

function lockBodyScroll(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  activeLockCount += 1;
  if (activeLockCount > 1) return;

  savedScrollY = window.scrollY || window.pageYOffset || 0;
  const html = document.documentElement;
  const body = document.body;

  prevBodyStyles = {
    position: body.style.position,
    top: body.style.top,
    left: body.style.left,
    right: body.style.right,
    width: body.style.width,
    overflow: body.style.overflow,
  };

  html.classList.add('erp-modal-open');
  body.style.position = 'fixed';
  body.style.top = `-${savedScrollY}px`;
  body.style.left = '0';
  body.style.right = '0';
  body.style.width = '100%';
  body.style.overflow = 'hidden';

  touchMoveListener = (e: TouchEvent) => {
    if (e.touches && e.touches.length > 1) {
      if (e.cancelable) e.preventDefault();
      return;
    }
    if (!isInsideScrollableModalContainer(e.target)) {
      if (e.cancelable) e.preventDefault();
    }
  };

  document.addEventListener('touchmove', touchMoveListener, { passive: false });
}

function unlockBodyScroll(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (activeLockCount <= 0) return;

  activeLockCount -= 1;
  if (activeLockCount > 0) return;

  if (touchMoveListener) {
    document.removeEventListener('touchmove', touchMoveListener);
    touchMoveListener = null;
  }

  const html = document.documentElement;
  const body = document.body;
  html.classList.remove('erp-modal-open');

  if (prevBodyStyles) {
    body.style.position = prevBodyStyles.position;
    body.style.top = prevBodyStyles.top;
    body.style.left = prevBodyStyles.left;
    body.style.right = prevBodyStyles.right;
    body.style.width = prevBodyStyles.width;
    body.style.overflow = prevBodyStyles.overflow;
    prevBodyStyles = null;
  } else {
    body.style.position = '';
    body.style.top = '';
    body.style.left = '';
    body.style.right = '';
    body.style.width = '';
    body.style.overflow = '';
  }

  window.scrollTo(0, savedScrollY);
}

/**
 * Ref-counted scroll lock for mobile & desktop modals.
 * Freezes the background page when one or more modals are open while still
 * allowing vertical scrolling inside scrollable modal forms and sheets.
 */
export function useBodyScrollLock(locked: boolean = true): void {
  useEffect(() => {
    if (!locked) return;
    lockBodyScroll();
    return () => {
      unlockBodyScroll();
    };
  }, [locked]);
}
