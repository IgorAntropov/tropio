<script setup lang="ts">
import { computed } from 'vue';
import type { ConversationDetails } from '@fsd/shared/api';
import { UiIcon } from '@fsd/shared/ui/icon';
import { UiAvatar } from '@fsd/shared/ui/kit';
import { pluralCountForm } from '../model/search-presentation';
import ConversationAvatar from './ConversationAvatar.vue';

const props = defineProps<{ data: ConversationDetails; viewerId?: string }>();
const { locale, t } = useI18n();
const conversation = computed(() => props.data.conversation);
const name = computed(() => conversation.value.kind === 'trip'
  ? conversation.value.trip_title || t('chats.openTrip')
  : conversation.value.peer?.display_name || t('chats.personal'));
const presence = computed(() => {
  const online = conversation.value.peer?.is_online;
  return online === undefined ? undefined : online ? 'online' as const : 'offline' as const;
});
const returnTo = computed(() => '/chats/' + conversation.value.id);
const peerUrl = computed(() => {
  const id = conversation.value.peer?.id;
  return id ? { path: '/organizers/' + id, query: { returnTo: returnTo.value } } : undefined;
});
</script>

<template>
  <div class="chat-info-overview">
    <ConversationAvatar :conversation="conversation" :name="name" :presence="presence" />
    <div class="chat-info-name">
      <h3>{{ name }}</h3>
      <p v-if="data.trip">{{ t('chats.participantCount.' + pluralCountForm(data.trip.participants.length, locale), { count: data.trip.participants.length }) }}</p>
      <p v-else>{{ t(presence === 'online' ? 'chats.online' : presence === 'offline' ? 'chats.offline' : 'chats.personal') }}</p>
    </div>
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
    <NuxtLink
      v-else-if="peerUrl"
      class="tk-button chat-info-link"
      :prefetch="false"
      :to="peerUrl"
    >
      {{ t('chats.detailsOpenProfile') }}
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
