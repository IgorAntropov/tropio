DO $notification$
DECLARE
    role_name text;
BEGIN
    FOREACH role_name IN ARRAY ARRAY['tropio_notification_owner', 'tropio_notification_runtime'] LOOP
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = role_name) THEN
            BEGIN
                EXECUTE format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', role_name);
            EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
            END;
        END IF;
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = role_name AND NOT rolcanlogin AND NOT rolsuper
            AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls) THEN
            RAISE EXCEPTION 'Unexpected attributes for role %', role_name;
        END IF;
    END LOOP;
END;
$notification$;

CREATE SCHEMA notification AUTHORIZATION tropio_notification_owner;
REVOKE ALL ON SCHEMA notification FROM PUBLIC;
GRANT USAGE ON SCHEMA notification TO tropio_notification_runtime;
