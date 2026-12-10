<script setup lang="ts">
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiBrandLogo,
  UiButton,
} from '@fsd/shared/ui/kit';
import '@fsd/shared/ui/kit/kit.css';
import { weekendFirstVisit } from '../model/landing-weekend';
import type { WeekendInterest } from '../model/landing-weekend';
import type {
  DemoApplication,
  DemoPlan,
} from '../model/relief-demo-plan';
import ReliefAwardsDemo from './ReliefAwardsDemo.vue';
import ReliefChatDemo from './ReliefChatDemo.vue';
import ReliefRolesDemo from './ReliefRolesDemo.vue';
import ReliefTasksDemo from './ReliefTasksDemo.vue';
import ReliefTrulyaDemo from './ReliefTrulyaDemo.vue';

const { t } = useI18n();
const { app: { baseURL }, public: { appUrl } } = useRuntimeConfig();
const router = useRouter();
const routeUrl = (path: string) => appUrl ? new URL(path, appUrl).href : router.resolve(path).href;
const copyrightYear = useState('landing-copyright-year', () => new Date().getFullYear());
const copyrightYears = computed(() => copyrightYear.value > 2026 ? `2026–${copyrightYear.value}` : '2026');
const entered = ref(false);
const ready = ref(false);
const planner = useTemplateRef('planner');
const demo = useTemplateRef('demo');
const selectedPlan = shallowRef<DemoPlan | null>(null);
const selectedRole = ref('traveler');
const application = ref<DemoApplication>('idle');
const activity = ref<WeekendInterest>('nature');
const firstStop = computed(() => t(`landing.assistant.places.${weekendFirstVisit[activity.value].place}.name`));

watch(() => selectedPlan.value?.interest, (interest) => {
  activity.value = interest ?? 'nature';
});

function demoScrollBehavior() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
}

let restoreScrollBehavior: (() => void) | undefined;

onMounted(() => {
  copyrightYear.value = new Date().getFullYear();
  ready.value = true;
  const original = router.options.scrollBehavior;
  const scroll: NonNullable<typeof original> = (to, from, savedPosition) => {
    if (entered.value && !savedPosition && to.path === from.path && to.hash === '#demo') {
      return { el: to.hash, behavior: demoScrollBehavior() };
    }
    return original?.(to, from, savedPosition);
  };
  router.options.scrollBehavior = scroll;
  restoreScrollBehavior = () => {
    if (router.options.scrollBehavior === scroll) {
      router.options.scrollBehavior = original;
    }
  };
});

onBeforeUnmount(() => restoreScrollBehavior?.());

async function enterDemo() {
  entered.value = true;
  if (router.currentRoute.value.hash === '#demo') {
    demo.value?.scrollIntoView({ block: 'start', behavior: demoScrollBehavior() });
  }
  else {
    await router.push({ hash: '#demo' });
  }
  demo.value?.focus({ preventScroll: true });
  planner.value?.start();
}
</script>

<template>
  <div id="top" class="relief-landing" data-theme="dark">
    <a class="relief-skip tk-text-link" href="#demo">{{ t('relief.skip') }}</a>
    <main>
      <section
        aria-labelledby="relief-title"
        class="relief-hero"
        :data-entered="entered || undefined"
      >
        <picture aria-hidden="true" class="relief-art">
          <source media="(max-width: 700px)" :srcset="baseURL + 'landing/relief/terrain-mobile.webp'">
          <img
            alt=""
            fetchpriority="high"
            height="1024"
            :src="baseURL + 'landing/relief/terrain.webp'"
            width="1536"
          >
        </picture>
        <header class="relief-header relief-width">
          <a class="relief-brand" href="#top"><UiBrandLogo :alt="t('productName')" :height="41" :src="baseURL + 'landing/relief/trulala-logo.svg'" /></a>
          <nav :aria-label="t('relief.navigation')" class="relief-nav">
            <a class="tk-text-link" :href="routeUrl('/catalog')">{{ t('relief.catalog') }}</a>
            <a class="tk-button relief-signin" :href="routeUrl('/login')">{{ t('identity.login.submit') }} <UiIcon class="relief-arrow-up" name="arrowLeft" /></a>
          </nav>
        </header>
        <div class="relief-hero-inner relief-width">
          <div class="relief-hero-copy">
            <h1 id="relief-title">{{ t('relief.heroTitleStart') }}<br>{{ t('relief.heroTitleEnd') }}</h1>
            <p>{{ t('relief.heroText') }}</p>
            <UiButton
              class="relief-hero-action"
              :disabled="!ready"
              size="lg"
              variant="primary"
              @click="enterDemo"
            >
              {{ t('relief.try') }}
              <template #trailing><UiIcon class="relief-arrow-down" name="arrowLeft" /></template>
            </UiButton>
          </div>
          <div class="relief-hero-route">
            <UiIcon name="route" />
            <p><strong>{{ t('relief.ribbon') }}</strong><span>{{ t('relief.ribbonDays') }}</span></p>
          </div>
        </div>
      </section>

      <section
        id="demo"
        ref="demo"
        aria-labelledby="trulya-title"
        class="relief-demo-wrap relief-width"
        tabindex="-1"
      >
        <ReliefTrulyaDemo ref="planner" @choose="selectedPlan = $event" />
      </section>

      <section
        id="roles"
        aria-labelledby="relief-roles-title"
        class="relief-roles-wrap relief-width"
        tabindex="-1"
      >
        <ReliefRolesDemo
          v-model:activity="activity"
          v-model:application="application"
          v-model:role="selectedRole"
          :assistant-plan="selectedPlan"
        />
      </section>

      <section
        id="chat"
        aria-labelledby="relief-chat-title"
        class="relief-chat-wrap relief-width"
        tabindex="-1"
      >
        <ReliefChatDemo
          :confirmed="application === 'accepted'"
          :first-stop="firstStop"
          :role="selectedRole"
          @open-as-organizer="selectedRole = 'organizer'"
        />
      </section>

      <section
        id="tasks"
        aria-labelledby="relief-tasks-title"
        class="relief-tasks-wrap relief-width"
        tabindex="-1"
      >
        <ReliefTasksDemo :first-stop="firstStop" />
      </section>

      <section
        id="achievements"
        aria-labelledby="relief-album-title"
        class="relief-album-wrap relief-width"
        tabindex="-1"
      >
        <ReliefAwardsDemo />
      </section>
    </main>
    <footer class="relief-footer relief-width">
      <nav :aria-label="t('relief.footerNavigation')">
        <a class="tk-text-link" href="#top">{{ t('relief.back') }}</a>
        <a class="tk-text-link" href="?story=tomsk#days">{{ t('relief.walk') }}</a>
        <a class="tk-text-link" :href="routeUrl('/trips')">{{ t('landing.finale.organize') }}</a>
      </nav>
      <div>
        <a class="tk-text-link" href="mailto:help@tru-la-la.ru">{{ t('relief.support') }}</a>
        <span>{{ t('landing.finale.copyright', { brand: t('productName'), years: copyrightYears }) }}</span>
      </div>
    </footer>
  </div>
</template>

<style scoped src="./relief-landing.css"></style>
