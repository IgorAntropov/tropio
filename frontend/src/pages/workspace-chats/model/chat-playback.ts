import {
  inject,
  provide,
} from 'vue';
import type { InjectionKey } from 'vue';
import type { ChatRecordingKind } from './chat-recording';

type Stop = () => void;

function createChatPlayback() {
  let active: Stop | undefined;
  function stop() {
    const previous = active;
    active = undefined;
    previous?.();
  }
  return {
    claim(pause: Stop) {
      if (active !== pause) {
        stop();
        active = pause;
      }
    },
    release(pause: Stop) {
      if (active === pause) {
        active = undefined;
      }
    },
    stop,
  };
}

const key: InjectionKey<ReturnType<typeof createChatPlayback>> = Symbol('chat-playback');

export function provideChatPlayback() {
  const playback = createChatPlayback();
  provide(key, playback);
  return playback;
}

export function useChatPlayback() {
  return inject(key, createChatPlayback, true);
}

export function chatMediaLabel(kind: ChatRecordingKind) {
  return kind === 'voice' ? 'chats.voiceMessage' : 'chats.videoMessage';
}
