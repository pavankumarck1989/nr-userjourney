/**
 * Scroll each selected row into view inside its own scrolling list (for example the 380px
 * tables), so the highlighted row is never hidden below the fold of its table.
 *
 * It only ever scrolls lists that belong to this page. New Relic's own page scroller sits
 * OUTSIDE `.sd-page`, and moving that would make the whole page jump between the player and
 * the tables every time you press Previous or Next, so the search stops at `.sd-page`.
 */
export function revealSelected(root = document) {
  root
    .querySelectorAll('.sd-row--selected, .sd-recent__row--selected, .sd-errgroup--selected')
    .forEach((el) => {
      let p = el.parentElement;
      while (p && p !== document.body && !(p.classList && p.classList.contains('sd-page'))) {
        const overflowY = window.getComputedStyle(p).overflowY;
        if ((overflowY === 'auto' || overflowY === 'scroll') && p.scrollHeight > p.clientHeight) {
          const box = p.getBoundingClientRect();
          const row = el.getBoundingClientRect();
          if (row.top < box.top || row.bottom > box.bottom) {
            p.scrollTop += row.top - box.top - (p.clientHeight - row.height) / 2;
          }
          return;
        }
        p = p.parentElement;
      }
    });
}
