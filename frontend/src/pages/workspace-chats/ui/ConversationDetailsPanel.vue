<script setup lang="ts">
import {
  computed,
  shallowRef,
  watch,
} from 'vue';
import { TravelerRating } from '@fsd/entities/traveler';
import type {
  ConversationDetails,
  PublicProfileOverview,
} from '@fsd/shared/api';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiAvatar,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { pluralCountForm } from '../model/search-presentation';
import ConversationAvatar from './ConversationAvatar.vue';

const props = defineProps<{ data: ConversationDetails; viewerId?: string }>();
const { locale, t } = useI18n();
const conversation = computed(() => props.data.conversation);
const peer = computed(() => conversation.value.peer);
const name = computed(() => conversation.value.kind === 'trip'
  ? conversation.value.trip_title || t('chats.openTrip')
  : peer.value?.display_name || t('chats.personal'));
const presence = computed(() => {
  const online = peer.value?.is_online;
  return online === undefined ? undefined : online ? 'online' as const : 'offline' as const;
});
const returnTo = computed(() => '/chats/' + conversation.value.id);
const peerUrl = computed(() => {
  const id = peer.value?.id;
  return id ? { path: '/organizers/' + id, query: { returnTo: returnTo.value } } : undefined;
});
const rating = shallowRef<PublicProfileOverview['rating'] | null>();

watch(() => peer.value?.id, (id, _, onCleanup) => {
  rating.value = undefined;
  if (!id) {
    return;
  }
  const request = new AbortController();
  onCleanup(() => request.abort());
  void $fetch<PublicProfileOverview>('/api/v1/users/' + encodeURIComponent(id) + '/overview', {
    cache: 'no-store',
    credentials: 'omit',
    retry: 0,
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]),
  }).then((profile) => {
    if (!request.signal.aborted) {
      rating.value = profile.rating;
    }
  }, () => {
    if (!request.signal.aborted) {
      rating.value = null;
    }
  });
}, { immediate: true });
</script>

<template>
  <div class="chat-info-overview">
    <NuxtLink
      v-if="peerUrl"
      class="chat-info-profile"
      :prefetch="false"
      :to="peerUrl"
    >
      <ConversationAvatar
        aria-hidden="true"
        :conversation="conversation"
        :name="name"
        :presence="presence"
      />
      <div class="chat-info-name">
        <h3>{{ name }}</h3>
        <TravelerRating
          v-if="rating"
          compact
          hide-votes
          :rating="rating"
        />
        <UiSkeleton v-else-if="rating === undefined" class="chat-info-rating-placeholder" />
        <span v-if="presence" class="tk-sr-only">{{ t('profileOverview.presence.' + presence) }}</span>
      </div>
    </NuxtLink>
    <template v-else>
      <ConversationAvatar :conversation="conversation" :name="name" :presence="presence" />
      <div class="chat-info-name">
        <h3>{{ name }}</h3>
        <p v-if="data.trip">{{ t('chats.participantCount.' + pluralCountForm(data.trip.participants.length, locale), { count: data.trip.participants.length }) }}</p>
      </div>
    </template>
    <div v-if="conversation.can_send === false" class="chat-info-mode">
      <UiIcon name="lock" />{{ t('chats.readOnly') }}
    </div>
    <NuxtLink
      v-if="data.trip?.catalog_available && conversation.trip_id"
      class="tk-button chat-info-link"
      :prefetch="false"
      :to="'/catalog/' + conversation.trip_id"
    >
      {{ t('chats.detailsOpenTrip') }}
    </NuxtLink>
  </div>
  <section v-if="data.trip" aria-labelledby="chat-roster-title" class="chat-info-roster">
    <h3 id="chat-roster-title">{{ t(data.trip.roster_kind === 'final' ? 'chats.finalRoster' : 'chats.currentRoster') }}</h3>
    <ul class="chat-info-members">
      <li v-for="row in data.trip.participants" :key="row.user_id">
        <UiAvatar aria-hidden="true" :name="row.identity?.display_name || t('chats.traveler')" :src="row.identity?.avatar?.url" />
        <div>
          <NuxtLink
            v-if="row.identity"
            :prefetch="false"
            :to="{ path: row.user_id === viewerId ? '/profile' : '/organizers/' + row.user_id, query: { returnTo } }"
          >{{ row.identity.display_name }}</NuxtLink>
          <strong v-else>{{ t('chats.traveler') }}</strong>
          <p>{{ t(row.role === 'organizer' ? 'chats.organizerRole' : 'chats.participantRole') }}</p>
        </div>
      </li>
    </ul>
  </section>
</template>
