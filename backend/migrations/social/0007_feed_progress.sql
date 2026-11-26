ALTER TABLE feed_entry_views
    DROP CONSTRAINT feed_entry_views_entry_kind_check,
    ADD CONSTRAINT feed_entry_views_entry_kind_check CHECK (entry_kind IN ('trip', 'post', 'progress'));

ALTER TABLE feed_entry_likes
    DROP CONSTRAINT feed_entry_likes_entry_kind_check,
    ADD CONSTRAINT feed_entry_likes_entry_kind_check CHECK (entry_kind IN ('trip', 'post', 'progress'));

ALTER TABLE feed_comments
    DROP CONSTRAINT feed_comments_entry_kind_check,
    ADD CONSTRAINT feed_comments_entry_kind_check CHECK (entry_kind IN ('trip', 'post', 'progress'));

ALTER TABLE feed_reports
    DROP CONSTRAINT feed_reports_entry_kind_check,
    ADD CONSTRAINT feed_reports_entry_kind_check CHECK (entry_kind IN ('trip', 'post', 'progress'));
