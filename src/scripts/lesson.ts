/** The contents column and the "Mark as complete" button. */
import { $, $$, must } from './dom.ts';
import { getProgress, onProgress, recall, remember, updateProgress } from './storage.ts';

export function startLesson() {
  const root = must('.workspace'), contents = $('.contents');
  if (!contents) return;

  /* ---- a column on large screens, a drawer on small ones ---- */
  const small = matchMedia('(max-width: 960px)');
  const place = () => root.classList.toggle('no-contents', small.matches || recall('contents') === 'hidden');
  small.addEventListener('change', place);
  place();
  const set = (on: boolean) => { root.classList.toggle('no-contents', !on); if (!small.matches) remember('contents', on ? 'shown' : 'hidden'); };
  must('.hide-contents').addEventListener('click', () => set(false));
  must('.show-contents').addEventListener('click', () => set(true));
  contents.addEventListener('click', (e) => { if (small.matches && (e.target as HTMLElement).closest('a')) set(false); });

  /* ---- highlight the section being read ---- */
  const sections = $$<HTMLAnchorElement>('.contents a[href^="#"]').map((link) => ({ link, heading: document.getElementById(link.hash.slice(1))! }));
  const spy = () => {
    const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
    const now = atEnd ? sections.at(-1) : sections.filter((s) => s.heading.getBoundingClientRect().top < 190).at(-1);
    sections.forEach((s) => { if (s === now) s.link.setAttribute('aria-current', 'true'); else s.link.removeAttribute('aria-current'); });
  };
  addEventListener('scroll', spy, { passive: true });
  spy();

  /* ---- completed lessons ---- */
  const button = $<HTMLButtonElement>('.complete');
  const draw = () => {
    const { lessons } = getProgress(), marks = $$('.contents [data-lesson]');
    marks.forEach((m) => {
      const on = m.dataset['lesson']! in lessons;
      m.classList.toggle('right', on);
      m.textContent = on ? '✓' : '';
      m.nextElementSibling!.textContent = on ? 'Completed: ' : '';
    });
    must('.contents .count').textContent = `${marks.filter((m) => m.dataset['lesson']! in lessons).length} of ${marks.length} complete`;
    if (!button) return;
    const on = button.dataset['lesson']! in lessons;
    button.setAttribute('aria-pressed', String(on));
    button.classList.toggle('done', on);
    button.textContent = on ? '✓ Completed' : 'Mark as complete';
    must('.complete-note').textContent = on ? 'Click again to undo.' : '';
    must('.complete-hint').hidden = !on;
  };
  button?.addEventListener('click', () => {
    const slug = button.dataset['lesson']!;
    updateProgress(({ lessons }) => { if (slug in lessons) delete lessons[slug]; else lessons[slug] = true; });
    draw();
  });
  onProgress(draw);
  draw();
}
