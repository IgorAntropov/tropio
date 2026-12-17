import process from 'node:process';
import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { AccountDeletionModule } from './account-deletion/account-deletion.module.js';
import { AiPreviewModule } from './ai/ai-preview.module.js';
import { CommerceModule } from './commerce/commerce.module.js';
import type { GeoOptions } from './geo/geo.config.js';
import { GeoModule } from './geo/geo.module.js';
import { HealthController } from './health/health.controller.js';
import type { IdentityOptions } from './identity/identity.config.js';
import { IdentityModule } from './identity/identity.module.js';
import { configuredApplicationEmailSender } from './mail/application-request-mail.js';
import { configuredChatEmailSender } from './mail/chat-digest-mail.js';
import { MessagingModule } from './messaging/messaging.module.js';
import { NotificationModule } from './notification/notification.module.js';
import type { NotificationOptions } from './notification/notification.module.js';
import { ProfileModule } from './profile/profile.module.js';
import type { LocalCheckoutOptions } from './publication/local-checkout-config.js';
import { PublicationModule } from './publication/publication.module.js';
import { SocialModule } from './social/social.module.js';
import { travelDatabaseUrl } from './travel/travel.config.js';
import type { TravelOptions } from './travel/travel.config.js';
import { TravelModule } from './travel/travel.module.js';

@Module({ controllers: [HealthController] })
export class AppModule {
  static configure(
    identity: IdentityOptions,
    travel: TravelOptions,
    geo: GeoOptions,
    socialUrl = process.env.TROPIO_SOCIAL_DATABASE_URL,
    notification: NotificationOptions = {},
    messagingDatabaseUrl = process.env.TROPIO_MESSAGING_DATABASE_URL,
    tripConversationIntakeWorker = true,
    commerceUrl = process.env.TROPIO_COMMERCE_DATABASE_URL,
    { checkout = {}, aiPreview = true }: { checkout?: LocalCheckoutOptions; aiPreview?: boolean } = {},
  ): DynamicModule {
    if (checkout.enabled) {
      const origin = new URL(identity.browserOrigin ?? process.env.TROPIO_BROWSER_ORIGIN ?? 'http://127.0.0.1:3000');
      if (process.env.NODE_ENV === 'production' || !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) {
        throw new Error('Local checkout requires a loopback development origin');
      }
    }
    const identityModule = IdentityModule.configure(identity);
    const commerceModule = CommerceModule.configure(identityModule, commerceUrl, checkout.enabled === true);
    const travelModule = TravelModule.configure(travel, identityModule, commerceModule);
    const geoModule = GeoModule.configure(geo, identityModule, travelModule);
    const accountDeletionWorker = identity.accountDeletionWorker !== false
      && Boolean((identity.databaseUrl ?? process.env.TROPIO_IDENTITY_DATABASE_URL) && (geo.databaseUrl ?? process.env.TROPIO_GEO_DATABASE_URL));
    const socialModule = SocialModule.configure(socialUrl);
    const refreshPoiSaveCounts = Boolean(socialUrl && (geo.databaseUrl ?? process.env.TROPIO_GEO_DATABASE_URL));
    const hasTravelDatabase = Boolean(travelDatabaseUrl(travel));
    const workerEnabled = hasTravelDatabase && travel.publicationWorker !== false;
    const intakeEnabled = hasTravelDatabase && Boolean(messagingDatabaseUrl) && tripConversationIntakeWorker;
    const publication = PublicationModule.configure(identityModule, travelModule, geoModule, socialModule, commerceModule, workerEnabled, checkout, travelDatabaseUrl(travel));
    const messaging = MessagingModule.configure(identityModule, travelModule, socialModule, messagingDatabaseUrl, intakeEnabled);
    const notifications = NotificationModule.configure(identityModule, travelModule, publication, messaging, {
      databaseUrl: notification.databaseUrl ?? process.env.TROPIO_NOTIFICATION_DATABASE_URL,
      worker: Boolean(travelDatabaseUrl(travel)) && notification.worker !== false,
      push: notification.push ?? {
        publicKey: process.env.TROPIO_WEB_PUSH_PUBLIC_KEY,
        privateKey: process.env.TROPIO_WEB_PUSH_PRIVATE_KEY,
        subject: process.env.TROPIO_WEB_PUSH_SUBJECT,
      },
      pushSender: notification.pushSender,
      emailSender: notification.emailSender ?? configuredApplicationEmailSender(identity.browserOrigin),
      chatEmailSender: notification.chatEmailSender ?? configuredChatEmailSender(identity.browserOrigin),
    }, Boolean(messagingDatabaseUrl) && notification.worker !== false, geoModule, socialModule,
    refreshPoiSaveCounts && hasTravelDatabase && notification.worker !== false,
    refreshPoiSaveCounts && notification.worker !== false);
    return {
      module: AppModule,
      imports: [
        commerceModule,
        AccountDeletionModule.configure(identityModule, geoModule, accountDeletionWorker),
        ...(aiPreview ? AiPreviewModule.configured(identityModule, geoModule, travelModule) : []),
        ProfileModule.configure(identityModule, travelModule, geoModule, publication, socialModule, {
          saves: refreshPoiSaveCounts,
          tripUse: refreshPoiSaveCounts && hasTravelDatabase,
        }),
        notifications,
        messaging,
      ],
    };
  }
}
