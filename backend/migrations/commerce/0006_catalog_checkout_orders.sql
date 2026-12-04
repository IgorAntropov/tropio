ALTER TABLE departure_orders ADD COLUMN publication_id uuid;

UPDATE departure_orders o SET publication_id = i.publication_id
FROM departure_inventory i
WHERE o.inventory_id = i.id AND i.publication_id IS NOT NULL;

ALTER TABLE departure_inventory ADD UNIQUE (id, publication_id, offer_revision_id);
ALTER TABLE departure_orders ADD FOREIGN KEY (inventory_id, publication_id, offer_revision_id)
    REFERENCES departure_inventory (id, publication_id, offer_revision_id);

CREATE INDEX departure_orders_buyer_lookup_idx ON departure_orders (inventory_id, buyer_user_id, created_at DESC);
