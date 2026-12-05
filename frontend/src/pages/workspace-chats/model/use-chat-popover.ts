import {
  nextTick,
  onBeforeUnmount,
  ref,
} from 'vue';
import type { Ref } from 'vue';

type Point = { x: number; y: number };

export function useChatPopover(
  panel: Ref<HTMLElement | undefined>,
  trigger: Ref<HTMLElement | undefined>,
  preferAbove = false,
  alignStartWithin?: Readonly<Ref<HTMLElement | undefined>>,
) {
  const open = ref(false);
  let point: Point | undefined;

  function position() {
    const element = panel.value;
    const origin = trigger.value?.getBoundingClientRect();
    if (!element || !origin || !open.value) {
      return;
    }
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const viewportWidth = viewport?.width ?? window.innerWidth;
    const viewportHeight = viewport?.height ?? window.innerHeight;
    element.style.maxBlockSize = Math.max(0, viewportHeight - 16) + 'px';
    const { width, height } = element.getBoundingClientRect();
    const minX = left + 8;
    const maxX = left + viewportWidth - width - 8;
    const boundary = alignStartWithin?.value?.getBoundingClientRect();
    const alignStart = boundary && origin.left >= Math.max(minX, boundary.left)
      && origin.left <= Math.min(maxX, boundary.right - width);
    const x = point?.x ?? (alignStart ? origin.left : origin.right - width);
    const below = (point?.y ?? origin.bottom) + 8;
    const above = (point?.y ?? origin.top) - height - 8;
    const maxY = top + viewportHeight - height - 8;
    const y = preferAbove || below > maxY ? above : below;
    element.style.left = Math.max(minX, Math.min(x, maxX)) + 'px';
    element.style.top = Math.max(top + 8, Math.min(y, maxY)) + 'px';
  }

  function dismiss(restoreFocus = false) {
    if (panel.value?.matches(':popover-open')) {
      panel.value.hidePopover();
    }
    open.value = false;
    if (restoreFocus) {
      trigger.value?.focus({ preventScroll: true });
    }
  }

  async function show(anchor?: Point, focus = true) {
    const element = panel.value;
    if (!element) {
      return;
    }
    point = anchor;
    if (!element.matches(':popover-open')) {
      element.showPopover();
    }
    open.value = true;
    position();
    await nextTick();
    position();
    if (focus && open.value) {
      element.querySelector<HTMLElement>('[autofocus], button:not([disabled]), input')?.focus({ preventScroll: true });
    }
  }

  function onToggle() {
    open.value = Boolean(panel.value?.matches(':popover-open'));
    if (open.value) {
      window.visualViewport?.addEventListener('resize', position);
      window.visualViewport?.addEventListener('scroll', position);
      window.addEventListener('resize', position);
    }
    else {
      clearListeners();
    }
  }

  function clearListeners() {
    window.visualViewport?.removeEventListener('resize', position);
    window.visualViewport?.removeEventListener('scroll', position);
    window.removeEventListener('resize', position);
  }

  function onEscape(event: KeyboardEvent) {
    if (open.value) {
      event.preventDefault();
      event.stopPropagation();
      dismiss(true);
    }
  }

  onBeforeUnmount(() => {
    dismiss();
    clearListeners();
  });

  return {
    open,
    show,
    dismiss,
    position,
    onToggle,
    onEscape,
  };
}
