import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
} from 'vue';
import type { Ref } from 'vue';
import {
  editorApi,
  identityApi,
  readFailureStatus,
} from '@fsd/shared/api';
import type {
  CreatePoiRequest,
  PoiDuplicateCheck,
  Position,
} from '@fsd/shared/api';
import { poiPublicationsApi } from '@fsd/shared/api/poi-publications';
import type { PoiPublication } from '@fsd/shared/api/poi-publications';
import { positionChanged } from './author-publication';

type Media = PoiPublication['draft']['media'][number];
type Review = {
  check: PoiDuplicateCheck;
  command: 'create' | 'submit';
  moved: boolean;
};
type DraftFields = Omit<CreatePoiRequest, 'visibility' | 'scope_trip_id' | 'duplicate_confirmation'>;

function errorCode(error: unknown) {
  return typeof error === 'object' && error && 'code' in error ? error.code : undefined;
}

function errorMessage(error: unknown) {
  const status = readFailureStatus(error);
  if (errorCode(error) === 'POI_DUPLICATE_CONFIRMATION_REQUIRED') {
    return 'Список похожих мест изменился. Проверь совпадения ещё раз.';
  }
  if (status === 409) {
    return 'Место уже обновилось. Открой актуальную версию перед сохранением.';
  }
  if (status === 401) {
    return 'Сессия закончилась. Войди снова, чтобы продолжить.';
  }
  if (status === 404) {
    return 'Место недоступно.';
  }
  if (status === 400 || status === 422) {
    return 'Проверь данные карточки и попробуй снова.';
  }
  return 'Не удалось сохранить действие. Попробуй ещё раз.';
}

export function useAuthorPoiForm(
  initialId: string | undefined,
  position: Ref<Position | undefined>,
  saved: (item: PoiPublication) => void,
) {
  const record = shallowRef<PoiPublication>();
  const id = ref(initialId);
  const name = ref('');
  const categoryId = ref('');
  const description = ref('');
  const photos = shallowRef<Media[]>([]);
  const pending = ref(!!initialId);
  const busy = ref(false);
  const issue = ref('');
  const message = ref('');
  const conflict = ref(false);
  const review = shallowRef<Review>();
  let active: AbortController | undefined;
  let disposed = false;
  let createAttempt: { fields: string; check: PoiDuplicateCheck; reason?: string } | undefined;
  const keys = new Map<string, { payload: string; key: string }>();

  const input = computed(() => {
    const currentPosition = position.value;
    const label = name.value.trim();
    const details = description.value.trim();
    if (!currentPosition || !label || [...label].length > 120 || !categoryId.value || [...details].length > 4000) {
      return;
    }
    return {
      category_id: categoryId.value,
      name: label,
      description: details || null,
      position: currentPosition,
    };
  });

  const changed = computed(() => {
    const current = input.value;
    const baseline = record.value?.draft;
    return !!current && (!baseline
      || current.category_id !== baseline.category_id
      || current.name !== baseline.name
      || current.description !== baseline.description
      || positionChanged(current.position, baseline.position)
      || photos.value.length !== baseline.media.length
      || photos.value.some((photo, index) => photo.media_id !== baseline.media[index]?.media_id));
  });

  function key(operation: string, payload: unknown) {
    const serialized = JSON.stringify(payload);
    const previous = keys.get(operation);
    if (previous?.payload === serialized) {
      return previous.key;
    }
    const next = crypto.randomUUID();
    keys.set(operation, { payload: serialized, key: next });
    return next;
  }

  function accept(item: PoiPublication, preserveFeedback = true) {
    const feedback = preserveFeedback && record.value?.poi_id === item.poi_id ? record.value.moderation_feedback : undefined;
    id.value = item.poi_id;
    record.value = !item.moderation_feedback && feedback ? { ...item, moderation_feedback: feedback } : item;
    name.value = item.draft.name;
    categoryId.value = item.draft.category_id;
    description.value = item.draft.description ?? '';
    photos.value = [...item.draft.media, ...(item.unattached_media ?? [])];
    position.value = { ...item.draft.position };
    saved(record.value);
  }

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (active || disposed) {
      return;
    }
    const request = new AbortController();
    active = request;
    busy.value = true;
    issue.value = '';
    message.value = '';
    try {
      await action(request.signal);
    }
    catch (error) {
      if (!request.signal.aborted) {
        const failedCode = errorCode(error);
        const duplicateConflict = failedCode === 'POI_DUPLICATE_CONFIRMATION_REQUIRED';
        if (duplicateConflict) {
          createAttempt = undefined;
        }
        issue.value = errorMessage(error);
        conflict.value = !duplicateConflict && readFailureStatus(error) === 409;
        if (duplicateConflict || conflict.value) {
          review.value = undefined;
        }
      }
    }
    finally {
      if (active === request) {
        active = undefined;
        busy.value = false;
      }
    }
  }

  function load() {
    return run(async (signal) => {
      if (!id.value) {
        return;
      }
      pending.value = true;
      try {
        const item = await poiPublicationsApi.get(id.value, undefined, signal);
        signal.throwIfAborted();
        conflict.value = false;
        accept(item, false);
      }
      finally {
        if (!signal.aborted) {
          pending.value = false;
        }
      }
    });
  }

  async function saveExisting(signal: AbortSignal) {
    const current = record.value;
    const fields = input.value;
    if (!current || !fields) {
      return;
    }
    const body = {
      ...fields,
      workflow_revision_id: current.workflow_revision_id,
      media_ids: photos.value.map(photo => photo.media_id),
    };
    const item = await poiPublicationsApi.save(current.poi_id, body, key('save', [current.poi_id, body]), signal);
    signal.throwIfAborted();
    accept(item);
    message.value = 'Черновик сохранён.';
  }

  async function create(
    fields: DraftFields,
    check: PoiDuplicateCheck,
    signal: AbortSignal,
    reason?: string,
  ) {
    createAttempt = { fields: JSON.stringify(fields), check, reason };
    const body: CreatePoiRequest = {
      ...fields,
      visibility: 'private',
      ...(check.items.length && { duplicate_confirmation: { review_token: check.review_token, ...(reason && { reason }) } }),
    };
    const session = await identityApi.me(signal);
    const created = await editorApi.createPoi(body, { csrf: session.csrf_token, key: key('create', body), signal });
    signal.throwIfAborted();
    createAttempt = undefined;
    id.value = created.poi_id;
    review.value = undefined;
    const item = await poiPublicationsApi.get(created.poi_id, undefined, signal);
    signal.throwIfAborted();
    accept(item);
    if (!item.workflow_revision_id) {
      await saveExisting(signal);
    }
    message.value = 'Черновик сохранён.';
  }

  function save() {
    return run(async (signal) => {
      const fields = input.value;
      if (!fields || conflict.value || record.value?.state === 'pending') {
        return;
      }
      if (record.value) {
        await saveExisting(signal);
        return;
      }
      if (id.value) {
        const stored = await poiPublicationsApi.get(id.value, undefined, signal);
        signal.throwIfAborted();
        record.value = stored;
        await saveExisting(signal);
        return;
      }
      if (createAttempt?.fields === JSON.stringify(fields)) {
        await create(fields, createAttempt.check, signal, createAttempt.reason);
        return;
      }
      const session = await identityApi.me(signal);
      const check = await editorApi.checkPoiDuplicates({ ...fields, visibility: 'private' }, { csrf: session.csrf_token, signal });
      signal.throwIfAborted();
      if (check.items.length) {
        review.value = { check, command: 'create', moved: false };
        return;
      }
      await create(fields, check, signal);
    });
  }

  function reviewSubmission() {
    return run(async (signal) => {
      let current = record.value;
      if (!current || conflict.value || current.state === 'pending' || !input.value) {
        return;
      }
      if (changed.value || !current.workflow_revision_id) {
        await saveExisting(signal);
        current = record.value;
      }
      if (!current?.workflow_revision_id) {
        return;
      }
      const [check, published] = await Promise.all([
        poiPublicationsApi.checkDuplicates(current.poi_id, signal),
        current.has_publication ? editorApi.getPoi(current.poi_id, signal, 'global') : undefined,
      ]);
      signal.throwIfAborted();
      review.value = {
        check,
        command: 'submit',
        moved: positionChanged(current.draft.position, published?.position),
      };
      message.value = '';
    });
  }

  function confirmReview(reason?: string) {
    return run(async (signal) => {
      const selected = review.value;
      const fields = input.value;
      if (!selected || !fields) {
        return;
      }
      if (selected.command === 'create') {
        await create(fields, selected.check, signal, reason);
        return;
      }
      const revision = record.value?.workflow_revision_id;
      const poiId = id.value;
      if (!poiId || !revision) {
        return;
      }
      const body = {
        workflow_revision_id: revision,
        duplicate_confirmation: { review_token: selected.check.review_token, ...(reason && { reason }) },
      };
      const item = await poiPublicationsApi.submit(poiId, body, key('submit', [poiId, body]), signal);
      signal.throwIfAborted();
      review.value = undefined;
      accept(item);
      message.value = 'Место отправлено на проверку.';
    });
  }

  function changeState(action: 'cancel' | 'withdraw') {
    return run(async (signal) => {
      const current = record.value;
      if (!current) {
        return;
      }
      if (!current.workflow_revision_id) {
        await saveExisting(signal);
      }
      const revision = record.value?.workflow_revision_id;
      if (!revision) {
        return;
      }
      const item = await poiPublicationsApi[action](current.poi_id, revision, key(action, [current.poi_id, revision]), signal);
      signal.throwIfAborted();
      accept(item);
      message.value = action === 'cancel' ? 'Заявка отозвана.' : 'Место снято с публикации.';
    });
  }

  function upload(file: File, localId: string) {
    return run(async (signal) => {
      if (!id.value || conflict.value || record.value?.state === 'pending') {
        return;
      }
      const added = await poiPublicationsApi.uploadPhoto(id.value, file, key('photo', [id.value, localId]), signal);
      signal.throwIfAborted();
      if (!photos.value.some(photo => photo.media_id === added.media_id)) {
        photos.value = [...photos.value, added];
      }
      message.value = 'Фотография добавлена в форму. Сохрани черновик.';
    });
  }

  function removePhoto(mediaId: string) {
    return run(async (signal) => {
      const current = record.value;
      if (!current) {
        return;
      }
      const revision = current.workflow_revision_id;
      const item = await poiPublicationsApi.removePhoto(current.poi_id, mediaId, revision, key('removePhoto', [current.poi_id, mediaId, revision]), signal);
      signal.throwIfAborted();
      const unsaved = {
        name: name.value,
        categoryId: categoryId.value,
        description: description.value,
        position: position.value,
        photos: photos.value.filter(photo => photo.media_id !== mediaId),
      };
      accept(item);
      name.value = unsaved.name;
      categoryId.value = unsaved.categoryId;
      description.value = unsaved.description;
      position.value = unsaved.position;
      photos.value = unsaved.photos;
      message.value = 'Фотография снята.';
    });
  }

  onScopeDispose(() => {
    disposed = true;
    active?.abort();
  });

  return {
    id,
    record,
    name,
    categoryId,
    description,
    photos,
    pending,
    busy,
    issue,
    message,
    conflict,
    review,
    input,
    changed,
    load,
    save,
    reviewSubmission,
    confirmReview,
    changeState,
    upload,
    removePhoto,
  };
}
