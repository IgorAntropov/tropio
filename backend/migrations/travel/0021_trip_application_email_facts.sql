CREATE TABLE trip_application_email_facts (
    application_id uuid PRIMARY KEY REFERENCES trip_applications (id) ON DELETE CASCADE,
    recipient_user_id uuid NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX trip_application_email_facts_work_idx ON trip_application_email_facts (occurred_at, application_id);

GRANT SELECT, INSERT, DELETE ON trip_application_email_facts TO tropio_travel_runtime;
