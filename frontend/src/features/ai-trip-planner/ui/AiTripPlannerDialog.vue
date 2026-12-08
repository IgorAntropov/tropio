<script setup lang="ts">
import { PhCaretUp } from '@phosphor-icons/vue';
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useId,
  useTemplateRef,
  watch,
} from 'vue';
import { browserSession } from '@fsd/shared/api';
import type {
  AiTripSuggestedPlace,
  LonLat,
} from '@fsd/shared/api';
import { RouteMap } from '@fsd/shared/map';
import type {
  MapFocus,
  MapPoi,
  MapPoint,
  MapSelection,
  MapTrack,
} from '@fsd/shared/map';
import { workspaceMemberKey } from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import { UiIcon } from '@fsd/shared/ui/icon';
import { FerrySchedule } from '@fsd/shared/ui/ferry-schedule';
import {
  UiButton,
  UiDialog,
  UiScrollArea,
  UiSegmented,
  UiSelect,
  UiSkeleton,
  UiStatus,
  UiTextField,
} from '@fsd/shared/ui/kit';
import '@fsd/shared/ui/kit/kit.css';
import { plannerPromptLimit } from '../model/planner-prompt';
import type { PlannerTransportMode } from '../model/planner-prompt';
import { useAiTripPlanner } from '../model/use-ai-trip-planner';
import type {
  PlannerMessage as Message,
  PlannedDraft,
  PlannerRoadTripReply,
} from '../model/use-ai-trip-planner';
import { usePlannerPlaceFacts } from '../model/use-planner-place-facts';
import PlannerBorderNotice from './PlannerBorderNotice.vue';
import PlannerMessage from './PlannerMessage.vue';
import PlannerPlaceDetails from './PlannerPlaceDetails.vue';
import PlannerPlaceFacts from './PlannerPlaceFacts.vue';

const props = defineProps<{ openDraft: (result: PlannedDraft) => Promise<void> }>();
const open = defineModel<boolean>({ required: true });
const { t, locale } = useI18n({
  useScope: 'local',
  messages: {
    ru: {
      plannerName: 'Труля',
      traveler: 'Путешественник',
      welcome: 'Расскажи о поездке. Например, «Томск на 2 дня на велосипеде» или «Придумай автопутешествие на 10 дней».',
      destinations: {
        Томск: 'Томску',
        Казань: 'Казани',
        Стамбул: 'Стамбулу',
      },
      clarify: 'Напиши название города. По умолчанию составлю три пеших дня.',
      clarifyRequest: 'Не поняла, что нужно сделать. Можешь переформулировать?',
      clarifyPlace: 'Уточни, какое место добавить и после какой остановки.',
      clarifyDuration: 'Укажи от одного до пяти дней.',
      clarifyIntercityBicycle: 'Могу построить веломаршрут по городу и окрестностям. Укажи, где хочешь поехать на велосипеде.',
      requestUnsupported: 'Я могу изменить длительность, построить пеший или веломаршрут, учесть интересы или добавить место.',
      dialogUnavailable: 'Не получилось обработать сообщение. Попробуй отправить его ещё раз.',
      alreadyBorderless: 'Этот маршрут уже проходит без пересечения государственных границ.',
      borderlessReady: 'Пересчитала маршрут. Все участки проходят без пересечения государственных границ.',
      placeUpdated: 'Обновила маршрут дня {day}.',
      placeUpdateFailed: 'Не получилось добавить место. Можешь выбрать другую остановку.',
      routeSummary: 'На карте показан маршрут {from} → {to}. Дни и остановки — под перепиской.',
      citySummary: 'На карте показан маршрут по городу {city}. Дни и остановки — под перепиской.',
      borderDocuments: 'Переходы и сведения о документах собрала в разделе «Границы и документы» под перепиской.',
      borderDataIncomplete: 'Для этой версии не хватает данных, чтобы подтвердить все пересечения границ.',
      interpreting: 'Разбираю уточнение…',
      borderlessLoading: 'Проверяю маршрут без границ…',
      dialogCancelled: 'Обработка сообщения отменена. Можешь отправить его ещё раз.',
      borderlessCancelled: 'Поиск обхода границ отменён. На карте остался прежний маршрут.',
      destinationAmbiguous: 'Есть несколько городов с таким названием. Напиши город и страну или область через запятую.',
      destinationAmbiguousWithOptions: 'Есть несколько городов с таким названием:\n{options}\nНапиши город и страну или область через запятую.',
      roadTripAmbiguousWithOptions: 'Нашла несколько городов с таким названием:\n{options}\nНапиши подходящий вариант целиком, со словом «Старт» или «Финиш».',
      roadTripAmbiguous: 'Напиши «Старт» или «Финиш», название города и его страну или регион через запятую.',
      roadTripUnchanged: 'Условия поездки остались прежними. Если хочешь изменить маршрут, напиши, что поменять.',
      crossingQuestion: {
        crossing: 'Какую переправу проверить? Напиши названия обоих берегов.',
        date: 'На какой день нужен проезд? Напиши дату с годом, например 5 января 2027.',
      },
      crossingRequestedDate: 'Дата проезда — {date}.',
      crossingStatus: {
        unknown: 'Проезд на эту дату не подтверждён.',
        planned: 'Проезд на эту дату не подтверждён. Опубликована предварительная дата открытия.',
        scheduled: 'Рейс есть в расписании. Наличие места для машины нужно уточнить у оператора.',
        reported_open: 'Оператор сообщил об открытии проезда.',
        reported_closed: 'Оператор сообщил о закрытии проезда.',
      },
      crossingPlannedOpening: 'Плановая дата открытия — {date}\nПроезд на выбранную дату не подтверждён.',
      crossingMassLimit: 'Предел массы в сообщении — {mass}.',
      crossingRouteCheck: 'Перед включением в маршрут нужна отдельная проверка проезда.',
      crossingDeparture: '{from} → {to} · {time}',
      crossingDepartures: 'Отправление по местному времени',
      crossingSource: 'Источник — {name}',
      crossingPublished: 'Опубликовано {date}',
      crossingChecked: 'Источник проверен {date}',
      locationUnavailable: 'Не получилось определить, где ты сейчас. Разреши геопозицию и напиши «рядом» ещё раз, или укажи город.',
      destinationNotFound: 'Не удалось найти этот город. Проверь название или напиши город и страну через запятую.',
      roadTripQuestion: {
        destination_city: 'Какой населённый пункт будет финишем в стране «{country}»?',
        origin: 'Город старта по геопозиции не определён. Из какого города выезжаешь?',
        confirm_origin: 'По геопозиции нашла {city}. Стартуем оттуда?',
        duration: 'Сколько дней есть на всю поездку?',
        return: 'Этот срок на поездку в одну сторону или с возвращением домой?',
        budget: 'Какой общий бюджет на поездку? Если жёсткого лимита нет, так и напиши.',
        currency: 'В какой валюте указан бюджет?',
        fuel_in_budget: 'Топливо входит в общий бюджет?',
        fuel_type: 'На чём едет машина — бензин, дизель, газ или электричество?',
        consumption: 'Какой расход у машины на 100 км?',
      },
      roadTripCollected: 'Собрала условия автопутешествия.',
      roadTripFerryOffer: 'По пути можно проверить автомобильный паром «{name}». Добавить его в план?',
      roadTripUseFerry: 'Проверить паром',
      roadTripSkipFerry: 'Продолжить без парома',
      roadTripFerryQuestion: {
        service_date: 'На какую дату нужен рейс туда? Укажи дату, месяц и год.',
        return_date: 'На какую дату нужен обратный рейс? Укажи дату, месяц и год.',
        vehicle: 'Укажи машину и есть ли прицеп. Например, «Легковая машина без прицепа».',
      },
      roadTripFerryStatus: {
        unconfirmed: 'Машино-место на рейсе пока не подтверждено. В плане показана дорога без парома.',
        does_not_fit: 'Паром не укладывается в маршрут на выбранные даты. В плане показана дорога без парома.',
      },
      roadTripDeparture: 'Старт — «{city}».',
      roadTripDestination: 'Конечная точка — «{city}».',
      roadTripOpenDestination: 'Направление нужно подобрать.',
      roadTripDuration: 'На всю поездку — {days}.',
      roadTripOneWay: 'Поездка в одну сторону.',
      roadTripRound: 'С возвращением к месту старта.',
      roadTripSightseeing: 'С заездами к достопримечательностям.',
      roadTripSkipSightseeing: 'Без дополнительных заездов.',
      roadTripCityLimit: 'На осмотр одного города — максимум {days}.',
      roadTripTransit: 'Города без интересных мест — транзитом.',
      roadTripDetour: 'Отклонение от маршрута — до {distance}.',
      roadTripNoDetours: 'По основной дороге, без отклонений.',
      roadTripBudget: 'Общий бюджет — {amount}.',
      roadTripBudgetLimit: 'Общий бюджет — до {amount}.',
      roadTripOpenBudget: 'Бюджет без жёсткого лимита.',
      roadTripIncludeFuel: 'Топливо входит в бюджет.',
      roadTripExcludeFuel: 'Топливо оплачивается отдельно от бюджета.',
      roadTripFuel: 'Топливо — {fuel}.',
      roadTripFuelNames: {
        gasoline: 'бензин',
        diesel: 'дизель',
        lpg: 'газ',
        electric: 'электричество',
      },
      roadTripConsumption: 'Расход — {amount} {unit} на 100 км.',
      roadTripConsumptionEstimate: 'Расход для сметы будет ориентировочным.',
      roadTripFuelUnit: 'л',
      roadTripElectricUnit: 'кВт·ч',
      roadTripLoading: 'Рассчитываю дорогу, остановки и смету…',
      roadTripOffers: 'Нашла интересные места по пути. Какие добавим?',
      roadTripOfferExtra: '+{distance} к дороге',
      roadTripOfferSource: 'Источник',
      roadTripOfferSourceLabel: 'Источник сведений о месте «{name}»',
      roadTripAddOffers: 'Добавить выбранные места',
      roadTripContinueTransit: 'Продолжить транзитом',
      roadTripPlaces: 'Остановки по твоему запросу',
      roadTripVisit: 'На посещение · {time}',
      roadTripVisitHours: '{hours} ч',
      roadTripRequestedStopsExtra: 'С выбранными остановками путь длиннее на {distance}.',
      roadTripRequestedStopsShorter: 'С выбранными остановками путь короче на {distance}.',
      roadTripPreviousPlan: 'Показан предыдущий вариант. Для сохранения нужен пересчёт.',
      roadTripIncomplete: 'Уточни остановку командой «Замени … на …» или убери её командой «Убери …».',
      roadTripStopIssue: {
        not_found: '«{name}» — не нашла место с таким названием.',
        ambiguous: '«{name}» — нашла несколько вариантов. Уточни, где это место.',
        unreachable: '«{name}» — не смогла подтвердить проезд.',
      },
      roadTripStopOptions: 'Варианты для остановки «{name}»',
      roadTripStopOption: 'Заменить «{name}» на «{option}»',
      roadTripReady: 'Составила маршрут {from} → {to} на {days}. Программа и смета доступны в плане.',
      roadTripReadyRound: 'Составила маршрут {from} → {to} на {days} с возвращением к месту старта. Программа и смета доступны в плане.',
      roadTripReadyWithoutOrigin: 'Маршрут до «{city}» рассчитан на {days}. Программа доступна в плане.',
      roadTripRequestedDays: 'Запрошенный срок — {days}.',
      roadTripBudgetTitle: 'Смета',
      roadTripNoVerifiedDetours: 'По указанным условиям не нашла подходящих заездов.',
      roadTripDetourAvailability: 'Дорога к остановкам проверена. Часы работы смотри в карточках мест.',
      roadTripBudgetNights: 'Ночёвок по маршруту · {count}',
      roadTripBudgetStatus: {
        partial: 'Смета неполная. Часть расходов ещё неизвестна.',
        over_limit: 'Оценка расходов выше лимита.',
        limit_unverified: 'Данных пока недостаточно, чтобы проверить лимит.',
      },
      roadTripBudgetCategory: {
        fuel: 'Топливо и зарядка',
        accommodation: 'Ночлег',
        food: 'Питание',
        visits: 'Посещение мест',
        road_fees: 'Дорожные сборы',
        ferry: 'Автомобильный паром',
      },
      roadTripBudgetLunches: 'Обеды',
      roadTripBudgetLine: {
        unknown: 'Цена неизвестна',
        excluded: 'Вне бюджета',
        notNeeded: 'Не требуется',
        estimated: '≈ {amount}',
        free: 'Бесплатно',
      },
      roadTripAccommodationBasis: 'Средняя цена по России · {type} · {guests}',
      roadTripAccommodationClass: {
        motel: 'мотель или гостиница 1★',
        hotel_2: 'гостиница 2★',
        hotel_3: 'гостиница 3★',
        hotel_4_5: 'гостиница 4–5★',
        hostel: 'хостел',
      },
      roadTripBudgetGuests: {
        one: '{count} гость',
        few: '{count} гостя',
        many: '{count} гостей',
        other: '{count} гостей',
      },
      roadTripAccommodationExample: 'Для оценки напиши, например, «Едем вдвоём, гостиница 2 звезды».',
      roadTripFoodBasis: 'Средняя цена по России · {guests} · {lunches}',
      roadTripLunchCount: {
        one: '{count} обед на человека',
        few: '{count} обеда на человека',
        many: '{count} обедов на человека',
        other: '{count} обеда на человека',
      },
      roadTripFoodExample: 'Для оценки напиши, например, «Едем вдвоём, обедаем в кафе каждый день».',
      roadTripBudgetTraveler: 'По твоим данным',
      roadTripVisitCostExample: 'Если знаешь общую цену, напиши «Билеты всего 2 000 ₽».',
      roadTripTollStatus: {
        present: 'На маршруте есть платные участки.',
        absent: 'На карте платные участки не отмечены.',
      },
      roadTripTollExample: 'Если знаешь тариф, напиши «Дорожные сборы всего 1 500 ₽».',
      roadTripRoadTariffs: 'Тарифы Автодора',
      roadTripBudgetKnownTotal: 'Оценка учтённых расходов · {amount}',
      roadTripBudgetRemaining: 'Остаток бюджета до вычета ночлега и обедов · {amount}',
      roadTripBudgetUnknownRemainder: 'Расходы с неизвестной ценой ещё не вычтены.',
      roadTripBudgetLodgingOptions: 'Категории жилья по средним ценам для всей группы',
      roadTripBudgetLodgingDisclaimer: 'Цену и наличие номера нужно проверить на даты поездки.',
      roadTripBudgetLunchCeiling: 'Ориентир на один обед на человека · до {amount}',
      roadTripBudgetSource: 'Источник цены',
      roadTripBudgetSourceLabel: 'Источник цены · {category}',
      roadTripBudgetChecked: 'Проверено {date}',
      roadTripBudgetQuantity: '{amount} {unit}',
      roadTripDetourDetail: '{fromRoute} от основной дороги · {extra} дополнительного пути',
      roadTripSaveUnavailable: {
        duration: 'Сохранение недоступно для поездок длиннее 14 дней.',
        budget: 'Сохранение недоступно. Лимит бюджета пока не подтверждён.',
        overBudget: 'Сохранение недоступно. Расходы превышают лимит.',
        stops: 'Чтобы сохранить план, уточни остановки или убери их из маршрута.',
        ferry: 'Чтобы сохранить план, подтверди переправу или продолжи без парома.',
      },
      input: 'Сообщение',
      inputRequired: 'Напиши сообщение.',
      inputTooLong: 'Сообщение должно быть не длиннее {limit} символов.',
      send: 'Отправить',
      transcript: 'Текущий диалог',
      tripPlan: '{program} · {city}',
      pilotTripPlan: '{program} по {city}',
      roadPlanTitle: '{from} → {to} · {days}',
      roadPlanReady: 'Составила маршрут {from} → {to} на {days}. Ниже программа с переездами и остановками.',
      roadBicyclePlanReady: 'Составила маршрут {from} → {to} на {days}. Ниже переезды и веломаршруты.',
      programReady: 'Готов план · {city}, {program}. В программе — остановки и места рядом.',
      dayCount: {
        one: '{count} день',
        few: '{count} дня',
        many: '{count} дней',
        other: '{count} дня',
      },
      walkingDays: {
        one: '{count} пеший день',
        few: '{count} пеших дня',
        many: '{count} пеших дней',
        other: '{count} пеших дня',
      },
      defaultWalkingDays: 'три пеших дня',
      bicycleDays: '{days} на велосипеде',
      estimate: 'Время указано для ходьбы между остановками.',
      estimatedBicycle: 'Время указано для езды на велосипеде между остановками.',
      estimatedDrive: 'Время за рулём не включает остановки и пограничный контроль.',
      overnightBaseUnavailable: 'Не удалось подтвердить гостиницу в городе назначения.',
      drivingTime: 'За рулём {time}',
      walkingTime: 'Пешком {time}',
      cyclingTime: 'На велосипеде {time}',
      routeStop: 'Остановка маршрута',
      suggestions: 'Места рядом',
      emptySuggestions: 'Рядом с маршрутом пока нет подходящих мест.',
      category: { cafe: 'Кафе', coffee_shop: 'Кофейня', hotel: 'Отель' },
      addPlace: 'Добавить {name}',
      movePlace: 'Переместить {name}',
      add: 'Добавить',
      move: 'Переместить',
      afterStop: 'После какой остановки',
      chooseStop: 'Выбери остановку',
      dismissPlacement: 'Отмена',
      numberedStop: '{number}. {name}',
      showPlace: 'Показать на карте {name}',
      recalculated: 'Маршрут дня {day} обновлён.',
      day: 'День {day}',
      dayMap: 'День {day} на карте',
      ferryTime: 'На пароме {time}',
      ferryWait: 'Ожидание и погрузка {time}',
      ferryMapLegend: 'Паром',
      mapPoint: 'День {day}. Остановка {order}. {name}',
      onMap: 'На карте',
      duration: '{minutes} мин',
      durationHours: '{hours} ч {minutes} мин',
      map: 'Карта',
      unavailableMap: 'Карта недоступна. Остановки и время в пути указаны в плане.',
      mapEmpty: 'Здесь появятся маршруты.',
      plan: 'План',
      viewPicker: 'План или карта',
      dayPicker: 'День на карте',
      allDays: 'Все дни',
      mapRegion: 'Карта маршрутов',
      cityMapRegion: 'Карта маршрутов · {city}',
      loading: 'Подбираю места и рассчитываю маршруты…',
      recalculating: 'Пересчитываем маршрут',
      saving: 'Сохраняем черновик',
      opening: 'Открываем редактор',
      stop: 'Отменить расчёт',
      startOver: 'Новый диалог',
      retry: 'Повторить расчёт',
      refresh: 'Обновить маршрут',
      save: 'Сохранить в черновик',
      openDraft: 'Открыть редактор',
      feedback: {
        cancelled: 'Расчёт отменён.',
        recalculateCancelled: 'Пересчёт отменён.',
        recalculateFailed: 'Не удалось изменить маршрут. Попробуй выбрать другую остановку.',
        recalculateRateLimited: 'Попробуй изменить маршрут через несколько секунд.',
        expired: 'Этот вариант устарел. Обнови маршрут перед сохранением.',
        session: 'Сессия изменилась. Войди в аккаунт и открой ассистента снова.',
        previewUnavailable: 'Сейчас ассистент недоступен.',
        previewFailed: 'Не удалось рассчитать маршрут. Попробуй ещё раз.',
        routeUnavailable: 'Не удалось построить маршрут на все запрошенные дни. Попробуй изменить длительность или интересы.',
        borderlessUnavailable: 'Не удалось подтвердить маршрут без пересечения границ.',
        intercityUnavailable: 'Не удалось проложить весь маршрут между городами. Можно повторить расчёт.',
        durationTooShort: 'Переезд занимает весь запрошенный срок. Укажи больше дней, чтобы успеть погулять или покататься на месте.',
        roadTripDurationTooShort: 'Дорога не укладывается в этот срок. Укажи больше дней или выбери более близкий город.',
        ferryUnavailable: 'На этих условиях не удалось подтвердить поездку с паромом. Доступную дорогу между городами тоже не удалось построить.',
        ferryStale: 'Срок подтверждения рейса истёк во время расчёта. Проверь переправу ещё раз.',
        roadTripContextInvalid: 'Не удалось открыть условия поездки. Начни новый диалог и опиши поездку ещё раз.',
        rateLimited: 'Расчёт пока недоступен. Попробуй через несколько секунд.',
        saveFailed: 'Не удалось подтвердить сохранение. Можно повторить с тем же планом.',
        editorFailed: 'Черновик сохранён. Попробуй ещё раз открыть редактор.',
      },
    },
  },
});

const {
  prompt, messages, preview, recalculatedDay, operation, feedback, touched, sessionBlocked, confirmation,
  canSend, canSave, canAdd, isRoadTrip, collectingRoadTrip, previousRoadPreview,
  stopOffers, canUseStopOffers, applyStopOffers, refineRoadStop, build, placeAfter, send, save, cancel, reset,
} = useAiTripPlanner(() => open.value, props.openDraft, replyText);
const { public: { routeMapStyle } } = useRuntimeConfig();
const workspaceMember = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const member = computed(() => browserSession?.profile.value ?? workspaceMember.value);
const plural = computed(() => new Intl.PluralRules(locale.value));

const mapCenter = computed(() => preview.value?.center ?? preview.value?.days[0]?.stops[0]?.position);
const roadTrip = computed(() => preview.value?.road_trip);
const roadBudget = computed(() => roadTrip.value?.budget);
const budgetGuests = computed(() => {
  const count = roadBudget.value?.party_size;
  return count === undefined ? undefined : t('roadTripBudgetGuests.' + plural.value.select(count), { count });
});
const accommodationBasis = computed(() => {
  const accommodationClass = roadBudget.value?.accommodation_class;
  if (!accommodationClass || !budgetGuests.value) {
    return undefined;
  }
  return t('roadTripAccommodationBasis', {
    type: t('roadTripAccommodationClass.' + accommodationClass),
    guests: budgetGuests.value,
  });
});
const foodBasis = computed(() => {
  const count = roadBudget.value?.lunches_per_traveler;
  if (count === undefined || !budgetGuests.value) {
    return undefined;
  }
  return t('roadTripFoodBasis', {
    guests: budgetGuests.value,
    lunches: t('roadTripLunchCount.' + plural.value.select(count), { count }),
  });
});
const roadDetours = computed(() => new Map(roadTrip.value?.detours.map(detour => [detour.place_id, detour])));
const latestRoadTripReply = computed(() => messages.value.findLastIndex(message => message.author === 'trulya' && message.reply === 'roadTrip'));
const ferryFallbackMessage = computed(() => previousRoadPreview.value
  || !roadTrip.value?.ferry_status || roadTrip.value.ferry_status === 'confirmed'
  ? -1
  : messages.value.findLastIndex(message => message.author === 'trulya' && message.reply === 'roadTripReady'));
const stopOffersMessage = computed(() => messages.value.findLastIndex(message => message.author === 'trulya' && message.reply === 'roadTripOffers'));
const stopOptionsMessage = computed(() => previousRoadPreview.value || !roadTrip.value?.unresolved_stops?.some(stop => stop.options?.length)
  ? -1
  : messages.value.findLastIndex(message => message.author === 'trulya' && message.reply === 'roadTripIncomplete'));
const selectedStopOffers = ref<string[]>([]);
const planTitle = computed(() => {
  const plan = preview.value;
  if (!plan) {
    return '';
  }
  const { city, days, origin_city: originCity, transport_mode: transportMode } = plan;
  if (originCity) {
    return t('roadPlanTitle', { from: originCity, to: city, days: dayCount(days.length) });
  }
  const program = programDuration(days.length, transportMode).replace(/^\p{L}/u, first => first.toLocaleUpperCase(locale.value));
  return transportMode === 'foot' && ['Томск', 'Казань', 'Стамбул'].includes(city)
    ? t('pilotTripPlan', { program, city: t('destinations.' + city) })
    : t('tripPlan', { program, city });
});
const mapLabel = computed(() => preview.value
  ? t('cityMapRegion', { city: [preview.value.city, preview.value.country].filter(Boolean).join(', ') })
  : t('mapRegion'));
const narrower = ref(false);
const view = ref('plan');
const programExpanded = ref(false);
const programPanelId = useId();
const programTitleId = useId();
const selectedDay = ref('all');
const mapSelection = ref<MapSelection>();
const mapFocus = ref<MapFocus>();
const placeDetails = ref<{
  id: string;
  name: string;
  category: string;
  position: LonLat;
  osmSource?: string;
  kind: 'point' | 'poi';
}>();
const { placeFacts, nearbyState, stopState } = usePlannerPlaceFacts(
  () => preview.value,
  () => placeDetails.value?.kind === 'point' ? placeDetails.value.id : undefined,
);
const placeRequestState = computed(() => placeDetails.value?.kind === 'point' ? stopState.value : nearbyState.value);
const plannerShell = useTemplateRef<HTMLElement>('plannerShell');
const mapPanel = useTemplateRef<HTMLElement>('mapPanel');
const scroll = useTemplateRef('scroll');
const transcript = useTemplateRef<HTMLElement>('transcript');
const programHeading = useTemplateRef<HTMLHeadingElement>('programHeading');
const programPanel = useTemplateRef<HTMLElement>('programPanel');
let scrollToNewMessage = false;
const placement = ref<{ day: number; placeId: string; name: string; moving: boolean }>();
const placementForm = useTemplateRef<HTMLElement[]>('placementForm');
const afterStop = ref<readonly string[]>([]);
let placementTrigger: HTMLElement | undefined;
const composer = useTemplateRef<HTMLFormElement>('composer');
let narrowScreen: MediaQueryList | undefined;

const viewOptions = computed(() => [
  { value: 'plan', label: t('plan') },
  { value: 'map', label: t('map') },
]);
const dayOptions = computed(() => [
  { value: 'all', label: t('allDays') },
  ...(preview.value?.days ?? []).map(({ day }) => ({ value: String(day), label: t('day', { day }) })),
]);
const shownDays = computed(() => (preview.value?.days ?? []).filter(({ day }) => selectedDay.value === 'all' || selectedDay.value === String(day)));
const points = computed<MapPoint[]>(() => shownDays.value.flatMap(({ day, stops }) => stops.map((stop, index) => ({
  id: `${day}:${stop.id}`,
  position: stop.position,
  number: index + 1,
  label: t('mapPoint', { day, order: index + 1, name: stop.name }),
  routeGroup: day,
}))));
const tracks = computed<MapTrack[]>(() => shownDays.value.flatMap(({ day, geometry, segments }) => (segments ?? [{ transport_mode: isRoadTrip.value ? 'car' : (preview.value?.transport_mode ?? 'foot'), geometry }]).map((segment, index) => ({
  id: `${day}:${segment.transport_mode}:${index}`,
  coordinates: segment.geometry,
  routeGroup: day,
  transportMode: segment.transport_mode,
  interactive: false,
}))));
const hasFerryOnMap = computed(() => tracks.value.some(track => track.transportMode === 'ferry'));
const pois = computed<MapPoi[]>(() => selectedDay.value === 'all' && preview.value?.days.length !== 1
  ? []
  : shownDays.value.flatMap(({ suggestions }) =>
      (suggestions ?? []).map(({ id, position, name }) => ({ id, position, label: name }))));
const routeKey = computed(() => [preview.value?.version_id, selectedDay.value].join(':'));
const typing = computed(() => {
  switch (operation.value) {
    case 'interpret': return t('interpreting');
    case 'avoidBorders': return t('borderlessLoading');
    case 'preview': return t('loading');
    case 'roadTripPreview': return t('roadTripLoading');
    case 'recalculate': return t('recalculating');
    default: return '';
  }
});
const canRetryPreview = computed(() => !operation.value && feedback.value && ['cancelled', 'previewFailed', 'previewUnavailable', 'routeUnavailable', 'intercityUnavailable', 'ferryUnavailable', 'ferryStale', 'rateLimited'].includes(feedback.value));
const expired = computed(() => !operation.value && feedback.value === 'expired');
const cancellationAction = computed(() => ({ label: t('stop'), icon: 'close' as const }));
const retryAction = computed(() => ({ label: t(expired.value ? 'refresh' : 'retry'), icon: 'retry' as const }));
const calculationMessage = computed(() => typing.value || ((expired.value || canRetryPreview.value) ? t('feedback.' + feedback.value) : ''));
const status = computed(() => {
  if (operation.value === 'save') {
    return t(confirmation.value ? 'opening' : 'saving');
  }
  if (previousRoadPreview.value) {
    return t('roadTripPreviousPlan');
  }
  if (roadTrip.value?.save_unavailable) {
    const reason = roadTrip.value.save_unavailable === 'budget' && roadTrip.value.budget.status === 'over_limit'
      ? 'overBudget'
      : roadTrip.value.save_unavailable;
    return t('roadTripSaveUnavailable.' + reason);
  }
  if ((feedback.value === 'durationTooShort' || feedback.value === 'roadTripDurationTooShort' || feedback.value === 'roadTripContextInvalid')
    && (!narrower.value || view.value === 'plan')) {
    return '';
  }
  return feedback.value && !canRetryPreview.value && !expired.value ? t('feedback.' + feedback.value) : '';
});
const statusTone = computed(() => operation.value
  ? 'pending'
  : feedback.value === 'recalculateCancelled' ? 'muted' : 'warning');
const promptError = computed(() => {
  if (!touched.value) {
    return undefined;
  }
  if (!prompt.value.trim()) {
    return t('inputRequired');
  }
  return prompt.value.length > plannerPromptLimit ? t('inputTooLong', { limit: plannerPromptLimit }) : undefined;
});
function trackNarrowScreen() {
  narrower.value = narrowScreen?.matches ?? false;
}

onMounted(() => {
  narrowScreen = window.matchMedia('(max-width: 639px)');
  trackNarrowScreen();
  narrowScreen.addEventListener('change', trackNarrowScreen);
});

onBeforeUnmount(() => narrowScreen?.removeEventListener('change', trackNarrowScreen));

watch(preview, (result, previous) => {
  if (!result || !previous || result.city !== previous.city || result.origin_city !== previous.origin_city || result.country !== previous.country) {
    programExpanded.value = false;
    selectedDay.value = 'all';
  }
  else if (selectedDay.value !== 'all' && !result.days.some(day => String(day.day) === selectedDay.value)) {
    selectedDay.value = 'all';
  }
  clearPlacement();
  placeDetails.value = undefined;
  mapSelection.value = undefined;
  mapFocus.value = undefined;
});

watch(selectedDay, () => {
  mapSelection.value = undefined;
  mapFocus.value = undefined;
}, { flush: 'sync' });

watch(open, (opening) => {
  if (opening) {
    view.value = 'plan';
  }
  else {
    placeDetails.value = undefined;
  }
});

watch(stopOffers, () => {
  selectedStopOffers.value = [];
});

function toggleStopOffer(id: string) {
  selectedStopOffers.value = selectedStopOffers.value.includes(id)
    ? selectedStopOffers.value.filter(selected => selected !== id)
    : [...selectedStopOffers.value, id];
}

async function submitRoadTripAction(event: MouseEvent, apply: () => Promise<void>) {
  const trigger = event.currentTarget;
  await apply();
  if (open.value && document.activeElement === document.body && trigger instanceof HTMLElement) {
    await nextTick();
    if (trigger.isConnected) {
      trigger.focus({ preventScroll: true });
    }
    else {
      composer.value?.querySelector('input')?.focus({ preventScroll: true });
    }
  }
}

function showLatestMessage() {
  const viewport = scroll.value?.viewport;
  if (viewport && (!narrower.value || view.value === 'plan')) {
    viewport.scrollTop = viewport.scrollHeight;
    scrollToNewMessage = false;
  }
}

watch([() => messages.value.length, typing, expired], () => {
  scrollToNewMessage = true;
  showLatestMessage();
}, { flush: 'post' });

watch(view, () => {
  if (scrollToNewMessage) {
    showLatestMessage();
  }
}, { flush: 'post' });

watch(collectingRoadTrip, async (active) => {
  if (!active) {
    return;
  }
  const restoreFocus = document.activeElement?.closest('.planner-view, .planner-map');
  view.value = 'plan';
  if (restoreFocus) {
    await nextTick();
    if (document.activeElement === document.body) {
      composer.value?.querySelector('input')?.focus({ preventScroll: true });
    }
  }
});

watch(programExpanded, async (_, __, onCleanup) => {
  const viewport = scroll.value?.viewport;
  if (!viewport || viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight > 1) {
    return;
  }
  let interrupted = false;
  onCleanup(() => {
    interrupted = true;
  });
  await nextTick();
  const animations = programPanel.value?.getAnimations() ?? [];
  await Promise.allSettled(animations.map(animation => animation.finished));
  if (!interrupted) {
    showLatestMessage();
  }
});

watch([typing, canRetryPreview, expired], async () => {
  const region = narrower.value && view.value === 'map' ? mapPanel.value : transcript.value;
  if (!region?.contains(document.activeElement) || !document.activeElement?.closest('.planner-message-action')) {
    return;
  }
  await nextTick();
  if (document.activeElement === document.body) {
    const target = region.querySelector<HTMLButtonElement>('.planner-message-action button')
      ?? (region === transcript.value
        ? programHeading.value?.querySelector('button') ?? composer.value?.querySelector('input')
        : mapPanel.value?.querySelector('input:checked') ?? plannerShell.value?.querySelector('.planner-view input:checked'));
    target?.focus({ preventScroll: true });
  }
});

function roadTripReplyText({ context, question, originSuggestion, ferryOffer, ferryQuestion }: PlannerRoadTripReply) {
  if (question === 'confirm_origin') {
    return originSuggestion ? t('roadTripQuestion.confirm_origin', { city: originSuggestion }) : t('roadTripQuestion.origin');
  }
  if (question === 'destination_city') {
    return t('roadTripQuestion.destination_city', { country: context.destination_country });
  }
  if (question) {
    return t('roadTripQuestion.' + question);
  }
  if (ferryQuestion) {
    return t('roadTripFerryQuestion.' + ferryQuestion);
  }
  if (ferryOffer) {
    return t('roadTripFerryOffer', { name: ferryOffer.name });
  }

  const lines = [t('roadTripCollected')];
  if (context.origin) {
    lines.push(t('roadTripDeparture', { city: context.origin }));
  }
  lines.push(context.destination ? t('roadTripDestination', { city: context.destination }) : t('roadTripOpenDestination'));
  if (context.duration_days !== undefined) {
    lines.push(t('roadTripDuration', { days: dayCount(context.duration_days) }));
  }
  if (context.round_trip !== undefined) {
    lines.push(t(context.round_trip ? 'roadTripRound' : 'roadTripOneWay'));
  }
  if (context.sightseeing !== undefined) {
    lines.push(t(context.sightseeing ? 'roadTripSightseeing' : 'roadTripSkipSightseeing'));
  }
  if (context.max_city_days !== undefined) {
    lines.push(t('roadTripCityLimit', { days: dayCount(context.max_city_days) }));
  }
  if (context.skip_uninteresting_cities) {
    lines.push(t('roadTripTransit'));
  }
  if (context.max_detour_km !== undefined) {
    lines.push(context.max_detour_km === 0 ? t('roadTripNoDetours') : t('roadTripDetour', { distance: distance(context.max_detour_km * 1000) }));
  }
  if (context.stops?.length) {
    lines.push(t('roadTripPlaces'));
    for (const [index, stop] of context.stops.entries()) {
      const time = stop.visit_minutes === undefined ? '' : ` · ${visitDuration(stop.visit_minutes)}`;
      lines.push(`${index + 1}. ${stop.name}${time}`);
    }
  }
  if (context.budget_open) {
    lines.push(t('roadTripOpenBudget'));
  }
  else if (context.budget_amount !== undefined && context.budget_currency) {
    const amount = currencyAmount(context.budget_amount, context.budget_currency);
    lines.push(t(context.budget_limit ? 'roadTripBudgetLimit' : 'roadTripBudget', { amount }));
  }
  if (context.fuel_in_budget !== undefined) {
    lines.push(t(context.fuel_in_budget ? 'roadTripIncludeFuel' : 'roadTripExcludeFuel'));
  }
  if (context.fuel_type) {
    const fuel = context.fuel_type === 'gasoline' && context.fuel_grade
      ? `${t('roadTripFuelNames.gasoline')} АИ-${context.fuel_grade}`
      : t('roadTripFuelNames.' + context.fuel_type);
    lines.push(t('roadTripFuel', { fuel }));
  }
  if (context.consumption_estimate) {
    lines.push(t('roadTripConsumptionEstimate'));
  }
  else if (context.consumption_per_100km !== undefined) {
    lines.push(t('roadTripConsumption', {
      amount: new Intl.NumberFormat(locale.value).format(context.consumption_per_100km),
      unit: t(context.fuel_type === 'electric' ? 'roadTripElectricUnit' : 'roadTripFuelUnit'),
    }));
  }
  return lines.join('\n');
}

function replyText(message: Extract<Message, { author: 'trulya' }>) {
  switch (message.reply) {
    case 'roadTrip':
      return roadTripReplyText(message);
    case 'crossingStatus':
      return crossingReplyText(message.crossing);
    case 'roadTripReady': {
      const summary = message.originCity
        ? t(message.roundTrip ? 'roadTripReadyRound' : 'roadTripReady', { from: message.originCity, to: message.city, days: dayCount(message.days) })
        : t('roadTripReadyWithoutOrigin', { city: message.city, days: dayCount(message.days) });
      return message.ferryStatus && message.ferryStatus !== 'confirmed'
        ? [summary, t('roadTripFerryStatus.' + message.ferryStatus)].join('\n')
        : summary;
    }
    case 'roadTripIncomplete':
      return [...message.stops.map(stop => t('roadTripStopIssue.' + stop.reason, { name: stop.name })), t('roadTripIncomplete')].join('\n');
    case 'destinationAmbiguous':
      return message.options.length
        ? t(message.roadTrip ? 'roadTripAmbiguousWithOptions' : 'destinationAmbiguousWithOptions', { options: message.options.join('\n') })
        : t(message.roadTrip ? 'roadTripAmbiguous' : 'destinationAmbiguous');
    case 'programReady':
      return message.originCity
        ? t(message.transportMode === 'bicycle' ? 'roadBicyclePlanReady' : 'roadPlanReady', { from: message.originCity, to: message.city, days: dayCount(message.days) })
        : t('programReady', { city: message.city, program: programDuration(message.days, message.transportMode) });
    case 'directions':
      return message.originCity
        ? t('routeSummary', { from: message.originCity, to: message.city })
        : t('citySummary', { city: message.city });
    case 'placeUpdated':
      return t('placeUpdated', { day: message.day });
    case 'roadTripOffers':
    case 'roadTripUnchanged':
    case 'clarifyRequest':
    case 'clarifyPlace':
    case 'clarifyDuration':
    case 'clarifyIntercityBicycle':
    case 'requestUnsupported':
    case 'dialogUnavailable':
    case 'dialogCancelled':
    case 'borderlessCancelled':
    case 'borderDocuments':
    case 'borderDataIncomplete':
    case 'alreadyBorderless':
    case 'borderlessReady':
    case 'placeUpdateFailed':
    case 'clarify':
    case 'destinationNotFound':
    case 'locationUnavailable':
      return t(message.reply);
    default:
      return t('feedback.' + message.reply);
  }
}

function actOnCalculationMessage() {
  if (typing.value) {
    cancel();
  }
  else {
    void build();
  }
}

async function showDay(day: number) {
  selectedDay.value = String(day);
  mapFocus.value = undefined;
  view.value = 'map';
  await nextTick();
  const tab = mapPanel.value?.querySelector<HTMLInputElement>('.planner-days input:checked');
  tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (narrower.value) {
    const target = tab ?? plannerShell.value?.querySelector<HTMLInputElement>('.planner-view input:checked');
    target?.focus({ preventScroll: true });
  }
}

function showPlace(day: number, place: AiTripSuggestedPlace) {
  void showDay(day);
  mapSelection.value = { kind: 'poi', id: place.id };
  mapFocus.value = { ...mapSelection.value, position: place.position };
}

function stopOptions(day: NonNullable<typeof preview.value>['days'][number]) {
  return day.stops.flatMap((stop, index) => stop.can_insert_after === false || (day.driving_duration_s && index === 0) || stop.id === placement.value?.placeId
    ? []
    : [{
        value: stop.id,
        label: t('numberedStop', { number: index + 1, name: stop.name }),
      }]);
}

async function choosePosition(day: number, place: { id: string; name: string }, moving: boolean, event: MouseEvent) {
  placementTrigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined;
  placement.value = {
    day,
    placeId: place.id,
    name: place.name,
    moving,
  };
  afterStop.value = [];
  await nextTick();
  const form = placementForm.value?.[0];
  form?.scrollIntoView({ block: 'center', inline: 'nearest' });
  form?.querySelector('button')?.focus({ preventScroll: true });
}

function clearPlacement(restoreFocus = false) {
  if (restoreFocus) {
    placementTrigger?.focus({ preventScroll: true });
  }
  placementTrigger = undefined;
  placement.value = undefined;
  afterStop.value = [];
}

async function submitPlacement(event: SubmitEvent) {
  const selection = placement.value;
  const anchor = afterStop.value[0];
  if (!selection || !anchor) {
    return;
  }
  const day = event.currentTarget instanceof HTMLElement ? event.currentTarget.closest('.planner-day') : null;
  if (await placeAfter(selection.day, selection.placeId, anchor)) {
    clearPlacement();
    await nextTick();
    day?.querySelector<HTMLElement>('h4')?.focus({ preventScroll: true });
  }
}

function openSuggestedPlace(place: AiTripSuggestedPlace) {
  placeDetails.value = {
    id: place.id,
    name: place.name,
    category: t('category.' + place.category),
    position: place.position,
    osmSource: sourceHref(place.source_url),
    kind: 'poi',
  };
}

function openRouteStop(stop: { id: string; name: string; position: LonLat; source_url?: string }) {
  const osmSource = sourceHref(stop.source_url);
  if (osmSource) {
    placeDetails.value = {
      id: stop.id,
      name: stop.name,
      category: t('routeStop'),
      position: stop.position,
      osmSource,
      kind: 'point',
    };
  }
}

function selectPoint(selection: MapSelection) {
  if (selection.kind === 'point' || selection.kind === 'poi') {
    mapSelection.value = selection;
  }
  if (selection.kind === 'point') {
    const [day, id] = selection.id.split(':');
    const stop = shownDays.value.find(item => String(item.day) === day)?.stops.find(candidate => candidate.id === id);
    if (stop) {
      openRouteStop(stop);
    }
  }
  else if (selection.kind === 'poi') {
    const place = shownDays.value.flatMap(day => day.suggestions ?? []).find(candidate => candidate.id === selection.id);
    if (place) {
      openSuggestedPlace(place);
    }
  }
}

async function restart() {
  reset();
  clearPlacement();
  view.value = 'plan';
  await nextTick();
  composer.value?.querySelector('input')?.focus({ preventScroll: true });
}

function distance(meters: number) {
  const useKilometers = meters >= 1000;
  return new Intl.NumberFormat(locale.value, {
    style: 'unit',
    unit: useKilometers ? 'kilometer' : 'meter',
    maximumFractionDigits: useKilometers ? 1 : 0,
  }).format(useKilometers ? meters / 1000 : meters);
}

function currencyAmount(amount: number, currency: string) {
  return new Intl.NumberFormat(locale.value, { style: 'currency', currency }).format(amount);
}

function budgetLineLabel(line: NonNullable<typeof roadBudget.value>['lines'][number]) {
  return t(line.category === 'food' && line.status === 'estimated'
    ? 'roadTripBudgetLunches'
    : 'roadTripBudgetCategory.' + line.category);
}

function externalSourceHref(source?: string) {
  if (!source || !URL.canParse(source)) {
    return undefined;
  }
  const url = new URL(source);
  return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
}

function budgetCheckedDate(value?: string) {
  const timestamp = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(timestamp) ? new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }).format(timestamp) : undefined;
}

function crossingCalendarDate(value?: string) {
  const timestamp = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(timestamp)
    ? new Intl.DateTimeFormat(locale.value, { dateStyle: 'long', timeZone: 'UTC' }).format(timestamp)
    : undefined;
}

function crossingReplyText({ name, date, status, question, planned_opening, max_vehicle_mass_kg }: Extract<Message, { reply: 'crossingStatus' }>['crossing']) {
  const day = crossingCalendarDate(date);
  const title = [name, day].filter(Boolean).join(' · ');
  if (question) {
    return [name || (day ? t('crossingRequestedDate', { date: day }) : undefined), t('crossingQuestion.' + question)].filter(Boolean).join('\n');
  }
  const planned = crossingCalendarDate(planned_opening);
  const statusText = status === 'planned' && planned
    ? t('crossingPlannedOpening', { date: planned })
    : t('crossingStatus.' + status);
  const mass = max_vehicle_mass_kg && new Intl.NumberFormat(locale.value, { style: 'unit', unit: 'kilogram' }).format(max_vehicle_mass_kg);
  return [
    title,
    statusText,
    mass ? t('crossingMassLimit', { mass }) : undefined,
    status === 'reported_open' || status === 'scheduled' ? t('crossingRouteCheck') : undefined,
  ].filter(Boolean).join('\n');
}

function detourText(placeId: string) {
  const detour = roadDetours.value.get(placeId);
  return detour
    ? t('roadTripDetourDetail', {
        fromRoute: distance(detour.distance_from_route_m),
        extra: distance(detour.added_distance_m),
      })
    : undefined;
}

function duration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes >= 60
    ? t('durationHours', { hours: Math.trunc(minutes / 60), minutes: minutes % 60 })
    : t('duration', { minutes });
}

function visitDuration(minutes: number) {
  return minutes % 60 === 0 ? t('roadTripVisitHours', { hours: minutes / 60 }) : duration(minutes * 60);
}

function dayCount(count: number) {
  return t('dayCount.' + plural.value.select(count), { count });
}

function programDuration(days: number, transportMode: PlannerTransportMode) {
  if (transportMode === 'bicycle') {
    return t('bicycleDays', { days: dayCount(days) });
  }
  return days === 3 ? t('defaultWalkingDays') : t('walkingDays.' + plural.value.select(days), { count: days });
}

function dayDuration(day: NonNullable<typeof preview.value>['days'][number]) {
  const times = [];
  if (day.driving_duration_s) {
    times.push(t('drivingTime', { time: duration(day.driving_duration_s) }));
  }
  if (day.ferry_duration_s) {
    times.push(t('ferryTime', { time: duration(day.ferry_duration_s) }));
  }
  if (day.ferry_wait_duration_s) {
    times.push(t('ferryWait', { time: duration(day.ferry_wait_duration_s) }));
  }
  if (day.walking_duration_s) {
    times.push(t('walkingTime', { time: duration(day.walking_duration_s) }));
  }
  if (day.cycling_duration_s || (!times.length && preview.value?.transport_mode === 'bicycle')) {
    times.push(t('cyclingTime', { time: duration(day.cycling_duration_s ?? day.duration_s) }));
  }
  return times.length ? times.join(' · ') : duration(day.duration_s);
}

function sourceHref(source?: string) {
  if (!source || !URL.canParse(source)) {
    return undefined;
  }
  const url = new URL(source);
  return url.origin === 'https://www.openstreetmap.org' && !url.username && !url.password
    && /^\/(?:node|way|relation)\/\d+$/u.test(url.pathname)
    ? url.origin + url.pathname
    : undefined;
}
</script>

<template>
  <UiDialog
    v-model="open"
    class="planner-dialog"
    layout="landscape"
    :persistent="operation === 'save'"
    size="xlarge"
    :title="$t('workspace.aiAssistant')"
  >
    <div v-if="open" ref="plannerShell" class="planner-shell">
      <UiSegmented
        v-if="narrower && !collectingRoadTrip"
        v-model="view"
        class="planner-view"
        :label="t('viewPicker')"
        :options="viewOptions"
        variant="tabs"
      />
      <div class="planner-grid" :data-road-trip="collectingRoadTrip || undefined">
        <section
          v-show="collectingRoadTrip || !narrower || view === 'plan'"
          :aria-label="t('plan')"
          class="planner-chat"
        >
          <UiScrollArea ref="scroll" class="planner-scroll">
            <div
              ref="transcript"
              :aria-label="t('transcript')"
              class="planner-messages"
              role="log"
            >
              <PlannerMessage :author="t('plannerName')">{{ t('welcome') }}</PlannerMessage>
              <template v-for="(message, index) in messages" :key="index">
                <PlannerMessage
                  v-if="message.author === 'user'"
                  :author="member?.display_name || t('traveler')"
                  :avatar-url="member?.avatar?.url"
                  own
                >
                  {{ message.text }}
                </PlannerMessage>
                <PlannerMessage
                  v-else
                  :action="canRetryPreview && index === messages.length - 1 && message.reply === feedback ? retryAction : undefined"
                  :author="t('plannerName')"
                  @action="build"
                >
                  {{ replyText(message) }}
                  <template
                    v-if="(message.reply === 'crossingStatus' && (message.crossing.departures?.length || message.crossing.source))
                      || (message.reply === 'roadTrip' && message.ferryOffer && index === latestRoadTripReply)
                      || index === ferryFallbackMessage
                      || (index === stopOffersMessage && stopOffers.length) || index === stopOptionsMessage"
                    #details
                  >
                    <div v-if="message.reply === 'crossingStatus'" class="planner-crossing-details">
                      <template v-if="message.crossing.departures?.length">
                        <small class="tk-muted">{{ t('crossingDepartures') }}</small>
                        <ul class="planner-crossing-departures" role="list">
                          <li v-for="departure in message.crossing.departures" :key="departure.from + departure.to + departure.time">
                            {{ t('crossingDeparture', departure) }}
                          </li>
                        </ul>
                      </template>
                      <div v-if="message.crossing.source" class="planner-crossing-source">
                        <a
                          v-if="externalSourceHref(message.crossing.source.url)"
                          class="tk-text-link"
                          :href="externalSourceHref(message.crossing.source.url)"
                          rel="noopener noreferrer"
                          target="_blank"
                        >{{ t('crossingSource', { name: message.crossing.source.name }) }}</a>
                        <span v-else>{{ t('crossingSource', { name: message.crossing.source.name }) }}</span>
                        <small v-if="crossingCalendarDate(message.crossing.source.published_on)" class="tk-muted">
                          {{ t('crossingPublished', { date: crossingCalendarDate(message.crossing.source.published_on) }) }}
                        </small>
                        <small v-if="budgetCheckedDate(message.crossing.source.checked_at)" class="tk-muted">
                          {{ t('crossingChecked', { date: budgetCheckedDate(message.crossing.source.checked_at) }) }}
                        </small>
                      </div>
                    </div>
                    <div v-else-if="message.reply === 'roadTrip' && message.ferryOffer" class="planner-road-offer-actions">
                      <UiButton
                        :disabled="Boolean(operation || confirmation || sessionBlocked)"
                        variant="primary"
                        @click="submitRoadTripAction($event, () => send('Добавь автомобильный паром'))"
                      >{{ t('roadTripUseFerry') }}</UiButton>
                      <UiButton
                        :disabled="Boolean(operation || confirmation || sessionBlocked)"
                        variant="ghost"
                        @click="submitRoadTripAction($event, () => send('Продолжить без парома'))"
                      >{{ t('roadTripSkipFerry') }}</UiButton>
                    </div>
                    <div v-else-if="index === ferryFallbackMessage" class="planner-road-offer-actions">
                      <UiButton
                        :disabled="Boolean(operation || confirmation || sessionBlocked)"
                        variant="secondary"
                        @click="submitRoadTripAction($event, () => send('Продолжить без парома'))"
                      >{{ t('roadTripSkipFerry') }}</UiButton>
                    </div>
                    <template v-else-if="index === stopOffersMessage">
                      <ul :aria-label="t('roadTripOffers')" class="planner-road-offers">
                        <li v-for="offer in stopOffers" :key="offer.place_id">
                          <UiButton
                            :aria-pressed="selectedStopOffers.includes(offer.place_id)"
                            class="planner-road-offer"
                            :disabled="!canUseStopOffers"
                            variant="secondary"
                            @click="toggleStopOffer(offer.place_id)"
                          >
                            <span>{{ offer.name }}</span>
                            <UiIcon v-if="selectedStopOffers.includes(offer.place_id)" aria-hidden="true" name="check" />
                          </UiButton>
                          <div class="planner-road-offer-info tk-muted">
                            <small>{{ t('roadTripOfferExtra', { distance: distance(offer.added_distance_m) }) }}</small>
                            <a
                              v-if="sourceHref(offer.source_url)"
                              :aria-label="t('roadTripOfferSourceLabel', { name: offer.name })"
                              class="tk-text-link"
                              :href="sourceHref(offer.source_url)"
                              rel="noreferrer noopener"
                              target="_blank"
                            >{{ t('roadTripOfferSource') }}</a>
                          </div>
                        </li>
                      </ul>
                      <div class="planner-road-offer-actions">
                        <UiButton
                          :disabled="!canUseStopOffers || !selectedStopOffers.length"
                          variant="primary"
                          @click="submitRoadTripAction($event, () => applyStopOffers(selectedStopOffers))"
                        >
                          {{ t('roadTripAddOffers') }}
                        </UiButton>
                        <UiButton
                          :disabled="!canUseStopOffers"
                          variant="ghost"
                          @click="submitRoadTripAction($event, () => applyStopOffers([]))"
                        >
                          {{ t('roadTripContinueTransit') }}
                        </UiButton>
                      </div>
                    </template>
                    <template v-else-if="message.reply === 'roadTripIncomplete'">
                      <div
                        v-for="stop in message.stops.filter(item => item.options?.length)"
                        :key="stop.name"
                        :aria-label="t('roadTripStopOptions', { name: stop.name })"
                        class="planner-road-offer-actions"
                        role="group"
                      >
                        <UiButton
                          v-for="option in stop.options"
                          :key="option"
                          :aria-label="t('roadTripStopOption', { name: stop.name, option })"
                          :disabled="Boolean(operation || confirmation || sessionBlocked)"
                          variant="secondary"
                          @click="submitRoadTripAction($event, () => refineRoadStop(stop.name, option))"
                        >
                          {{ option }}
                        </UiButton>
                      </div>
                    </template>
                  </template>
                </PlannerMessage>
              </template>
              <PlannerMessage
                v-if="typing || expired"
                :action="typing ? cancellationAction : retryAction"
                :author="t('plannerName')"
                :class="{ 'planner-typing': typing }"
                @action="actOnCalculationMessage"
              >
                {{ calculationMessage }}
              </PlannerMessage>
            </div>
          </UiScrollArea>

          <section v-if="preview" class="planner-program" :data-expanded="programExpanded">
            <h3 :id="programTitleId" ref="programHeading">
              <UiButton
                :aria-controls="programPanelId"
                :aria-expanded="programExpanded"
                class="planner-program-toggle"
                variant="ghost"
                @click="programExpanded = !programExpanded"
              >
                <span>{{ planTitle }}</span>
                <template #trailing>
                  <PhCaretUp aria-hidden="true" class="planner-program-caret" />
                </template>
              </UiButton>
            </h3>
            <div
              :id="programPanelId"
              ref="programPanel"
              class="planner-program-panel"
              :inert="!programExpanded"
            >
              <div class="planner-program-clip">
                <UiScrollArea
                  :aria-labelledby="programTitleId"
                  class="planner-program-details"
                  role="region"
                  tabindex="0"
                >
                  <header>
                    <p v-if="preview.country" class="tk-muted">{{ preview.country }}</p>
                    <p v-if="roadTrip?.requested_days !== undefined && roadTrip.requested_days !== preview.days.length" class="tk-muted">
                      {{ t('roadTripRequestedDays', { days: dayCount(roadTrip.requested_days) }) }}
                    </p>
                    <p v-if="roadTrip?.requested_stops_added_m" class="tk-muted">
                      {{ t(roadTrip.requested_stops_added_m > 0 ? 'roadTripRequestedStopsExtra' : 'roadTripRequestedStopsShorter', {
                        distance: distance(Math.abs(roadTrip.requested_stops_added_m)),
                      }) }}
                    </p>
                    <p v-if="roadTrip?.detours.length" class="tk-muted">{{ t('roadTripDetourAvailability') }}</p>
                    <p v-else-if="roadTrip?.sightseeing_requested" class="tk-muted">{{ t('roadTripNoVerifiedDetours') }}</p>
                    <p class="tk-muted">{{ t(isRoadTrip || preview.origin_city ? 'estimatedDrive' : preview.transport_mode === 'bicycle' ? 'estimatedBicycle' : 'estimate') }}</p>
                    <p v-if="preview.overnight_base_unavailable" class="tk-muted">{{ t('overnightBaseUnavailable') }}</p>
                  </header>
                  <PlannerBorderNotice
                    v-if="preview.borders?.length || preview.border_data === 'incomplete'"
                    :key="preview.version_id"
                    :borders="preview.borders ?? []"
                    :incomplete="preview.border_data === 'incomplete'"
                  />
                  <section v-if="roadBudget" class="planner-day planner-road-budget">
                    <h4>{{ t('roadTripBudgetTitle') }}</h4>
                    <p v-if="roadBudget.requested_amount !== undefined && roadBudget.currency">
                      {{ t(roadBudget.limit ? 'roadTripBudgetLimit' : 'roadTripBudget', { amount: currencyAmount(roadBudget.requested_amount, roadBudget.currency) }) }}
                    </p>
                    <p>{{ t('roadTripBudgetNights', { count: roadBudget.nights }) }}</p>
                    <p :class="roadBudget.status === 'partial' ? 'tk-muted' : 'planner-budget-warning'">
                      {{ t('roadTripBudgetStatus.' + roadBudget.status) }}
                    </p>
                    <dl class="planner-budget-lines">
                      <div
                        v-for="line in roadBudget.lines"
                        :key="line.category"
                        :class="{
                          'planner-budget-accommodation': line.category === 'accommodation',
                          'planner-budget-food': line.category === 'food',
                          'planner-budget-visits': line.category === 'visits',
                          'planner-budget-road-fees': line.category === 'road_fees',
                        }"
                      >
                        <dt>{{ budgetLineLabel(line) }}</dt>
                        <dd>
                          <span v-if="line.category === 'visits' && line.status === 'estimated' && line.amount === 0 && !line.entered_by_traveler">
                            {{ t('roadTripBudgetLine.free') }}
                          </span>
                          <span v-else-if="line.status === 'estimated' && line.amount !== undefined && roadBudget.currency">
                            {{ t('roadTripBudgetLine.estimated', { amount: currencyAmount(line.amount, roadBudget.currency) }) }}
                          </span>
                          <span v-else class="tk-muted">{{ t(line.status === 'excluded'
                            ? (line.category === 'fuel' || line.category === 'food' ? 'roadTripBudgetLine.excluded' : 'roadTripBudgetLine.notNeeded')
                            : 'roadTripBudgetLine.unknown') }}</span>
                          <small
                            v-if="line.category === 'accommodation' && line.status === 'estimated' && accommodationBasis"
                            class="tk-muted"
                          >
                            {{ accommodationBasis }}
                          </small>
                          <small
                            v-else-if="line.category === 'accommodation' && line.status === 'unknown' && roadBudget.accommodation_inputs_needed"
                            class="tk-muted"
                          >
                            {{ t('roadTripAccommodationExample') }}
                          </small>
                          <small v-else-if="line.category === 'food' && line.status === 'estimated' && foodBasis" class="tk-muted">
                            {{ foodBasis }}
                          </small>
                          <small
                            v-else-if="line.category === 'food' && line.status === 'unknown' && roadBudget.food_inputs_needed"
                            class="tk-muted"
                          >
                            {{ t('roadTripFoodExample') }}
                          </small>
                          <small v-if="line.entered_by_traveler" class="tk-muted">
                            {{ t('roadTripBudgetTraveler') }}
                          </small>
                          <small v-if="line.quantity !== undefined && line.unit" class="tk-muted">
                            {{ t('roadTripBudgetQuantity', { amount: new Intl.NumberFormat(locale).format(line.quantity), unit: t(line.unit === 'kwh' ? 'roadTripElectricUnit' : 'roadTripFuelUnit') }) }}
                          </small>
                          <small v-if="budgetCheckedDate(line.checked_at)" class="tk-muted">
                            {{ t('roadTripBudgetChecked', { date: budgetCheckedDate(line.checked_at) }) }}
                          </small>
                          <a
                            v-if="externalSourceHref(line.source_url)"
                            :aria-label="t('roadTripBudgetSourceLabel', { category: budgetLineLabel(line) })"
                            class="tk-text-link"
                            :href="externalSourceHref(line.source_url)"
                            rel="noreferrer noopener"
                            target="_blank"
                          >{{ t('roadTripBudgetSource') }}</a>
                        </dd>
                        <dd v-if="line.category === 'road_fees' && roadBudget.road_toll" class="planner-budget-road-fee-details">
                          <small class="tk-muted">{{ t('roadTripTollStatus.' + roadBudget.road_toll) }}</small>
                          <a
                            v-if="roadBudget.road_toll === 'present' && externalSourceHref(roadBudget.road_tariff_url)"
                            class="tk-text-link"
                            :href="externalSourceHref(roadBudget.road_tariff_url)"
                            rel="noreferrer noopener"
                            target="_blank"
                          >{{ t('roadTripRoadTariffs') }}</a>
                          <small v-if="roadBudget.road_toll === 'present' && line.status === 'unknown'" class="tk-muted">
                            {{ t('roadTripTollExample') }}
                          </small>
                        </dd>
                        <dd v-if="line.category === 'visits' && roadBudget.visit_costs?.length" class="planner-budget-visit-details">
                          <ul class="planner-budget-visit-list" role="list">
                            <li v-for="(visit, index) in roadBudget.visit_costs" :key="index">
                              <span>{{ visit.name }}</span>
                              <span v-if="visit.amount === 0" class="planner-budget-visit-amount">{{ t('roadTripBudgetLine.free') }}</span>
                              <span v-else-if="visit.amount !== undefined && visit.currency" class="planner-budget-visit-amount">
                                {{ t('roadTripBudgetLine.estimated', { amount: currencyAmount(visit.amount, visit.currency) }) }}
                              </span>
                              <span v-else class="planner-budget-visit-amount tk-muted">{{ t('roadTripBudgetLine.unknown') }}</span>
                              <div v-if="budgetCheckedDate(visit.checked_at) || externalSourceHref(visit.source_url)" class="planner-budget-visit-source">
                                <small v-if="budgetCheckedDate(visit.checked_at)" class="tk-muted">
                                  {{ t('roadTripBudgetChecked', { date: budgetCheckedDate(visit.checked_at) }) }}
                                </small>
                                <a
                                  v-if="externalSourceHref(visit.source_url)"
                                  :aria-label="t('roadTripBudgetSourceLabel', { category: visit.name })"
                                  class="tk-text-link"
                                  :href="externalSourceHref(visit.source_url)"
                                  rel="noreferrer noopener"
                                  target="_blank"
                                >{{ t('roadTripBudgetSource') }}</a>
                              </div>
                            </li>
                          </ul>
                          <small v-if="line.status === 'unknown'" class="tk-muted">{{ t('roadTripVisitCostExample') }}</small>
                        </dd>
                      </div>
                    </dl>
                    <p v-if="roadBudget.estimated_subtotal !== undefined && roadBudget.currency">
                      <strong>{{ t('roadTripBudgetKnownTotal', { amount: currencyAmount(roadBudget.estimated_subtotal, roadBudget.currency) }) }}</strong>
                    </p>
                    <section v-if="roadBudget.affordability && roadBudget.currency" class="planner-budget-affordability">
                      <p><strong>{{ t('roadTripBudgetRemaining', { amount: currencyAmount(roadBudget.affordability.remaining_amount, roadBudget.currency) }) }}</strong></p>
                      <p v-if="roadBudget.affordability.unknown_expenses" class="tk-muted">{{ t('roadTripBudgetUnknownRemainder') }}</p>
                      <p v-if="roadBudget.affordability.lunch_ceiling_per_person !== undefined">
                        {{ t('roadTripBudgetLunchCeiling', { amount: currencyAmount(roadBudget.affordability.lunch_ceiling_per_person, roadBudget.currency) }) }}
                      </p>
                      <template v-if="roadBudget.affordability.lodging_options.length">
                        <p>{{ t('roadTripBudgetLodgingOptions') }}</p>
                        <p class="tk-muted">{{ t('roadTripBudgetLodgingDisclaimer') }}</p>
                        <ul class="planner-budget-visit-list" role="list">
                          <li v-for="option in roadBudget.affordability.lodging_options" :key="option.accommodation_class">
                            <span>{{ t('roadTripAccommodationClass.' + option.accommodation_class) }}</span>
                            <strong>{{ t('roadTripBudgetLine.estimated', { amount: currencyAmount(option.estimated_total, roadBudget.currency) }) }}</strong>
                            <div class="planner-budget-visit-source">
                              <small v-if="budgetCheckedDate(option.checked_at)" class="tk-muted">
                                {{ t('roadTripBudgetChecked', { date: budgetCheckedDate(option.checked_at) }) }}
                              </small>
                              <a
                                v-if="externalSourceHref(option.source_url)"
                                :aria-label="t('roadTripBudgetSourceLabel', { category: t('roadTripAccommodationClass.' + option.accommodation_class) })"
                                class="tk-text-link"
                                :href="externalSourceHref(option.source_url)"
                                rel="noopener noreferrer"
                                target="_blank"
                              >{{ t('roadTripBudgetSource') }}</a>
                            </div>
                          </li>
                        </ul>
                      </template>
                    </section>
                  </section>
                  <section
                    v-for="day in preview.days"
                    :key="day.day"
                    :aria-label="t('day', { day: day.day })"
                    class="planner-day"
                    :data-active="selectedDay === String(day.day) || undefined"
                  >
                    <header class="planner-day-header">
                      <div class="planner-day-copy">
                        <h4 tabindex="-1">{{ t('day', { day: day.day }) }} · {{ day.area }}</h4>
                        <p class="tk-muted">
                          {{ distance(day.distance_m) }} · {{ dayDuration(day) }}
                        </p>
                      </div>
                      <UiButton
                        :aria-label="t('dayMap', { day: day.day })"
                        variant="ghost"
                        @click="showDay(day.day)"
                      >
                        {{ t('onMap') }}
                      </UiButton>
                    </header>
                    <ol class="planner-stops">
                      <li v-for="stop in day.stops" :key="stop.id">
                        <UiButton
                          v-if="sourceHref(stop.source_url)"
                          aria-haspopup="dialog"
                          class="planner-place-name"
                          size="sm"
                          variant="ghost"
                          @click="openRouteStop(stop)"
                        >
                          {{ stop.name }}
                        </UiButton>
                        <span v-else>{{ stop.name }}</span>
                        <small v-if="roadDetours.has(stop.id)" class="planner-stop-detour tk-muted">
                          {{ detourText(stop.id) }}
                        </small>
                        <small v-if="stop.visit_minutes !== undefined" class="planner-stop-detour tk-muted">
                          {{ t('roadTripVisit', { time: visitDuration(stop.visit_minutes) }) }}
                        </small>
                        <UiButton
                          v-if="stop.can_reposition && !isRoadTrip"
                          :aria-label="t('movePlace', { name: stop.name })"
                          :disabled="!canAdd"
                          size="sm"
                          variant="ghost"
                          @click="choosePosition(day.day, stop, true, $event)"
                        >
                          {{ t('move') }}
                        </UiButton>
                      </li>
                    </ol>
                    <template v-for="(segment, index) in day.segments" :key="index">
                      <FerrySchedule
                        v-if="segment.ferry"
                        class="planner-ferry-schedule"
                        :day-date="day.local_date"
                        :schedule="segment.ferry"
                      />
                    </template>
                    <div v-if="!day.driving_duration_s || day.walking_duration_s || day.cycling_duration_s" class="planner-nearby">
                      <h5>{{ t('suggestions') }}</h5>
                      <ul v-if="day.suggestions?.length" :aria-label="t('suggestions')" class="planner-suggestions">
                        <li v-for="place in day.suggestions" :key="place.id" class="planner-suggestion">
                          <div class="planner-suggestion-copy">
                            <UiButton
                              aria-haspopup="dialog"
                              class="planner-place-name"
                              size="sm"
                              variant="ghost"
                              @click="openSuggestedPlace(place)"
                            >
                              {{ place.name }}
                            </UiButton>
                            <small class="tk-muted">{{ t('category.' + place.category) }}</small>
                            <PlannerPlaceFacts compact :facts="placeFacts.get(place.id)" />
                          </div>
                          <UiButton
                            :aria-label="t('showPlace', { name: place.name })"
                            icon-only
                            :title="t('showPlace', { name: place.name })"
                            variant="ghost"
                            @click="showPlace(day.day, place)"
                          >
                            <UiIcon name="mapPin" />
                          </UiButton>
                          <UiButton
                            v-if="!isRoadTrip"
                            :aria-label="t('addPlace', { name: place.name })"
                            :disabled="!canAdd"
                            icon-only
                            :title="t('addPlace', { name: place.name })"
                            @click="choosePosition(day.day, place, false, $event)"
                          >
                            <UiIcon name="plus" />
                          </UiButton>
                        </li>
                      </ul>
                      <p v-else class="tk-muted">{{ t('emptySuggestions') }}</p>
                    </div>
                    <form
                      v-if="!isRoadTrip && placement?.day === day.day"
                      ref="placementForm"
                      class="planner-placement"
                      @submit.prevent="submitPlacement"
                    >
                      <strong>{{ placement.name }}</strong>
                      <UiSelect
                        v-model="afterStop"
                        :disabled="Boolean(operation)"
                        :label="t('afterStop')"
                        :options="stopOptions(day)"
                        :placeholder="t('chooseStop')"
                      />
                      <div class="planner-placement-actions">
                        <UiButton :disabled="Boolean(operation)" variant="ghost" @click="clearPlacement(true)">
                          {{ t('dismissPlacement') }}
                        </UiButton>
                        <UiButton :disabled="!canAdd || !afterStop.length" type="submit" variant="primary">
                          {{ t(placement.moving ? 'move' : 'add') }}
                        </UiButton>
                      </div>
                    </form>
                    <p aria-live="polite" class="planner-recalculated tk-muted">
                      {{ recalculatedDay === day.day ? t('recalculated', { day: day.day }) : '' }}
                    </p>
                  </section>
                </UiScrollArea>
              </div>
            </div>
          </section>

          <form
            ref="composer"
            class="planner-composer"
            novalidate
            @submit.prevent="send(prompt)"
          >
            <UiTextField
              v-model="prompt"
              autocomplete="off"
              :disabled="Boolean(operation || confirmation || sessionBlocked)"
              :error="promptError"
              :label="t('input')"
              :maxlength="plannerPromptLimit"
              name="planner-message"
              required
              @blur="touched = !operation"
            />
            <UiButton
              :aria-label="t('send')"
              :disabled="!canSend"
              icon-only
              type="submit"
              variant="primary"
            >
              <UiIcon name="paperPlane" />
            </UiButton>
          </form>
        </section>

        <section
          v-if="!collectingRoadTrip && (!narrower || view === 'map')"
          ref="mapPanel"
          :aria-label="mapLabel"
          class="planner-map"
        >
          <UiSegmented
            v-if="preview && preview.days.length > 1"
            v-model="selectedDay"
            class="planner-days"
            :label="t('dayPicker')"
            :options="dayOptions"
            variant="tabs"
          />
          <div class="planner-map-body">
            <RouteMap
              v-if="preview"
              :center="mapCenter"
              :focus="mapFocus"
              kit-zoom
              loading-view="surface"
              :points="points"
              :pois="pois"
              :route-key="routeKey"
              :selection="mapSelection"
              :style-url="routeMapStyle || undefined"
              :tracks="tracks"
              :unavailable-text="t('unavailableMap')"
              @select="selectPoint"
            />
            <UiSkeleton v-else-if="operation === 'preview'" class="planner-map-skeleton" />
            <p v-else class="planner-map-note">{{ t('mapEmpty') }}</p>
            <p v-if="hasFerryOnMap" class="planner-ferry-legend tk-map-controls-surface">
              <UiIcon name="boat" />
              {{ t('ferryMapLegend') }}
            </p>
          </div>
          <div v-if="narrower" aria-live="polite" class="planner-map-feedback">
            <PlannerMessage
              v-if="calculationMessage"
              :action="typing ? cancellationAction : retryAction"
              :author="t('plannerName')"
              :class="{ 'planner-typing': typing }"
              @action="actOnCalculationMessage"
            >
              {{ calculationMessage }}
            </PlannerMessage>
          </div>
        </section>
      </div>

      <div v-if="status" class="planner-actions-context">
        <UiStatus :tone="statusTone">
          {{ status }}
        </UiStatus>
      </div>
      <footer class="planner-actions">
        <UiButton
          v-if="messages.length && !operation && !confirmation"
          class="planner-restart"
          size="sm"
          variant="ghost"
          @click="restart"
        >
          {{ t('startOver') }}
        </UiButton>
        <UiButton
          v-if="!collectingRoadTrip"
          class="planner-save"
          :disabled="!canSave"
          :loading="operation === 'save'"
          variant="primary"
          @click="save"
        >
          {{ t(confirmation ? 'openDraft' : 'save') }}
        </UiButton>
      </footer>
      <PlannerPlaceDetails
        v-if="placeDetails"
        :key="placeDetails.id"
        :category="placeDetails.category"
        :facts="placeFacts.get(placeDetails.id)"
        :name="placeDetails.name"
        :osm-source="placeDetails.osmSource"
        :position="placeDetails.position"
        :request-state="placeRequestState"
        @close="placeDetails = undefined"
      />
    </div>
  </UiDialog>
</template>

<style scoped src="./ai-trip-planner.css"></style>
