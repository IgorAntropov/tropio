function ease(value: number) {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

function mix(start: number, end: number, fraction: number) {
  return start + (end - start) * fraction;
}

export function observeLandingQuestion(story: HTMLElement) {
  const chat = story.querySelector<HTMLElement>('#chat')!;
  const history = chat.querySelector<HTMLElement>('#chat-log')!;
  const source = history.querySelector<HTMLElement>('[data-trip-idea]')!;
  const assistant = story.querySelector<HTMLElement>('#assistant')!;
  const target = assistant.querySelector<HTMLElement>('.assistant-request-text')!;
  const introduction = assistant.querySelector<HTMLElement>('.assistant-intro-copy')!;
  const travelling = story.querySelector<HTMLElement>('#assistant-travelling-question')!;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;

  function setMoving(moving: boolean) {
    if (travelling.hidden === moving) {
      chat.toggleAttribute('data-question-transfer', moving);
      assistant.toggleAttribute('data-question-transfer', moving);
      travelling.hidden = !moving;
    }
  }

  function draw() {
    frame = 0;
    const height = document.documentElement.clientHeight;
    const chatBox = chat.getBoundingClientRect();
    const start = chatBox.top + Math.max(0, chatBox.height - height);
    if (reduced.matches || start >= 0 || chatBox.bottom <= 0) {
      setMoving(false);
      return;
    }
    const end = Math.min(assistant.getBoundingClientRect().top, document.documentElement.scrollHeight - window.scrollY - height);
    const progress = -start / Math.max(1, end - start);
    const from = source.getBoundingClientRect();
    const log = history.getBoundingClientRect();
    const visible = from.top >= log.top - 1 && from.bottom <= log.bottom + 1;
    const moving = visible && progress > 0.002 && progress < 0.998;
    setMoving(moving);
    if (!moving) {
      return;
    }
    const to = target.getBoundingClientRect();
    const fraction = ease((progress - 0.04) / 0.84);
    const sourceStyle = getComputedStyle(source);
    const targetStyle = getComputedStyle(target);
    const interpolate = (key: 'fontSize' | 'fontWeight' | 'lineHeight' | 'letterSpacing') => mix(
      Number.parseFloat(sourceStyle[key]) || 0,
      Number.parseFloat(targetStyle[key]) || 0,
      fraction,
    );
    const width = mix(from.width, to.width, ease((progress - 0.1) / 0.52)) + 0.3;
    const left = mix(from.left, to.left, fraction);
    const top = mix(from.top, to.top, fraction);
    const copy = introduction.getBoundingClientRect();
    const clearance = Math.max(left - copy.right, copy.left - (left + width), top - copy.bottom);
    const paper = ease((progress - 0.82) / 0.09);
    Object.assign(travelling.style, {
      fontFamily: sourceStyle.fontFamily,
      fontWeight: String(Math.round(interpolate('fontWeight'))),
      fontSize: `${interpolate('fontSize')}px`,
      lineHeight: `${interpolate('lineHeight')}px`,
      letterSpacing: `${interpolate('letterSpacing')}px`,
      width: `${width}px`,
      transform: `translate3d(${left}px, ${top}px, 0)`,
      color: fraction < 0.5 ? sourceStyle.color : targetStyle.color,
    });
    travelling.style.setProperty('--question-paper', String(ease(progress / 0.19) * (1 - paper)));
    chat.style.setProperty('--question-leaving', String(1 - ease((progress - 0.23) / 0.65)));
    assistant.style.setProperty('--question-arriving', String(ease((progress - 0.08) / 0.51)));
    assistant.style.setProperty('--question-arriving-paper', String(paper));
    assistant.style.setProperty('--question-heading-clear', String(ease((clearance - 12) / 22)));
  }

  function schedule() {
    if (!frame) {
      frame = window.requestAnimationFrame(draw);
    }
  }

  const listeners = new AbortController();
  const { signal } = listeners;
  window.addEventListener('scroll', schedule, { passive: true, signal });
  history.addEventListener('scroll', schedule, { passive: true, signal });
  window.addEventListener('resize', schedule, { signal });
  window.addEventListener('pageshow', schedule, { signal });
  document.fonts.addEventListener('loadingdone', schedule, { signal });
  reduced.addEventListener('change', schedule, { signal });
  const observer = new ResizeObserver(schedule);
  for (const element of [chat, assistant, history, source, target]) {
    observer.observe(element);
  }
  draw();
  return () => {
    listeners.abort();
    observer.disconnect();
    window.cancelAnimationFrame(frame);
  };
}
