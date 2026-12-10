<script setup lang="ts">
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiAvatar,
  UiButton,
  UiTextField,
} from '@fsd/shared/ui/kit';
import travelerAvatar from './assets/feed-anya.webp';
import hostAvatar from './assets/feed-ilya.webp';

type Actor = 'host' | 'traveler';

interface ChatMessage {
  id: number;
  author: Actor | 'guest';
  text: string;
  time: string;
  dateTime: string;
  status?: 'sending' | 'sent';
}

const props = defineProps<{ role: string; confirmed: boolean; firstStop: string }>();
const emit = defineEmits<{ openAsOrganizer: [] }>();
const { t, locale } = useI18n();
const { app: { baseURL } } = useRuntimeConfig();
const roomTitle = useTemplateRef('roomTitle');
const log = useTemplateRef('log');
const composer = useTemplateRef('composer');
const ready = ref(false);
const touched = ref(false);
const edited = ref(false);
const actor = computed<Actor>(() => props.role === 'organizer' ? 'host' : 'traveler');
const canChat = computed(() => props.role === 'organizer' || (props.role === 'traveler' && props.confirmed));
const drafts = reactive<Record<Actor, string>>({ host: '', traveler: '' });
const draft = computed({
  get: () => drafts[actor.value],
  set: (value: string) => {
    drafts[actor.value] = value;
  },
});
const people = {
  host: { name: 'landing.feed.hostName', avatar: hostAvatar, presence: 'online' },
  traveler: { name: 'landing.together.applicant', avatar: travelerAvatar, presence: 'online' },
  guest: { name: 'landing.feed.mishaName', avatar: undefined, presence: 'offline' },
} as const;
const messages = ref<ChatMessage[]>([]);
const deliveries = new Set<number>();
const trimmedDraft = computed(() => draft.value.trim());
const clock = computed(() => new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tomsk' }));

function timestamp(date: Date) {
  return { time: clock.value.format(date), dateTime: date.toISOString() };
}

function scrollToLatest() {
  if (log.value) {
    log.value.scrollTop = log.value.scrollHeight;
  }
}

watch([actor, canChat], () => {
  edited.value = false;
  touched.value = false;
  scrollToLatest();
}, { flush: 'post' });

onMounted(() => {
  const openedAt = Date.now();
  messages.value = [
    {
      id: 1,
      author: 'host',
      text: t('reliefChat.meetup'),
      ...timestamp(new Date(openedAt - 300_000)),
    },
    {
      id: 2,
      author: 'guest',
      text: t('reliefChat.meetingQuestion'),
      ...timestamp(new Date(openedAt - 180_000)),
    },
  ];
  ready.value = true;
});
onBeforeUnmount(() => deliveries.forEach(timer => window.clearTimeout(timer)));

async function openAsOrganizer() {
  emit('openAsOrganizer');
  await nextTick();
  roomTitle.value?.focus({ preventScroll: true });
}

async function send() {
  if (!ready.value || !canChat.value || !trimmedDraft.value) {
    return;
  }
  const field = composer.value?.querySelector('textarea');
  const keepFocus = document.activeElement === field || !window.matchMedia('(pointer: coarse)').matches;
  const message = reactive<ChatMessage>({
    id: messages.value.length + 1,
    author: actor.value,
    text: trimmedDraft.value,
    ...timestamp(new Date()),
    status: 'sending',
  });
  messages.value.push(message);
  const timer = window.setTimeout(() => {
    message.status = 'sent';
    deliveries.delete(timer);
  }, 420);
  deliveries.add(timer);
  draft.value = '';
  edited.value = false;
  touched.value = false;
  await nextTick();
  if (keepFocus) {
    field?.focus({ preventScroll: true });
  }
  scrollToLatest();
}

function sendOnEnter(event: KeyboardEvent) {
  const composing = event.isComposing || event.keyCode === 229;
  if (!(event.target instanceof HTMLTextAreaElement) || event.shiftKey || composing || window.matchMedia('(pointer: coarse)').matches) {
    return;
  }
  event.preventDefault();
  void send();
}
</script>

<template>
  <div class="relief-messenger">
    <header class="relief-chat-intro">
      <h2 id="relief-chat-title">{{ t('reliefChat.title') }}</h2>
      <p>{{ t('reliefChat.intro') }}</p>
      <figure class="relief-chat-terrain">
        <img
          alt=""
          decoding="async"
          height="1024"
          loading="lazy"
          :src="baseURL + 'landing/relief/terrain.webp'"
          width="1536"
        >
        <figcaption><UiIcon name="route" /> {{ t('reliefRoles.route') }}</figcaption>
      </figure>
    </header>

    <article aria-labelledby="relief-chat-room" class="relief-chat-panel">
      <header class="relief-chat-header">
        <div class="relief-chat-room-icon"><UiIcon name="chat" /></div>
        <div>
          <h3 id="relief-chat-room" ref="roomTitle" tabindex="-1">{{ t('landing.assistant.trip') }}</h3>
          <p v-if="canChat">{{ t(actor === 'host' ? 'reliefChat.organizer' : 'reliefChat.participant') }}</p>
        </div>
      </header>

      <template v-if="canChat">
        <div
          :aria-label="t('reliefChat.stopLabel')"
          aria-live="polite"
          class="relief-chat-stop"
          role="group"
        >
          <UiIcon name="mapPin" />
          <div><span>{{ t('reliefChat.firstStop') }}</span><span>{{ firstStop }}</span></div>
        </div>

        <div
          ref="log"
          :aria-label="t('landing.chat.messages')"
          aria-live="polite"
          aria-relevant="additions text"
          class="relief-chat-log"
          role="log"
          tabindex="0"
        >
          <div
            v-for="message in messages"
            :key="message.id"
            class="relief-chat-entry"
            :data-own="message.author === actor || undefined"
          >
            <UiAvatar
              v-if="message.author !== actor"
              :name="t(people[message.author].name)"
              :presence="people[message.author].presence"
              :src="people[message.author].avatar"
            />
            <div class="relief-chat-bubble">
              <strong :aria-hidden="message.author !== actor || undefined">{{ message.author === actor ? t('relief.self') : t(people[message.author].name) }}</strong>
              <p>{{ message.text }}</p>
              <div class="relief-chat-message-meta">
                <time :datetime="message.dateTime">{{ message.time }}</time>
                <span v-if="message.author === actor && message.status">{{ t(message.status === 'sending' ? 'landing.chat.sending' : 'landing.chat.sent') }}</span>
              </div>
            </div>
          </div>
        </div>

        <form
          ref="composer"
          class="relief-chat-compose"
          novalidate
          @keydown.enter="sendOnEnter"
          @submit.prevent="send"
        >
          <UiTextField
            v-model="draft"
            autocomplete="off"
            :disabled="!ready"
            :error="touched && edited && !trimmedDraft ? t('landing.chat.empty') : undefined"
            :label="t('reliefChat.placeholder')"
            :max-rows="3"
            :maxlength="500"
            :rows="1"
            @blur="touched = true"
            @input="edited = true"
          />
          <UiButton
            :aria-label="t('landing.chat.send')"
            :disabled="!ready || !trimmedDraft"
            icon-only
            type="submit"
          >
            <UiIcon name="paperPlane" />
          </UiButton>
        </form>
      </template>

      <div v-else class="relief-chat-locked">
        <UiIcon name="lock" />
        <h4>{{ t(role === 'company' ? 'reliefChat.draftTitle' : 'reliefChat.closedTitle') }}</h4>
        <p>{{ t(role === 'company' ? 'reliefChat.draft' : 'reliefChat.closed') }}</p>
        <UiButton :disabled="!ready" variant="secondary" @click="openAsOrganizer">{{ t('reliefChat.openAsOrganizer') }}</UiButton>
      </div>
    </article>
  </div>
  <div class="relief-chat-links">
    <a class="tk-text-link" href="#roles">{{ t('reliefChat.back') }}</a>
    <a class="tk-text-link" href="#tasks">{{ t('reliefTasks.open') }}</a>
  </div>
</template>

<style scoped src="@fsd/pages/landing/ui/relief-chat.css"></style>
