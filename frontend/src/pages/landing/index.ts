import { defineAsyncComponent } from 'vue';

export {
  compactLandingViewport,
  isLandingPhone,
} from './model/landing-viewport';

export const LandingPage = defineAsyncComponent(() => import('./ui/LandingPage.vue'));
export const LandingMobilePage = defineAsyncComponent(() => import('./ui/LandingMobilePage.vue'));
export const ReliefLanding = defineAsyncComponent(() => import('./ui/ReliefLanding.vue'));
