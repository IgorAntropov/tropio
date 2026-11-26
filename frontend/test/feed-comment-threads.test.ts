import {
  expect,
  test,
} from 'vitest';
import {
  feedCommentThreads,
  removeFeedComment,
} from '../src/pages/workspace-feed/model/comment-threads';

test('groups replies under the original comment and retains standalone replies from a partial page', () => {
  const root = { id: 'root', parent_id: null };
  const firstReply = { id: 'reply', parent_id: 'root', reply_to_id: 'root' };
  const nestedReply = { id: 'nested', parent_id: 'root', reply_to_id: 'reply' };
  const orphan = { id: 'orphan', parent_id: 'older-comment' };
  expect(feedCommentThreads([root, firstReply, nestedReply, orphan])).toEqual([
    { comment: root, replies: [firstReply, nestedReply] },
    { comment: orphan, replies: [] },
  ]);
});

test('keeps answers after removing their parent and clears links to the deleted comment', () => {
  const author = { id: 'author' };
  const root = { id: 'root', parent_id: null, reply_to_id: null };
  const reply = {
    id: 'reply',
    parent_id: 'root',
    reply_to_id: 'root',
    reply_to_author: author,
  };
  const second = { id: 'second', parent_id: 'root', reply_to_id: 'reply' };
  expect(removeFeedComment([root, reply, second], 'root')).toEqual([
    {
      id: 'reply',
      parent_id: null,
      reply_to_id: null,
      reply_to_author: undefined,
    },
    { id: 'second', parent_id: null, reply_to_id: 'reply' },
  ]);
});
