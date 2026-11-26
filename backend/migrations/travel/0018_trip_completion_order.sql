CREATE INDEX trip_completions_chronology_idx ON trip_completions (participant_id, confirmed_at, id) INCLUDE (trip_id);
