import {
  computed,
  onBeforeUnmount,
  ref,
  shallowRef,
  watch,
} from 'vue';
import type { Ref } from 'vue';
import type { ConversationLocation } from '@fsd/shared/api';
import {
  attachmentFileKind,
  canAddChatLocation,
  isChatLocation,
  maxChatVideoSeconds,
  planChatFiles,
} from './chat-attachments';
import type {
  ChatFile,
  ChatFileIssue,
} from './chat-attachments';

type PreviewFile = ChatFile & { preview?: string };

export function useChatAttachmentDraft(enabled: Ref<boolean>) {
  const files = shallowRef<PreviewFile[]>([]);
  const tooLong = shallowRef(new Set<string>());
  const fileIssues = shallowRef<ChatFileIssue[]>([]);
  const location = shallowRef<ConversationLocation>();
  const pickingLocation = ref(false);
  const locationIssue = ref<'denied' | 'unavailable'>();
  const hasSelection = computed(() => Boolean(files.value.length || location.value));
  const canAddLocation = computed(() => canAddChatLocation(files.value, Boolean(location.value)));
  let locationRequest: symbol | undefined;

  function addFiles(selected: File[]) {
    if (!enabled.value || !selected.length) {
      return;
    }
    const plan = planChatFiles(files.value.map(item => item.file), Boolean(location.value), selected);
    files.value = [...files.value, ...plan.files.map(item => ({
      ...item,
      id: crypto.randomUUID(),
      preview: item.kind === 'pdf' ? undefined : URL.createObjectURL(item.file),
    }))];
    fileIssues.value = plan.issues;
  }

  function selectFiles(event: Event) {
    const input = event.target as HTMLInputElement;
    addFiles(Array.from(input.files ?? []));
    input.value = '';
  }

  function dragFiles(event: DragEvent) {
    if (event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
      event.dataTransfer.dropEffect = enabled.value ? 'copy' : 'none';
    }
  }

  function dropFiles(event: DragEvent) {
    if (event.dataTransfer?.files.length) {
      event.preventDefault();
      addFiles(Array.from(event.dataTransfer.files));
    }
  }

  function pasteFiles(event: ClipboardEvent) {
    const selected = Array.from(event.clipboardData?.files ?? []).filter(file => attachmentFileKind(file) === 'photo');
    if (selected.length && enabled.value) {
      event.preventDefault();
      addFiles(selected);
    }
  }

  function removeFile(item: PreviewFile) {
    if (item.preview) {
      URL.revokeObjectURL(item.preview);
    }
    files.value = files.value.filter(file => file.id !== item.id);
    tooLong.value = new Set([...tooLong.value].filter(id => id !== item.id));
    fileIssues.value = [];
  }

  function checkDuration(id: string, event: Event) {
    const { duration } = event.target as HTMLVideoElement;
    if (Number.isFinite(duration) && duration > maxChatVideoSeconds) {
      tooLong.value = new Set([...tooLong.value, id]);
    }
  }

  function stopFindingLocation() {
    locationRequest = undefined;
    pickingLocation.value = false;
  }

  function chooseLocation() {
    if (!enabled.value || !canAddLocation.value || pickingLocation.value) {
      return;
    }
    locationIssue.value = undefined;
    if (!navigator.geolocation) {
      locationIssue.value = 'unavailable';
      return;
    }
    const request = locationRequest = Symbol();
    pickingLocation.value = true;
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (locationRequest !== request) {
        return;
      }
      stopFindingLocation();
      if (!enabled.value || !canAddLocation.value) {
        return;
      }
      const point = { latitude: Number(coords.latitude.toFixed(6)), longitude: Number(coords.longitude.toFixed(6)) };
      if (isChatLocation(point)) {
        location.value = point;
      }
      else {
        locationIssue.value = 'unavailable';
      }
    }, (error) => {
      if (locationRequest === request) {
        stopFindingLocation();
        locationIssue.value = error.code === 1 ? 'denied' : 'unavailable';
      }
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 10_000 });
  }

  function removeLocation() {
    location.value = undefined;
    fileIssues.value = [];
  }

  function dismissLocationIssue() {
    locationIssue.value = undefined;
  }

  function clearSelection() {
    stopFindingLocation();
    for (const { preview } of files.value) {
      if (preview) {
        URL.revokeObjectURL(preview);
      }
    }
    files.value = [];
    location.value = undefined;
    locationIssue.value = undefined;
    tooLong.value = new Set();
    fileIssues.value = [];
  }

  watch(enabled, (active) => {
    if (!active) {
      stopFindingLocation();
    }
  }, { flush: 'sync' });
  onBeforeUnmount(clearSelection);

  return {
    files,
    fileIssues,
    location,
    locationIssue,
    pickingLocation,
    hasSelection,
    canAddLocation,
    tooLong,
    selectFiles,
    dragFiles,
    dropFiles,
    pasteFiles,
    checkDuration,
    chooseLocation,
    dismissLocationIssue,
    removeFile,
    removeLocation,
    clearSelection,
  };
}
