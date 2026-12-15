"""Build the external constructor-only upgrade, never the CRM configuration.

Pass a private release directory, then two schema inventories (before, after).
Inventories are sorted table_name|column_name|udt_name|is_nullable, public only,
from isolated PostgreSQL instances initialized with each Drizzle schema export.
"""
import sys, json, re
from pathlib import Path

scripts = Path(__file__).resolve().parent
out, before, after = map(Path,sys.argv[1:])

def part(name, start=None, stop=None):
    text=(scripts / ('migrate-'+name+'.sql')).read_text()
    if start: text=text[text.index(start):]
    if stop: text=text[:text.index(stop)]
    return re.sub(r'^(?:BEGIN|COMMIT);\s*$', '', text, flags=re.M).strip()+'\n'

def inventory(file):
    rows=file.read_text().splitlines()
    assert all(re.fullmatch(r'[a-z_0-9]+\|[a-z_0-9]+\|[a-z_0-9]+\|(YES|NO)',x) for x in rows)
    return set(rows)

old,new=inventory(before),inventory(after)
assert old and old < new, 'Non-additive schema change requires a new release review'

def guard(rows, absent=False):
    values=',\n'.join("('"+r.replace('|',"','")+"')" for r in sorted(rows))
    mismatch='c.column_name IS NOT NULL' if absent else 'c.column_name IS NULL OR c.udt_name<>r.typ OR c.is_nullable<>r.nul'
    return f'''DO $inventory$
DECLARE issues text;
BEGIN
 SELECT string_agg(r.t||'.'||r.k, ', ' ORDER BY r.t,r.k) INTO issues
 FROM (VALUES {values}) r(t,k,typ,nul)
 LEFT JOIN information_schema.columns c ON c.table_schema='public' AND c.table_name=r.t AND c.column_name=r.k
 WHERE {mismatch};
 IF issues IS NOT NULL THEN RAISE EXCEPTION 'ERP schema mismatch: %', left(issues,1400); END IF;
END $inventory$;
'''

check=guard(old)+guard(new-old,True)+'''DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM entity_automations WHERE trigger_json->>'type'='status_transition_requested' OR actions_json::text ~ '"(transfer_records|add_label|remove_label|__labels__)"' OR conditions_json::text LIKE '%"__labels__"%') THEN
 RAISE EXCEPTION 'Existing transfer or label rules: review before migration'; END IF;
 IF EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('record_document_policy','document_policy_field_guard')) THEN RAISE EXCEPTION 'Legacy policy triggers found'; END IF;
END $$;
'''
# No legacy policy conversion, no automation import, no relabeling or menu seed.
blocks=[part('document-policy',stop='-- The guard'),part('record-transfers'),part('project-documents'),
 part('numbering-vat-fields',stop='-- Old tables'),part('numbering-vat-fields',start='CREATE OR REPLACE FUNCTION apply_universal_field_defaults'),
 part('copy-value-fields',stop='-- UI translations'),part('transfer-intermediate'),part('crm-file-mapping',stop='CREATE OR REPLACE FUNCTION pg_temp'),
 part('record-labels',stop='INSERT INTO translations'),part('record-global-tags',stop='CREATE TEMP TABLE'),
 part('record-global-tags',start='CREATE OR REPLACE FUNCTION guard_record_tag_refs',stop='INSERT INTO translations'),
 part('interactive-transfer-automations',stop='INSERT INTO entity_automations'),part('status-required-fields',stop='-- CRM:'),
 '''ALTER TABLE pages ADD COLUMN hide_in_menu boolean DEFAULT false NOT NULL;
ALTER TABLE entity_statuses ADD COLUMN locks_record boolean DEFAULT false NOT NULL;
ALTER TABLE entity_statuses ADD COLUMN required_documents_json jsonb DEFAULT '[]'::jsonb NOT NULL;''']
# This is a single initial installation, not a reconciliation of older custom triggers.
body='\n'.join(blocks).replace('CREATE OR REPLACE FUNCTION','CREATE FUNCTION').replace('CREATE TABLE IF NOT EXISTS','CREATE TABLE')
body=re.sub(r'^DROP TRIGGER IF EXISTS .*?;$','',body,flags=re.M)
assert not re.search(r'(?i)\b(Offers|offer_products|offer_orders|extra_order_items|crm_design|entity_key|DROP|DELETE FROM|UPDATE entity_fields|INSERT INTO (entities|entity_automations|pages))\b',body.replace('UPDATE entity_fields SET numbering_config_json',''))
translations={}
for item in json.loads((scripts/'src/data/ui-translations.json').read_text()):
    key=item['key']
    if key.split('.')[0] in {'auto','fields','statuses','records','cards','inbound','pages','tags'} and not re.search('crm|offer_products|offer_orders',key,re.I):
        translations[key]={k:item[k] for k in ('ru','en','he') if k in item}
assert '$i18n$' not in str(translations)
text='\n'.join([part('copy-value-fields',start='INSERT INTO translations'),part('record-labels',start='INSERT INTO translations'),part('record-global-tags',start='INSERT INTO translations').replace('DO UPDATE SET translations_json=EXCLUDED.translations_json','DO NOTHING')])
body+='\n'+text+"\nINSERT INTO translations(translation_key,translations_json) SELECT key,value FROM jsonb_each($i18n$"+json.dumps(translations,ensure_ascii=False)+"$i18n$::jsonb) ON CONFLICT(translation_key) DO NOTHING;\n"
assert 'DO UPDATE SET translations_json' not in body
prefix="SET LOCAL search_path=public,pg_catalog;\nSET LOCAL lock_timeout='8s';\n"
(out/'01-check.sql').write_text('BEGIN READ ONLY;\n'+prefix+check+"COMMIT;\nSELECT 'CORE_BASE_OK' AS result;\n")
(out/'02-core.sql').write_text("BEGIN;\n"+prefix+"SELECT pg_advisory_xact_lock(hashtext('erp.constructor.release'));\n"+check+body+guard(new)+"COMMIT;\nSELECT 'CORE_INSTALLED' AS result;\n")
(out/'03-verify.sql').write_text('BEGIN READ ONLY;\n'+prefix+guard(new)+"COMMIT;\nSELECT 'CORE_SCHEMA_OK' AS result;\n")
