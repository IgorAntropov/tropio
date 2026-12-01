CREATE TABLE trip_application_decline_facts (
    application_id uuid PRIMARY KEY REFERENCES trip_applications (id) ON DELETE CASCADE,
    occurred_at timestamptz NOT NULL
);

CREATE INDEX trip_application_decline_facts_work_idx ON trip_application_decline_facts (occurred_at, application_id);

GRANT SELECT, INSERT, DELETE ON trip_application_decline_facts TO tropio_travel_runtime;
REVOKE UPDATE ON trip_application_decline_facts FROM tropio_travel_runtime;
