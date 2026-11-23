DO $analytics$
DECLARE
    role_name text;
BEGIN
    FOREACH role_name IN ARRAY ARRAY['tropio_analytics_owner', 'tropio_analytics_runtime'] LOOP
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = role_name) THEN
            BEGIN
                EXECUTE format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', role_name);
            EXCEPTION WHEN unique_violation OR duplicate_object THEN NULL;
            END;
        END IF;
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = role_name AND NOT rolcanlogin AND NOT rolsuper
            AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls) THEN
            RAISE EXCEPTION 'Unexpected attributes for role %', role_name;
        END IF;
    END LOOP;
END;
$analytics$;

CREATE SCHEMA analytics AUTHORIZATION tropio_analytics_owner;
REVOKE ALL ON SCHEMA analytics FROM PUBLIC;
GRANT USAGE ON SCHEMA analytics TO tropio_analytics_runtime;
