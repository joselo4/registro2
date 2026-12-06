import { useEffect } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Keeps keyboard focus inside an open dialog and gives it back to the opener when it closes.
export default function useDialogFocus(open, ref) {
  useEffect(() => {
    if (!open || !ref.current) return undefined;
    const dialog = ref.current;
    const opener = document.activeElement;
    const items = () => [...dialog.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null || el === document.activeElement);
    const first = items()[0];
    (first || dialog).focus({ preventScroll: true });
    const onKey = (event) => {
      if (event.key !== 'Tab') return;
      const list = items();
      if (!list.length) { event.preventDefault(); return; }
      const [start, end] = [list[0], list[list.length - 1]];
      if (event.shiftKey && document.activeElement === start) { event.preventDefault(); end.focus(); }
      else if (!event.shiftKey && document.activeElement === end) { event.preventDefault(); start.focus(); }
    };
    dialog.addEventListener('keydown', onKey);
    return () => {
      dialog.removeEventListener('keydown', onKey);
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, [open, ref]);
}
