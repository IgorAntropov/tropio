export function feedCommentThreads<Comment extends { id: string; parent_id: string | null }>(comments: readonly Comment[]) {
  const roots = new Set(comments.filter(comment => !comment.parent_id).map(comment => comment.id));
  const replies = new Map<string, Comment[]>();
  for (const comment of comments) {
    if (comment.parent_id && roots.has(comment.parent_id)) {
      const group = replies.get(comment.parent_id) ?? [];
      group.push(comment);
      replies.set(comment.parent_id, group);
    }
  }
  return comments.filter(comment => !comment.parent_id || !roots.has(comment.parent_id))
    .map(comment => ({ comment, replies: replies.get(comment.id) ?? [] }));
}

export function removeFeedComment<Comment extends { id: string; parent_id: string | null; reply_to_id: string | null; reply_to_author?: object }>(
  comments: readonly Comment[],
  id: string,
) {
  return comments.filter(comment => comment.id !== id).map(comment => ({
    ...comment,
    ...(comment.parent_id === id ? { parent_id: null } : {}),
    ...(comment.reply_to_id === id ? { reply_to_id: null, reply_to_author: undefined } : {}),
  }));
}
