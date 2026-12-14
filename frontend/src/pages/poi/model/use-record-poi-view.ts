import {
  onMounted,
  watch,
} from 'vue';
import {
  browserSession,
  identityApi,
} from '@fsd/shared/api';
import { poiViewsApi } from '@fsd/shared/api/poi-views';

const viewDelay = 1000;

export function useRecordPoiView(
  heading: () => HTMLElement | null,
  placeId: () => string | undefined,
  authorId: () => string | undefined,
  viewerId: () => string | null,
) {
  onMounted(() => {
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }
    watch([heading, placeId, authorId, viewerId], ([title, place, author, viewer], _, cleanup) => {
      if (!title || !place || !author || !viewer || author === viewer) {
        return;
      }

      const request = new AbortController();
      const subject = { place, viewer };
      let timer: ReturnType<typeof setTimeout> | undefined;
      let fullyVisible = false;
      let modalOpen = hasModal();
      let recording = false;
      let visibilityRevision = 0;
      let recordedDay: string | undefined;

      function stopTimer() {
        visibilityRevision++;
        clearTimeout(timer);
        timer = undefined;
      }

      function currentView() {
        return !request.signal.aborted && title === heading() && place === placeId()
          && author === authorId() && viewer === viewerId();
      }

      function eligible() {
        return currentView() && fullyVisible && !hasModal()
          && document.visibilityState === 'visible' && document.hasFocus();
      }

      function hasModal() {
        return document.querySelector('dialog:modal') !== null;
      }

      function schedule() {
        const today = new Date().toISOString().slice(0, 10);
        if (eligible() && today !== recordedDay && timer === undefined) {
          timer = setTimeout(() => {
            timer = undefined;
            const queued = observer.takeRecords();
            if (queued.length) {
              stopTimer();
              updateVisibility(queued);
              return;
            }
            if (eligible()) {
              void record(visibilityRevision);
            }
          }, viewDelay);
        }
      }

      async function record(visibility: number) {
        if (recording) {
          return;
        }
        recording = true;
        const revision = browserSession?.revision();
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]);
        try {
          const session = await identityApi.me(signal);
          signal.throwIfAborted();
          if (revision !== browserSession?.revision() || session.id !== subject.viewer || !currentView()) {
            return;
          }
          const day = new Date().toISOString().slice(0, 10);
          if (day === recordedDay) {
            return;
          }
          await poiViewsApi.record(subject.place, session.csrf_token, signal);
          recordedDay = day;
        }
        catch {
          return;
        }
        finally {
          recording = false;
          if (visibility !== visibilityRevision) {
            schedule();
          }
        }
      }

      function updateVisibility(entries: IntersectionObserverEntry[]) {
        for (const entry of entries) {
          fullyVisible = entry.isIntersecting && entry.intersectionRatio >= 1;
          if (!fullyVisible) {
            stopTimer();
          }
        }
        schedule();
      }

      function updateTab() {
        stopTimer();
        schedule();
      }

      const observer = new IntersectionObserver(updateVisibility, { threshold: 1 });
      observer.observe(title);
      const dialogs = new MutationObserver(() => {
        const open = hasModal();
        if (modalOpen !== open) {
          modalOpen = open;
          updateTab();
        }
      });
      dialogs.observe(document.body, { attributeFilter: ['open'], childList: true, subtree: true });
      document.addEventListener('visibilitychange', updateTab);
      window.addEventListener('focus', updateTab);
      window.addEventListener('blur', stopTimer);
      cleanup(() => {
        request.abort();
        observer.disconnect();
        dialogs.disconnect();
        stopTimer();
        document.removeEventListener('visibilitychange', updateTab);
        window.removeEventListener('focus', updateTab);
        window.removeEventListener('blur', stopTimer);
      });
    }, { immediate: true, flush: 'post' });
  });
}
