CREATE TABLE ai_draft_imports (
    version_id uuid PRIMARY KEY,
    owner_user_id uuid NOT NULL,
    trip_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    ready_at timestamptz,
    CHECK (ready_at >= created_at)
);

CREATE TABLE ai_draft_import_days (
    version_id uuid NOT NULL REFERENCES ai_draft_imports (version_id),
    day_position integer NOT NULL CHECK (day_position BETWEEN 1 AND 3),
    day_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    route_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    route_revision_id uuid UNIQUE,
    PRIMARY KEY (version_id, day_position)
);

REVOKE ALL ON ai_draft_imports, ai_draft_import_days FROM tropio_travel_runtime;
GRANT SELECT, INSERT ON ai_draft_imports, ai_draft_import_days TO tropio_travel_runtime;
GRANT UPDATE (ready_at) ON ai_draft_imports TO tropio_travel_runtime;
GRANT UPDATE (route_revision_id) ON ai_draft_import_days TO tropio_travel_runtime;
