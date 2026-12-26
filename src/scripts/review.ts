/** A module review: several claims against one codebase, a clock, and one submission. Everything is saved on the way. */
import { $, $$, must } from './dom.ts';
import type { ReviewProgress } from '../lib/progress.ts';
import { getProgress, onProgress, recall, remember, updateProgress } from './storage.ts';

/** 50:00, or −0:42 when the time is over. */
export function clockText(secondsLeft: number): string {
  const s = Math.abs(Math.trunc(secondsLeft));
  return `${secondsLeft <= -1 ? '−' : ''}${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function startReview(form: HTMLFormElement) {
  const key = form.dataset['key']!, limit = Number(form.dataset['minutes']) * 60, claims = $$('.claim', form);
  const clock = must('.clock'), answered = must('.answered'), submit = must('.submit'), summary = must('.summary');
  const start = must('.start'), question = must<HTMLDetailsElement>('.question');
  const timeUp = must<HTMLDialogElement>('.time-up'), unanswered = must<HTMLDialogElement>('.unanswered');
  const truth = claims.map((c) => c.dataset['answer'] === 'true');
  const box = (claim: HTMLElement) => must<HTMLTextAreaElement>('textarea', claim);

  /** Between two answers, the clock is kept in this browser only: saving it to the account every few seconds would be wasteful. */
  const clockKey = `clock-${key}`;
  const load = (): ReviewProgress | null => {
    const saved = getProgress().modules[key];
    if (saved?.answers.length !== claims.length) return null;
    return { ...saved, seconds: saved.submitted ? saved.seconds : Math.max(saved.seconds ?? 0, Number(recall(clockKey)) || 0) } as ReviewProgress;
  };
  /** Null until the visitor starts. */
  let state = load(), touched = false;
  const save = () => { touched = true; const now = state!; updateProgress((p) => { p.modules[key] = { ...now, ...(now.seconds !== undefined && { seconds: Math.floor(now.seconds) }) }; }); };
  const answers = () => state?.answers.filter((a) => a !== null).length ?? 0;

  /** The box grows with the text. Without a scrollbar while measuring, which would make the text narrower. */
  const fit = (text: HTMLTextAreaElement) => {
    text.style.overflow = 'hidden';
    text.style.height = 'auto';
    text.style.height = `${text.scrollHeight + 2}px`;
    text.style.overflow = '';
  };

  function drawClock() {
    const { seconds, submitted, overtime } = state ?? { seconds: 0 };
    if (seconds === undefined) { clock.textContent = ''; return; }
    const over = seconds >= limit + 1 && (submitted || overtime);
    clock.textContent = submitted ? `Time used ${clockText(seconds)}` : clockText(over ? limit - seconds : Math.max(0, Math.ceil(limit - seconds)));
    clock.classList.toggle('over', !!over);
  }

  function draw() {
    const done = state?.submitted === true;
    start.hidden = !!state;
    form.hidden = !state;
    submit.hidden = !state || done;
    summary.hidden = !done;
    answered.textContent = !state || done ? '' : `${answers()} of ${claims.length} answered`;
    drawClock();
    if (!state) return;
    if (done) {
      must('.score b', summary).textContent = `${state.right} of ${claims.length} right`;
      const over = (state.seconds ?? 0) - limit;
      must('.score span', summary).textContent = state.seconds === undefined ? '' : over >= 1 ? `${clockText(over)} over the time.` : `In ${clockText(state.seconds)}.`;
    }
    claims.forEach((claim, i) => {
      const mine = state!.answers[i] ?? null, text = box(claim), why = state!.explanations[i] ?? '';
      $$<HTMLInputElement>('input', claim).forEach((r) => { r.checked = String(mine) === r.value; });
      if (text.value !== why) text.value = why;
      must('.reply', claim).hidden = done;
      must('.result', claim).hidden = !done;
      const right = mine === truth[i];
      claim.classList.toggle('right', done && right);
      claim.classList.toggle('wrong', done && !right);
      if (!done) { fit(text); return; }
      must('.outcome b', claim).textContent = right ? 'Correct.' : mine === null ? 'No answer.' : 'Wrong.';
      must('.outcome span', claim).textContent = `${mine === null ? '' : mine ? 'You accepted it. ' : 'You rejected it. '}The claim is ${truth[i]}.`;
      const own = must('.mine', claim);
      own.textContent = why.trim() || "You didn't write one.";
      own.classList.toggle('empty', !why.trim());
      must<HTMLDetailsElement>('details', claim).open = !right;
    });
  }

  function finish() {
    const now = state!;
    now.submitted = true;
    now.right = now.answers.filter((a, i) => a === truth[i]).length;
    save();
    draw();
    summary.scrollIntoView({ block: 'nearest' });
  }

  must('.begin').addEventListener('click', () => {
    state = { answers: claims.map(() => null), explanations: claims.map(() => ''), submitted: false, right: 0, seconds: 0 };
    remember(clockKey, '0');
    question.open = false;
    save();
    draw();
  });
  form.addEventListener('input', (e) => {
    const field = e.target as HTMLInputElement | HTMLTextAreaElement, i = claims.indexOf(field.closest<HTMLElement>('.claim')!);
    if (!state || i < 0) return;
    if (field instanceof HTMLTextAreaElement) { state.explanations[i] = field.value; fit(field); }
    else { state.answers[i] = field.value === 'true'; answered.textContent = `${answers()} of ${claims.length} answered`; }
    save();
  });

  /* ---- submitting, with a question first when something is missing ---- */
  const ask = (dialog: HTMLDialogElement) => { must('.so-far', dialog).textContent = `${answers()} of ${claims.length} claims`; dialog.returnValue = ''; dialog.showModal(); };
  form.addEventListener('submit', (e) => { e.preventDefault(); if (answers() < claims.length) ask(unanswered); else finish(); });
  unanswered.addEventListener('close', () => { if (unanswered.returnValue === 'submit') finish(); });
  timeUp.addEventListener('close', () => {
    if (timeUp.returnValue === 'submit') return finish();
    state!.overtime = true; // also when it's closed with Escape
    save();
    drawClock();
  });

  must('.retry').addEventListener('click', () => {
    touched = true;
    state = null;
    question.open = true;
    updateProgress((p) => { delete p.modules[key]; });
    draw();
  });

  /* ---- the clock runs only while the page is in view, so closing the tab or the laptop pauses it ---- */
  let last = performance.now(), kept = 0, told = false;
  const keep = () => { if (state && !state.submitted) remember(clockKey, String(Math.floor(state.seconds ?? 0))); };
  setInterval(() => {
    const now = performance.now(), passed = Math.min(now - last, 2000) / 1000;
    last = now;
    if (!state || state.submitted || document.hidden || $('dialog[open]')) return;
    state.seconds = (state.seconds ?? 0) + passed;
    if (now - kept > 5000) { kept = now; keep(); }
    drawClock();
    if (state.seconds < limit) told = false;
    else if (!state.overtime && !told) { told = true; ask(timeUp); } // the window closes a moment before its "close" event arrives, so don't rely on overtime alone
  }, 250);
  addEventListener('pagehide', keep);
  document.addEventListener('visibilitychange', () => { if (document.hidden) keep(); });

  // Answers from another device appear, unless the visitor is already answering here.
  onProgress(() => { if (!touched) { state = load(); draw(); } });
  addEventListener('resize', () => { if (state && !state.submitted) claims.forEach((c) => fit(box(c))); });
  question.open = !state;
  draw();
}

/** A deep dive gives every answer away, so it warns anyone who hasn't submitted the review. */
export function startSpoilerNotice(notice: HTMLElement) {
  const draw = () => { notice.hidden = getProgress().modules[notice.dataset['key']!]?.submitted === true; };
  onProgress(draw);
  draw();
}
