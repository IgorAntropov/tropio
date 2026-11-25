<script setup lang="ts">
const { t } = useI18n();
const { app: { baseURL }, public: { appUrl } } = useRuntimeConfig();
const router = useRouter();
function applicationHref(path: string) {
  return appUrl ? new URL(path, appUrl).href : router.resolve(path).href;
}
const destinations = [
  { href: applicationHref('/catalog'), label: 'catalog.search', style: 'finale-catalog' },
  { href: applicationHref('/trips'), label: 'landing.finale.organize', style: 'finale-organize' },
];
const supportEmail = 'help@tru-la-la.ru';
const copyrightStartYear = 2026;
const copyrightYear = useState('landing-copyright-year', () => new Date().getFullYear());
const copyrightYears = computed(() => copyrightYear.value > copyrightStartYear
  ? `${copyrightStartYear}–${copyrightYear.value}`
  : String(copyrightStartYear));
const image = `${baseURL.replace(/\/+$/, '')}/default-trip-cover.webp`;
const section = useTemplateRef('section');
const scene = useTemplateRef('scene');

onMounted(() => {
  copyrightYear.value = new Date().getFullYear();
  const finale = section.value!;
  const frameStyle = scene.value!.style;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let near = true;

  function draw() {
    frame = 0;
    if (!near || reduced.matches) {
      return;
    }
    const { clientHeight: height, clientWidth: width } = document.documentElement;
    const progress = Math.max(0, Math.min(1, (height - finale.getBoundingClientRect().top) / (height * 0.84)));
    const remaining = 1 - progress * progress * (3 - 2 * progress);
    frameStyle.setProperty('--finale-inset', `${(Math.min(76, width * 0.054) * remaining).toFixed(2)}px`);
    frameStyle.setProperty('--finale-round', `${(Math.min(29, width * 0.043) * remaining).toFixed(2)}px`);
    frameStyle.setProperty('--finale-photo-y', `${(-Math.min(height * 0.025, 23) * remaining).toFixed(2)}px`);
  }

  function schedule() {
    if (!frame && near && !reduced.matches) {
      frame = window.requestAnimationFrame(draw);
    }
  }

  const observer = new IntersectionObserver((entries) => {
    near = entries.at(-1)?.isIntersecting ?? near;
    schedule();
  }, { rootMargin: '100% 0px' });
  observer.observe(finale);
  const listeners = new AbortController();
  const { signal } = listeners;
  window.addEventListener('scroll', schedule, { passive: true, signal });
  window.addEventListener('resize', schedule, { signal });
  window.addEventListener('pageshow', schedule, { signal });
  reduced.addEventListener('change', schedule, { signal });
  draw();
  onBeforeUnmount(() => {
    observer.disconnect();
    listeners.abort();
    window.cancelAnimationFrame(frame);
  });
});
</script>

<template>
  <div id="finale-transition" aria-hidden="true" />
  <section id="finale" ref="section" aria-labelledby="finale-title">
    <div ref="scene" class="finale-scene">
      <div aria-hidden="true" class="finale-landscape">
        <img
          alt=""
          decoding="async"
          height="788"
          loading="lazy"
          :src="image"
          width="1400"
        >
      </div>
      <div class="finale-body">
        <div class="finale-copy">
          <h2 id="finale-title">{{ t('landing.finale.title') }}</h2>
          <p>{{ t('landing.finale.description') }}</p>
          <div class="finale-actions">
            <a
              v-for="destination in destinations"
              :key="destination.href"
              aria-describedby="finale-new-tab"
              class="finale-action"
              :class="destination.style"
              :href="destination.href"
              rel="noopener noreferrer"
              target="_blank"
            >{{ t(destination.label) }}<span aria-hidden="true" class="finale-arrow" /></a>
          </div>
          <span id="finale-new-tab" class="tk-sr-only">{{ t('landing.finale.newTab') }}</span>
        </div>
      </div>
    </div>
  </section>
  <footer class="finale-footer">
    <div class="finale-contact">
      <span id="finale-support-label">{{ t('landing.finale.support') }}</span>
      <a
        aria-describedby="finale-support-label"
        class="finale-support"
        :href="`mailto:${supportEmail}`"
      >{{ supportEmail }}</a>
    </div>
    <span class="finale-copyright">{{ t('landing.finale.copyright', { brand: t('productName'), years: copyrightYears }) }}</span>
  </footer>
</template>

<style scoped src="./landing-finale.css"></style>
