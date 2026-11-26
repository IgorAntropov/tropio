CREATE INDEX feed_media_expired_uploads_idx ON social.feed_media (uploaded_at)
    WHERE post_id IS NULL AND story_id IS NULL;
