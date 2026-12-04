ALTER TABLE trip_completion_facts
    ALTER COLUMN organizer_id DROP NOT NULL,
    ADD COLUMN organization_id uuid,
    ADD CONSTRAINT trip_completion_facts_owner_check CHECK (num_nonnulls(organizer_id, organization_id) = 1);

CREATE INDEX trip_completion_facts_active_organization_idx
    ON trip_completion_facts (organization_id) WHERE fact_version = 1 AND organization_id IS NOT NULL;

CREATE TABLE organization_achievement_progress (
    organization_id uuid PRIMARY KEY,
    trip_count integer NOT NULL CHECK (trip_count >= 0),
    participant_count integer NOT NULL CHECK (participant_count >= 0)
);

CREATE TABLE organization_achievement_grants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organization_achievement_progress (organization_id),
    code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{0,80}$'),
    issued_at timestamptz NOT NULL,
    active boolean NOT NULL,
    state_version integer NOT NULL CHECK (state_version > 0),
    UNIQUE (organization_id, code)
);

CREATE FUNCTION check_organization_achievement_grant_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, social, pg_temp
AS $$
BEGIN
    IF NEW.state_version <> OLD.state_version + (NEW.active IS DISTINCT FROM OLD.active)::integer THEN
        RAISE EXCEPTION 'Invalid organization achievement grant transition' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION check_organization_achievement_grant_transition() FROM PUBLIC;

CREATE TRIGGER organization_achievement_grant_transition
BEFORE UPDATE ON organization_achievement_grants
FOR EACH ROW EXECUTE FUNCTION check_organization_achievement_grant_transition();

CREATE TABLE organization_achievement_outbox_events (
    event_id uuid PRIMARY KEY,
    grant_id uuid NOT NULL REFERENCES organization_achievement_grants (id),
    state_version integer NOT NULL CHECK (state_version > 0),
    occurred_at timestamptz(3) NOT NULL,
    envelope bytea NOT NULL CHECK (octet_length(envelope) BETWEEN 1 AND 65536),
    UNIQUE (grant_id, state_version)
);

GRANT SELECT, INSERT ON organization_achievement_progress, organization_achievement_grants,
    organization_achievement_outbox_events TO tropio_social_runtime;
GRANT UPDATE (trip_count, participant_count) ON organization_achievement_progress TO tropio_social_runtime;
GRANT UPDATE (active, state_version) ON organization_achievement_grants TO tropio_social_runtime;
