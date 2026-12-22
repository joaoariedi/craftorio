// @ts-check
// One floating popover for elements with data-full (long run inputs, run.js inputValueCell): scrollable,
// stays open while the mouse moves into it, so a task of thousands of characters stays readable.
// Moved out of run.js to keep it under the file size cap (#334); packages/ui-kit/app.js calls
// window.initFullTextPopover once at start.

function initFullTextPopover() {
  const pop = document.createElement('div');
  pop.className = 'full-pop hidden';
  document.body.appendChild(pop);
  /** @type {HTMLElement | null} */
  let owner = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const hide = () => { clearTimeout(timer); timer = setTimeout(() => { pop.classList.add('hidden'); owner = null; }, 200); };
  /** @param {EventTarget | null} target */
  const fullOf = (target) => /** @type {HTMLElement | null} */ (target instanceof Element ? target.closest('[data-full]') : null);
  /** @param {EventTarget | null} target */
  const inPop = (target) => target instanceof Node && pop.contains(target);
  document.addEventListener('mouseover', (e) => {
    const el = fullOf(e.target);
    if (el || inPop(e.target)) clearTimeout(timer);
    if (!el || el === owner) return;
    owner = el;
    pop.textContent = el.dataset.full || '';
    pop.classList.remove('hidden');
    const b = el.getBoundingClientRect();
    const w = Math.min(560, window.innerWidth - 24);
    pop.style.width = `${w}px`;
    pop.style.left = `${Math.max(12, Math.min(b.left, window.innerWidth - w - 12))}px`;
    const below = window.innerHeight - b.bottom - 12;
    pop.style.maxHeight = `${Math.max(below, b.top - 12, 120)}px`;
    if (below >= Math.min(pop.scrollHeight, 240) || below >= b.top) { pop.style.top = `${b.bottom + 4}px`; pop.style.bottom = ''; }
    else { pop.style.top = ''; pop.style.bottom = `${window.innerHeight - b.top + 4}px`; }
  });
  document.addEventListener('mouseout', (e) => {
    const from = fullOf(e.target) || (inPop(e.target) ? pop : null);
    if (!from) return;
    const to = e.relatedTarget;
    if (to && (inPop(to) || fullOf(to) === owner)) return;
    hide();
  });
}
