import {
  brandLogoContentId,
  brandLogoFile,
  renderBrandMail,
} from '../mail/brand-mail.js';
import {
  identityActionUrl,
  passwordResetLifetimeSeconds,
  registrationLifetimeSeconds,
} from './identity-link.js';
import type { IdentityMail } from './identity.config.js';

export const identityLogoContentId = brandLogoContentId;
export const identityLogoFile = brandLogoFile;

const copy = {
  'verify-email': {
    subject: 'Подтверди почту в Тру-ла-ла',
    preheader: 'Открой ссылку в том же браузере, где началась регистрация.',
    heading: 'Подтверди почту',
    instructions: 'Чтобы завершить регистрацию в Тру-ла-ла, открой ссылку в том же браузере, где началась регистрация.',
    action: 'Подтвердить почту',
    lifetime: `${registrationLifetimeSeconds / 3600} час`,
  },
  'reset-password': {
    subject: 'Восстановление пароля в Тру-ла-ла',
    preheader: `Задай новый пароль по ссылке. Она действует ${passwordResetLifetimeSeconds / 60} минут.`,
    heading: 'Задай новый пароль',
    instructions: 'Поступил запрос на восстановление пароля в Тру-ла-ла. Открой ссылку, чтобы задать новый пароль.',
    action: 'Задать новый пароль',
    lifetime: `${passwordResetLifetimeSeconds / 60} минут`,
  },
};

export function renderIdentityMail(message: IdentityMail, browserOrigin: string, logoContentId = identityLogoContentId) {
  const { lifetime, ...content } = copy[message.kind];
  return renderBrandMail({
    ...content,
    url: identityActionUrl(browserOrigin, message),
    afterAction: `Ссылка действует ${lifetime}.`,
    footer: 'Если это не твой запрос, просто проигнорируй письмо.',
  }, logoContentId);
}
