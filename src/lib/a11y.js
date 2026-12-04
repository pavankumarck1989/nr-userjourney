/**
 * Props that make a non-button element (table row, list item, SVG shape...)
 * usable from the keyboard: focusable, and Enter or Space activates it.
 * Pass `role` only for elements that have no useful role of their own
 * (e.g. 'button' for an SVG circle); table rows and headers keep theirs.
 */
export function clickable(onActivate, role) {
  const props = {
    onClick: onActivate,
    onKeyDown: (e) => {
      // a key pressed on a button or input inside this element belongs to that control
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onActivate(e);
      }
    },
    tabIndex: 0,
  };
  if (role) props.role = role;
  return props;
}
