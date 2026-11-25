export type AdminSection = 'overview' | 'moderation' | 'people' | 'content' | 'analytics' | 'system' | 'audit';

export const sections = {
  overview: { title: 'Обзор', icon: 'overview' },
  moderation: { title: 'Модерация', icon: 'shield', description: 'Проверь публикации и обращения по материалам Тру-ла-ла.' },
  people: { title: 'Пользователи', icon: 'people', description: 'Аккаунты путешественников и организации платформы.' },
  content: { title: 'Контент', icon: 'content', description: 'Материалы каталога и справочники редактора.' },
  analytics: { title: 'Аналитика', icon: 'chart', description: 'События публикации путешествий и редактирования маршрутов.' },
  system: { title: 'Система', icon: 'system', description: 'Фоновые задачи и состояние сервисов Тру-ла-ла.' },
  audit: { title: 'Журнал действий', icon: 'audit', description: 'Результаты модерации, действия администраторов и операции системы.' },
} satisfies Record<AdminSection, { title: string; icon: string; description?: string }>;

export const sectionGroups: readonly AdminSection[][] = [['overview'], ['moderation', 'people', 'content'], ['analytics', 'system', 'audit']];

export const tabs: Partial<Record<AdminSection, string[]>> = {
  moderation: ['Места', 'Путешествия', 'Фото и аватары', 'Отзывы', 'Жалобы'],
  people: ['Пользователи', 'Организации'],
  content: ['Баннеры и обложки', 'Справочники'],
  system: ['Фоновые задачи', 'Интеграции'],
};

export const dictionaries = ['Типы мест', 'Типы дорог', 'Транспорт', 'Сложность'];
export const reviewIcons = ['pin', 'trip', 'content', 'chat', 'shield'];

export const statusText = {
  pending: ['На проверке', 'amber'],
  approved: ['Одобрено', 'green'],
  rejected: ['Отклонено', 'red'],
  active: ['Активен', 'green'],
  blocked: ['Заблокирован', 'red'],
  unverified: ['Ждёт проверки', 'amber'],
  published: ['Опубликовано', 'green'],
  draft: ['Черновик', ''],
  failed: ['Ошибка', 'red'],
  running: ['В процессе', 'amber'],
  complete: ['Завершено', 'green'],
  connected: ['Доступно', 'green'],
  degraded: ['Требует внимания', 'amber'],
  hidden: ['Скрыто', ''],
} as const;

export type RecordStatus = keyof typeof statusText;
export type AdminRecord = {
  id: string;
  name: string;
  kind?: number | string;
  image?: string;
  status?: RecordStatus;
  date?: string;
  description?: string;
  author?: string;
  region?: string;
  subject?: string;
  email?: string;
  note?: string;
  detail?: string;
  coords?: string;
  code?: string;
  type?: string;
  object?: string;
  actor?: string;
  reason?: string;
  monitor?: boolean;
};

export type AdminData = Record<'reviews' | 'people' | 'organizations' | 'assets' | 'dictionaries' | 'tasks' | 'integrations' | 'audit', AdminRecord[]>;

export function demoData(): AdminData {
  return {
    reviews: [
      {
        id: 'm1',
        name: 'Берёзовая роща',
        region: 'Томск',
        kind: 0,
        subject: 'Публикация места',
        author: 'Анна Миронова',
        date: 'Сегодня, 10:42',
        image: 'grove.webp',
        coords: '56.4738, 84.9616',
        status: 'pending',
        description: 'Новая точка у входа в рощу. Автор указал доступ с пешеходной дорожки и добавил фотографию.',
      },
      {
        id: 'm2',
        name: 'Памятник Чехову',
        region: 'Томск',
        kind: 0,
        subject: 'Изменение координат',
        author: 'Илья Лесков',
        date: 'Сегодня, 09:18',
        image: 'chekhov.webp',
        coords: '56.4883, 84.9479',
        status: 'pending',
        description: 'Автор уточнил положение памятника на набережной.',
      },
      {
        id: 'm3',
        name: 'Белое озеро',
        region: 'Томск',
        kind: 0,
        subject: 'Публикация места',
        author: 'Елена Ким',
        date: 'Вчера, 16:30',
        image: 'lake.webp',
        coords: '56.4931, 84.9705',
        status: 'approved',
        description: 'Пешеходный вход в парк у Белого озера.',
      },
      {
        id: 't1',
        name: 'Три прогулки по Томску',
        region: 'Томская область',
        kind: 1,
        subject: 'Публикация путешествия',
        author: 'Анна Миронова',
        date: 'Сегодня, 10:16',
        image: 'chekhov.webp',
        status: 'pending',
        description: 'Три дня в Томске. Университетский квартал, набережная и парки. В заявке закреплена версия маршрута из трёх дней.',
      },
      {
        id: 't2',
        name: 'К бухтам Малого Моря',
        region: 'Иркутская область',
        kind: 1,
        subject: 'Жалоба на описание',
        author: 'Северная тропа',
        date: 'Вчера, 19:28',
        image: 'default-cover.webp',
        status: 'pending',
        description: 'Пешая прогулка по берегу Байкала. Пользователь просит сверить сведения о точке встречи.',
      },
      {
        id: 'i1',
        name: 'Фото набережной',
        region: 'Памятник Чехову',
        kind: 2,
        subject: 'Проверка фотографии',
        author: 'Илья Лесков',
        date: 'Сегодня, 09:52',
        image: 'chekhov.webp',
        status: 'pending',
        description: 'Фотография, добавленная в публичную карточку места.',
      },
      {
        id: 'i2',
        name: 'Аватар путешественника',
        region: 'Профиль Елены Ким',
        kind: 2,
        subject: 'Проверка аватара',
        author: 'Елена Ким',
        date: 'Вчера, 15:20',
        image: 'avatar_06.png',
        status: 'approved',
        description: 'Изображение отображается в публичном профиле.',
      },
      {
        id: 'r1',
        name: 'Отзыв о прогулке по Томску',
        region: 'Три прогулки по Томску',
        kind: 3,
        subject: 'Жалоба на отзыв',
        author: 'Денис Романов',
        date: 'Сегодня, 08:47',
        status: 'pending',
        description: '«Прогулка понравилась, но описание встречи сбило с толку. Лучше указать конкретный выход из сквера.»',
      },
      {
        id: 'c1',
        name: 'Неточная точка встречи',
        region: 'К бухтам Малого Моря',
        kind: 4,
        subject: 'Жалоба на поездку',
        author: 'Елена Ким',
        date: 'Вчера, 18:44',
        status: 'pending',
        description: 'Метка на карте указывает на другой вход. Организатор ещё не ответил.',
      },
      {
        id: 'c2',
        name: 'Спам в комментариях',
        region: 'Лента',
        kind: 4,
        subject: 'Жалоба на комментарий',
        author: 'Денис Романов',
        date: 'Вчера, 16:19',
        status: 'approved',
        description: 'Жалоба проверена модератором. Решение отражено в журнале.',
      },
    ],
    people: [
      {
        id: 'u1',
        name: 'Анна Миронова',
        email: 'anna@example.test',
        date: '12 ноя 2026',
        status: 'active',
        image: 'avatar_02.png',
        note: 'Путешественник',
        detail: '3 путешествия · Томск',
      },
      {
        id: 'u2',
        name: 'Илья Лесков',
        email: 'ilya@example.test',
        date: '7 ноя 2026',
        status: 'active',
        image: 'avatar_03.png',
        note: 'Организатор',
        detail: '8 путешествий · Томск',
      },
      {
        id: 'u3',
        name: 'Елена Ким',
        email: 'elena@example.test',
        date: '18 ноя 2026',
        status: 'active',
        image: 'avatar_06.png',
        note: 'Путешественник',
        detail: '1 путешествие · Томск',
      },
      {
        id: 'u4',
        name: 'Денис Романов',
        email: 'denis@example.test',
        date: '20 ноя 2026',
        status: 'blocked',
        image: 'avatar_08.png',
        note: 'Путешественник',
        detail: '0 путешествий · Новосибирск',
      },
    ],
    organizations: [
      {
        id: 'o1',
        name: 'Северная тропа',
        email: 'hello@trail.example.test',
        date: '5 ноя 2026',
        status: 'active',
        note: 'Бюро путешествий',
        detail: 'Иркутск · 6 опубликованных путешествий',
      },
      {
        id: 'o2',
        name: 'Томские выходные',
        email: 'team@tomsk.example.test',
        date: '9 ноя 2026',
        status: 'active',
        note: 'Организатор прогулок',
        detail: 'Томск · 3 опубликованных путешествия',
      },
      {
        id: 'o3',
        name: 'Город и лес',
        email: 'info@wood.example.test',
        date: '22 ноя 2026',
        status: 'unverified',
        note: 'Запрос на проверку',
        detail: 'Красноярск · заявка ожидает проверки',
      },
    ],
    assets: [
      {
        id: 'a1',
        name: 'Путешествия по Сибири',
        kind: 'Баннер каталога',
        image: 'mountains.webp',
        status: 'published',
      },
      {
        id: 'a2',
        name: 'Системная обложка',
        kind: 'Обложка путешествия',
        image: 'default-cover.webp',
        status: 'published',
      },
      {
        id: 'a3',
        name: 'Выходные в городе',
        kind: 'Баннер каталога',
        image: 'chekhov.webp',
        status: 'draft',
      },
    ],
    dictionaries: [
      {
        id: 'd1',
        name: 'Смотровая площадка',
        code: 'viewpoint',
        kind: 0,
        status: 'active',
      },
      {
        id: 'd2',
        name: 'Парк',
        code: 'park',
        kind: 0,
        status: 'active',
      },
      {
        id: 'd3',
        name: 'Памятник',
        code: 'monument',
        kind: 0,
        status: 'active',
      },
      {
        id: 'd4',
        name: 'Тропа',
        code: 'trail',
        kind: 1,
        status: 'active',
      },
      {
        id: 'd5',
        name: 'Грунтовая дорога',
        code: 'unpaved',
        kind: 1,
        status: 'active',
      },
      {
        id: 'd6',
        name: 'Пешком',
        code: 'foot',
        kind: 2,
        status: 'active',
      },
      {
        id: 'd7',
        name: 'Велосипед',
        code: 'bicycle',
        kind: 2,
        status: 'active',
      },
      {
        id: 'd8',
        name: 'Лёгкая',
        code: 'easy',
        kind: 3,
        status: 'active',
      },
      {
        id: 'd9',
        name: 'Средняя',
        code: 'moderate',
        kind: 3,
        status: 'active',
      },
    ],
    tasks: [
      {
        id: 'j1',
        name: 'Пересчёт дневных показателей',
        kind: 'Аналитика',
        date: 'Сегодня, 10:40',
        status: 'complete',
        description: 'Обновлён дневной отчёт по публикациям.',
      },
      {
        id: 'j2',
        name: 'Подготовка обложек',
        kind: 'Медиа',
        date: 'Сегодня, 10:35',
        status: 'failed',
        description: 'Хранилище не ответило при подготовке варианта обложки. Задачу можно запустить повторно.',
      },
      {
        id: 'j3',
        name: 'Обновление каталога',
        kind: 'Travel',
        date: 'Сегодня, 10:20',
        status: 'complete',
        description: 'Обновлена публичная выдача путешествий.',
      },
      {
        id: 'j4',
        name: 'Проверка маршрута',
        kind: 'Geo',
        date: 'Сегодня, 10:32',
        status: 'running',
        description: 'Проверяется доступность геометрии для опубликованного путешествия.',
      },
    ],
    integrations: [
      {
        id: 's1',
        name: 'Valhalla',
        kind: 'Построение маршрутов',
        date: 'Сегодня, 10:40',
        status: 'connected',
        description: 'Локальная маршрутизация по типам транспорта. Последняя проверка прошла успешно.',
      },
      {
        id: 's2',
        name: 'Хранилище медиа',
        kind: 'Фотографии и обложки',
        date: 'Сегодня, 10:35',
        status: 'degraded',
        description: 'Проверка чтения прошла, очередь подготовки обложек получила ошибку.',
      },
      {
        id: 's3',
        name: 'ClickHouse',
        kind: 'Аналитические отчёты',
        date: 'Сегодня, 10:40',
        status: 'connected',
        description: 'Приём событий и чтение дневных показателей доступны.',
      },
      {
        id: 's4',
        name: 'Почтовая доставка',
        kind: 'Письма подтверждения и восстановления',
        date: 'Проверка ожидается',
        status: 'unverified',
        description: 'Настройки доставки будут подключены с почтовым провайдером.',
      },
    ],
    audit: [
      {
        id: 'l1',
        name: 'Одобрено место',
        object: 'Белое озеро',
        actor: 'Мария Орлова',
        date: 'Сегодня, 10:24',
        type: 'shield',
        note: 'Координаты опубликованы после проверки.',
      },
      {
        id: 'l2',
        name: 'Подготовлена обложка',
        object: 'Системная обложка',
        actor: 'Система',
        date: 'Сегодня, 10:20',
        type: 'content',
        note: 'Обновлён вариант для каталога.',
      },
      {
        id: 'l3',
        name: 'Заблокирован аккаунт',
        object: 'Денис Романов',
        actor: 'Мария Орлова',
        date: 'Сегодня, 09:52',
        type: 'people',
        note: 'Решение принято после проверки жалобы.',
      },
      {
        id: 'l4',
        name: 'Запущен пересчёт отчёта',
        object: 'Дневные показатели',
        actor: 'Система',
        date: 'Сегодня, 09:36',
        type: 'system',
        note: 'Плановая задача обновления показателей.',
      },
    ],
  };
}

export const photoSources: Partial<Record<string, [author: string, licenseVersion: string, file: string]>> = {
  'grove.webp': ['Bogdanov-62', '3.0', 'University_Grove_TSU.JPG'],
  'chekhov.webp': ['Sandy Balfour', '4.0', 'Anton_Chekhov_statue,_Tomsk,_Russia.jpg'],
  'lake.webp': ['АО «Сибкабель»', '4.0', 'Белое_озеро_Томск.jpg'],
};
