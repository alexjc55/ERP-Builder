-- CRM (Replit only): «Доп. позиции» section in the order card used by measurement/design.
UPDATE card_templates
SET layout = jsonb_set(layout, '{tabs,0,sections}',
  jsonb_insert(layout->'tabs'->0->'sections', '{2}', '{
    "id": "ord_extra_items",
    "title": {"ru": "Доп. позиции", "en": "Additional positions", "he": "פריטים נוספים"},
    "columns": 1,
    "blocks": [{"id": "ord_b_extra_items", "kind": "relatedTable", "span": 1, "modes": ["view", "edit"],
      "columns": ["product", "location", "quantity", "unit", "comment", "__status__"], "fieldKey": "extra_items"}]
  }'::jsonb)),
  revision = revision + 1, updated_at = now()
WHERE id = 12 AND NOT (layout::text LIKE '%ord_extra_items%');
