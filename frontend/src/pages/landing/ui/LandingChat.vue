<script setup lang="ts">
import {
  UiAvatar,
  UiButton,
} from '@fsd/shared/ui/kit';
import { landingDays } from '../model/landing-days';
import authorAvatar from './assets/feed-anya.webp';
import hostAvatar from './assets/feed-ilya.webp';

interface Reply {
  text: string;
  time: number;
  status: 'pending' | 'sent';
}

const props = defineProps<{ dayIndex: number }>();
const { t, locale } = useI18n();
const day = computed(() => landingDays[props.dayIndex]!);
const openedAt = Date.now();
const participants = [
  {
    name: 'landing.feed.hostName',
    avatar: hostAvatar,
    time: openedAt - 180_000,
    message: 'landing.chat.congratulations',
    presence: undefined,
  },
  {
    name: 'landing.together.applicant',
    avatar: authorAvatar,
    time: openedAt - 60_000,
    message: 'landing.chat.invitation',
    presence: 'online',
  },
] as const;
const field = useTemplateRef<HTMLTextAreaElement>('field');
const log = useTemplateRef<HTMLDivElement>('log');
const replies = ref<Reply[]>([]);
const draft = ref('');
const trimmedDraft = computed(() => draft.value.trim());
const invalid = ref(false);
const interactive = ref(false);
const deliveries = new Set<number>();
let edited = false;

function resizeField() {
  const element = field.value;
  if (element) {
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight + element.offsetHeight - element.clientHeight}px`;
  }
}

function updateDraft(event: Event) {
  draft.value = (event.currentTarget as HTMLTextAreaElement).value;
  edited = true;
  if (trimmedDraft.value) {
    invalid.value = false;
  }
  resizeField();
}

function validate() {
  invalid.value = edited && !trimmedDraft.value;
}

async function send() {
  if (!interactive.value || !trimmedDraft.value) {
    return;
  }
  const reply = reactive<Reply>({ text: trimmedDraft.value, time: Date.now(), status: 'pending' });
  replies.value.push(reply);
  const timer = window.setTimeout(() => {
    reply.status = 'sent';
    deliveries.delete(timer);
  }, 700);
  deliveries.add(timer);
  draft.value = '';
  edited = false;
  invalid.value = false;
  await nextTick();
  resizeField();
  field.value?.focus({ preventScroll: true });
  if (log.value) {
    log.value.scrollTop = log.value.scrollHeight;
  }
}

function handleEnter(event: KeyboardEvent) {
  if (!event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    void send();
  }
}

onMounted(() => {
  interactive.value = true;
});
onBeforeUnmount(() => {
  for (const timer of deliveries) {
    window.clearTimeout(timer);
  }
});
</script>

<template>
  <section id="chat" aria-labelledby="chat-title">
    <div class="chat-layout">
      <header class="chat-intro">
        <h2 id="chat-title">{{ t('workspace.chats') }}</h2>
        <p>{{ t('landing.chat.hint') }}</p>
      </header>
      <article aria-labelledby="chat-trip-title" class="chat-panel">
        <header class="chat-room-header">
          <div id="chat-map-slot"><slot /></div>
          <div class="chat-header-copy">
            <p>{{ t('landing.chat.room') }}</p>
            <h3 id="chat-trip-title">{{ t('landing.days.trip') }}</h3>
            <p class="chat-itinerary">
              <span id="chat-day-number">{{ t('landing.days.tab', { number: dayIndex + 1 }) }}</span>
              <span aria-hidden="true"> · </span>
              <span id="chat-day-name">{{ t(day.titleKey) }}</span>
            </p>
          </div>
        </header>
        <div
          id="chat-log"
          ref="log"
          :aria-label="t('landing.chat.messages')"
          aria-live="polite"
          aria-relevant="additions text"
          role="log"
          tabindex="0"
        >
          <template v-for="(participant, index) in participants" :key="participant.name">
            <div v-if="index === 1" class="chat-unread">{{ t('landing.chat.unread') }}</div>
            <div class="chat-entry">
              <UiAvatar
                class="chat-avatar"
                :name="t(participant.name)"
                :presence="participant.presence"
                :src="participant.avatar"
              />
              <div class="chat-bubble">
                <div class="chat-byline">
                  <strong>{{ t(participant.name) }}</strong>
                  <NuxtTime
                    :datetime="participant.time"
                    hour="2-digit"
                    :locale="locale"
                    minute="2-digit"
                  />
                </div>
                <p class="chat-body" :data-trip-idea="participant.message === 'landing.chat.invitation' ? '' : undefined">{{ t(participant.message) }}</p>
              </div>
            </div>
          </template>
          <div
            v-for="(reply, index) in replies"
            :key="index"
            class="chat-entry chat-own"
            :data-status="reply.status"
          >
            <div class="chat-bubble">
              <span class="chat-sr">{{ t('landing.chat.yourMessage') }}</span>
              <p class="chat-body">{{ reply.text }}</p>
              <div class="chat-out-meta">
                <NuxtTime
                  :datetime="reply.time"
                  hour="2-digit"
                  :locale="locale"
                  minute="2-digit"
                />
                <span class="chat-delivery">{{ t(reply.status === 'pending' ? 'landing.chat.sending' : 'landing.chat.sent') }}</span>
              </div>
            </div>
          </div>
        </div>
        <form id="chat-compose" novalidate @submit.prevent="send">
          <div class="chat-field">
            <textarea
              id="chat-message"
              ref="field"
              :aria-describedby="invalid ? 'chat-error' : undefined"
              :aria-invalid="invalid || undefined"
              autocomplete="off"
              :disabled="!interactive"
              enterkeyhint="send"
              name="message"
              placeholder=" "
              required
              rows="1"
              :value="draft"
              @blur="validate"
              @input="updateDraft"
              @keydown.enter="handleEnter"
            />
            <label for="chat-message">{{ t('landing.chat.yourMessage') }}</label>
          </div>
          <UiButton
            id="chat-send"
            :aria-label="t('landing.chat.send')"
            :disabled="!interactive || !trimmedDraft"
            icon-only
            :title="t('landing.chat.send')"
            type="submit"
          >
            <svg
              aria-hidden="true"
              fill="none"
              height="21"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="1.7"
              viewBox="0 0 24 24"
              width="21"
            >
              <path d="m4 5 16 7-16 7 2.1-6.2L14 12l-7.9-.8L4 5Z" />
            </svg>
          </UiButton>
          <p v-if="invalid" id="chat-error" role="alert">{{ t('landing.chat.empty') }}</p>
        </form>
      </article>
    </div>
  </section>
</template>

<style scoped src="./landing-chat.css"></style>
