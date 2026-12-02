ALTER TABLE conversations ADD COLUMN last_message_at timestamptz;

UPDATE conversations AS conversation
SET last_message_at = (
    SELECT created_at
    FROM messages
    WHERE conversation_id = conversation.id
    ORDER BY position DESC
    LIMIT 1
)
WHERE last_message_position > 0;

CREATE FUNCTION record_conversation_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    UPDATE messaging.conversations
    SET last_message_at = NEW.created_at
    WHERE id = NEW.conversation_id AND last_message_position = NEW.position;
    RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION record_conversation_activity() FROM PUBLIC;

CREATE TRIGGER conversations_record_activity
AFTER INSERT ON messages
FOR EACH ROW EXECUTE FUNCTION record_conversation_activity();

DROP INDEX conversations_trip_order_idx, conversations_direct_low_order_idx, conversations_direct_high_order_idx;

CREATE INDEX conversations_trip_order_idx
    ON conversations ((coalesce(last_message_at, created_at)) DESC, id DESC) WHERE kind = 'trip';
CREATE INDEX conversations_direct_low_order_idx
    ON conversations (direct_user_low_id, (coalesce(last_message_at, created_at)) DESC, id DESC) WHERE kind = 'direct';
CREATE INDEX conversations_direct_high_order_idx
    ON conversations (direct_user_high_id, (coalesce(last_message_at, created_at)) DESC, id DESC) WHERE kind = 'direct';
