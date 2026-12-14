CREATE TABLE local_demo_poi_save_seeds (
    seed_id uuid PRIMARY KEY
);

GRANT SELECT, INSERT ON local_demo_poi_save_seeds TO tropio_social_runtime;
