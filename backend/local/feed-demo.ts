import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { INestApplicationContext } from '@nestjs/common';
import { BffProblem } from '../src/http/bff-problem.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { FeedCommentReports } from '../src/social/feed-comment-reports.js';
import { FeedContent } from '../src/social/feed-content.js';
import {
  feedPostInput,
  feedStoryInput,
} from '../src/social/feed-content-input.js';
import { FeedEngagement } from '../src/social/feed-engagement.js';
import {
  FeedEntryReports,
  postReportSnapshot,
} from '../src/social/feed-entry-reports.js';

export type FeedDemo = {
  posts: {
    authorId: string;
    audience: 'friends' | 'world';
    text: string;
    photos: string[];
    report?: { reporterId: string; reason: string };
    comments?: { authorId: string; text: string; report?: { reporterId: string; reason: string } }[];
  }[];
  stories: {
    authorId: string;
    audience: 'friends' | 'world';
    caption: string;
    photos: string[];
  }[];
};

export function isDemoPhoto(asset: unknown): asset is string {
  return typeof asset === 'string' && /^(?:places\/)?[a-z-]+\.webp$/.test(asset);
}

export async function demoPhoto(directory: string | undefined, asset: string) {
  if (!directory || !isDemoPhoto(asset)) {
    throw new Error('Некорректный путь к фото демонстрационных данных: ' + asset);
  }
  return {
    bytes: await readFile(resolve(directory, asset)),
    contentType: 'image/webp' as const,
  };
}

export async function seedFeedDemo(
  application: INestApplicationContext, feed: FeedDemo, directory: string | undefined,
  commandKey: (ownerId: string, operation: string) => string,
) {
  const identity = application.get(IdentityService);
  const content = application.get(FeedContent);
  const engagement = application.get(FeedEngagement);
  const reports = application.get(FeedCommentReports);
  const entryReports = application.get(FeedEntryReports);
  async function upload(ownerId: string, photos: string[], operation: string) {
    await identity.getPublicProfile(ownerId);
    return Promise.all(photos.map(async (photo, position) => {
      const file = await demoPhoto(directory, photo);
      return content.uploadMedia(ownerId, file, commandKey(ownerId, operation + '/photo/' + position));
    }));
  }

  for (const [index, entry] of feed.posts.entries()) {
    try {
      const operation = 'post/' + index;
      const photos = await upload(entry.authorId, entry.photos, operation);
      const post = await content.createPost(entry.authorId, feedPostInput({
        text: entry.text,
        audience: entry.audience,
        photos: photos.map(photo => ({ media_id: photo.id })),
      }), commandKey(entry.authorId, operation));
      const target = { kind: 'post', id: post.id } as const;
      if (entry.report) {
        const { reporterId, reason } = entry.report;
        await identity.getPublicProfile(reporterId);
        await entryReports.report(reporterId, target, reason, async (connection) => {
          const current = await content.reportPost(post.id, reporterId, connection);
          await identity.getPublicProfile(current.author_id);
          return postReportSnapshot(current.text, current.has_photos);
        });
      }
      for (const [position, comment] of (entry.comments ?? []).entries()) {
        await identity.getPublicProfile(comment.authorId);
        try {
          const created = await engagement.createComment(comment.authorId, target, {
            text: comment.text,
            parent_id: null,
          }, commandKey(comment.authorId, operation + '/comment/' + position));
          if (comment.report) {
            const { reporterId, reason } = comment.report;
            await identity.getPublicProfile(reporterId);
            await reports.report(reporterId, target, created.id, reason, async (authorId) => {
              await identity.getPublicProfile(authorId);
            });
          }
        }
        catch (error) {
          if (!(error instanceof BffProblem) || error.code !== 'NOT_FOUND') {
            throw error;
          }
        }
      }
    }
    catch (error) {
      if (!(error instanceof BffProblem) || !['NOT_FOUND', 'IDEMPOTENCY_KEY_REUSED'].includes(error.code)) {
        throw error;
      }
    }
  }
  for (const [index, entry] of feed.stories.entries()) {
    try {
      const operation = 'story/' + index;
      const photos = await upload(entry.authorId, entry.photos, operation);
      await content.createStories(entry.authorId, feedStoryInput({
        audience: entry.audience,
        caption: entry.caption,
        media_ids: photos.map(photo => photo.id),
      }), commandKey(entry.authorId, operation));
    }
    catch (error) {
      if (!(error instanceof BffProblem) || !['NOT_FOUND', 'IDEMPOTENCY_KEY_REUSED'].includes(error.code)) {
        throw error;
      }
    }
  }
}
