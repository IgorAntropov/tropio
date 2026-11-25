import { URL } from 'node:url';
import {
  identityActionUrl,
  passwordResetLifetimeSeconds,
  registrationLifetimeSeconds,
} from './identity-link.js';
import type { IdentityMail } from './identity.config.js';

export const identityLogoContentId = 'logo@trulala.test';
export const identityLogoFile = new URL('../../../frontend/public/trulala-192.png', import.meta.url);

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
  const { subject, preheader, heading, instructions, action, lifetime } = copy[message.kind];
  const url = identityActionUrl(browserOrigin, message);
  const htmlUrl = url.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const expiry = `Ссылка действует ${lifetime}.`;
  const ignore = 'Если это не твой запрос, просто проигнорируй письмо.';
  const text = ['Тру-ла-ла', heading, instructions, `${action}\n${url}`, expiry, ignore].join('\n\n');
  const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${subject}</title>
  <style>
    @media (max-width: 480px) {
      .mail-content { padding: 20px 16px !important; }
      .mail-action { width: 100%; }
    }
  </style>
</head>
<body style="margin:0;background:#F4F5EF;">
  <p aria-hidden="true" style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${preheader}</p>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#F4F5EF" style="width:100%;background:#F4F5EF;font-family:Arial,sans-serif;color:#162B2B;">
    <tr><td align="center" style="padding:24px 12px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#FFFFFF" style="width:100%;max-width:560px;background:#FFFFFF;border:1px solid #DDE5DC;border-radius:16px;text-align:left;">
        <tr><td class="mail-content" style="padding:28px 28px 26px;">
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
            <tr>
              <td valign="middle" style="padding-right:10px;"><img src="cid:${logoContentId}" width="34" height="34" alt="" style="display:block;border-radius:8px;"></td>
              <td valign="middle" style="font-size:20px;line-height:26px;font-weight:700;color:#075B62;">Тру-ла-ла</td>
            </tr>
          </table>
          <h1 style="margin:0 0 12px;font-size:28px;line-height:34px;color:#162B2B;">${heading}</h1>
          <p style="margin:0 0 20px;font-size:16px;line-height:24px;">${instructions}</p>
          <table role="presentation" cellpadding="0" cellspacing="0" class="mail-action">
            <tr><td align="center" bgcolor="#075B62" style="background:#075B62;border-radius:8px;">
              <a href="${htmlUrl}" style="display:block;padding:12px 18px;font-size:16px;line-height:22px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:8px;">${action}</a>
            </td></tr>
          </table>
          <p style="margin:12px 0 22px;font-size:14px;line-height:21px;color:#465B58;">${expiry}</p>
          <p style="margin:0;padding-top:16px;border-top:1px solid #DDE5DC;font-size:14px;line-height:21px;color:#465B58;">Если кнопка не сработала, скопируй ссылку ниже.</p>
          <p style="margin:6px 0 14px;font-size:13px;line-height:19px;overflow-wrap:anywhere;word-break:break-all;"><a href="${htmlUrl}" style="color:#075B62;text-decoration:underline;">${htmlUrl}</a></p>
          <p style="margin:0;font-size:14px;line-height:21px;color:#465B58;">${ignore}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  return { subject, text, html };
}
