-- Real CRM configuration, no demo records or credentials.
-- Additive, stable-key based. Existing ERP fields/records are not overwritten.
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.crm_field(e integer,k text,n text,t text,extra jsonb DEFAULT '{}') RETURNS integer LANGUAGE plpgsql AS $$
DECLARE i integer;
BEGIN
 INSERT INTO entity_fields(entity_id,field_key,name_json,field_type,sort_order,is_required,relation_config_json,formula_config_json,copy_value_config_json,numbering_config_json,default_value_source,file_config_json)
 VALUES(e,k,jsonb_build_object('ru',n,'en',n,'he',n),t,coalesce((extra->>'sortOrder')::int,10),
 coalesce((extra->>'required')::boolean,false),coalesce(extra->'relation','{}'),coalesce(extra->'formula','{}'),extra->'copy',
 coalesce(extra->'numbering','{"prefix":"","nextNumber":1,"minDigits":0}'),extra->>'defaultSource',coalesce(extra->'file','{}'))
 ON CONFLICT(entity_id,field_key) DO NOTHING;
 SELECT id INTO i FROM entity_fields WHERE entity_id=e AND field_key=k;
 RETURN i;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.crm_relation(src integer,tgt integer,k text,n text,label text,inverse_key text DEFAULT NULL,inverse_name text DEFAULT NULL) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE i integer;
BEGIN
 INSERT INTO relations(source_entity_id,target_entity_id,relation_key,relation_type,name_json,inverse_name_json)
 VALUES(src,tgt,k,'many_to_one',jsonb_build_object('ru',n),jsonb_build_object('ru',coalesce(inverse_name,n)))
 ON CONFLICT(source_entity_id,relation_key) DO NOTHING;
 SELECT id INTO i FROM relations WHERE source_entity_id=src AND relation_key=k;
 PERFORM pg_temp.crm_field(src,k,n,'relation',jsonb_build_object('required',true,'relation',jsonb_build_object('relationId',i,'relatedFieldKey',label,'selectionMode','single','allowCreate',true)));
 IF inverse_key IS NOT NULL THEN
   PERFORM pg_temp.crm_field(tgt,inverse_key,inverse_name,'relation',jsonb_build_object('relation',jsonb_build_object('relationId',i,'relatedFieldKey',CASE WHEN k='offer' THEN 'order_number' ELSE 'name' END,'selectionMode','multiple','allowCreate',true)));
 END IF;
 RETURN i;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.crm_section(e integer,k text,n text,keys text[]) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('id',k,'title',jsonb_build_object('ru',n),'columns',3,'blocks',
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',f.field_key,'kind','field','fieldKey',f.field_key,'span',
   CASE WHEN f.field_type IN ('files','textarea') OR f.field_key='shared_files' THEN 3 ELSE 1 END) ORDER BY array_position(keys,f.field_key))
   FROM entity_fields f WHERE f.entity_id=e AND f.field_key=ANY(keys) AND f.is_active),'[]'));
$$;
CREATE OR REPLACE FUNCTION pg_temp.crm_layout(e integer,is_offer boolean) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('version',1,'presentation','fullscreen','style','sectioned','tabs',
 jsonb_build_array(jsonb_build_object('id','main','title',jsonb_build_object('ru','Карточка'),'sections',
 jsonb_build_array(pg_temp.crm_section(e,'project-details','Данные проекта',ARRAY['project','client','number','order_number','offer','project_manager','supplementary','skip_measurement','comment']))
 || CASE WHEN is_offer THEN jsonb_build_array(jsonb_build_object('id','positions','title',jsonb_build_object('ru','Товары КП'),'columns',1,'blocks',
   jsonb_build_array(jsonb_build_object('id','products','kind','relatedTable','fieldKey','products','span',1,
     'columns',jsonb_build_array('product','location','unit','sku','architect_sku','quantity','price','amount','__status__'))))) ELSE '[]'::jsonb END
 || jsonb_build_array(pg_temp.crm_section(e,'totals','Стоимость и НДС',ARRAY['subtotal','vat','vat_amount','total']),
   pg_temp.crm_section(e,'documents','Документы',ARRAY['shared_files','files']),
   pg_temp.crm_section(e,'production','Подготовка к производству',ARRAY['production_date','manufacturer','painter','designer','ral_color','order_file','drawing','production_order','painting_order','eskiz','dwg_drawings'])))));
$$;
DO $$
DECLARE
 projects integer; catalog integer; orders integer; items integer; crm_folder integer; root integer;
 offers integer; products integer; contacts integer; crm_orders integer; eid integer; pid integer;
 rel integer; line_rel integer; f record; spec record; s record; stage_ids jsonb='{}';
 full_id integer; partial_id integer; hmap jsonb; imap jsonb; pmap jsonb; stage_order integer=0;
BEGIN
 SELECT id INTO STRICT projects FROM entities WHERE entity_key='projects';
 SELECT id INTO STRICT catalog FROM entities WHERE entity_key='catalog';
 SELECT id INTO STRICT orders FROM entities WHERE entity_key='orders';
 SELECT id INTO STRICT items FROM entities WHERE entity_key='items';
 SELECT id INTO STRICT root FROM pages WHERE path='/crm';
 SELECT id INTO crm_folder FROM entity_folders WHERE name_json->>'ru'='CRM' LIMIT 1;
 IF NOT EXISTS(SELECT 1 FROM entity_fields WHERE entity_id=orders AND field_key='order_number' AND field_type='text') THEN
   RAISE EXCEPTION 'ERP order number must remain text';
 END IF;
 FOR spec IN SELECT * FROM (VALUES
 ('Offers','/crm-offers','Все КП'),('offer_products','/crm-offer-products','Позиции КП'),
 ('contacts','/crm-contacts','Контакты проектов'),('offer_orders','/crm-orders','Заказы CRM')) AS x(k,path,title)
 LOOP
   IF NOT EXISTS(SELECT 1 FROM entities WHERE entity_key=spec.k) THEN
     INSERT INTO pages(name_json,path,parent_page_id,icon) VALUES(jsonb_build_object('ru',spec.title,'en',spec.title,'he',spec.title),spec.path,root,'table') RETURNING id INTO pid;
     INSERT INTO entities(entity_key,name_json,page_id,folder_id) VALUES(spec.k,jsonb_build_object('ru',spec.k,'en',spec.k,'he',spec.k),pid,crm_folder);
   END IF;
 END LOOP;
 SELECT id INTO offers FROM entities WHERE entity_key='Offers';
 SELECT id INTO products FROM entities WHERE entity_key='offer_products';
 SELECT id INTO contacts FROM entities WHERE entity_key='contacts';
 SELECT id INTO crm_orders FROM entities WHERE entity_key='offer_orders';
 -- Actual ERP document fields reused as metadata in upstream documents.
 FOREACH eid IN ARRAY ARRAY[offers,crm_orders] LOOP
   FOR f IN SELECT * FROM entity_fields WHERE entity_id=orders AND field_type NOT IN ('relation','lookup','function') AND field_key<>'order_number' LOOP
     INSERT INTO entity_fields(entity_id,field_key,name_json,field_type,sort_order,options_json,user_config_json,file_config_json,show_in_table)
     VALUES(eid,f.field_key,f.name_json,f.field_type,f.sort_order,f.options_json,f.user_config_json,
       CASE WHEN f.field_type='file' THEN '{"allowedSources":["server","link"]}'::jsonb ELSE f.file_config_json END,f.show_in_table)
     ON CONFLICT(entity_id,field_key) DO NOTHING;
   END LOOP;
   INSERT INTO entity_fields(entity_id,field_key,name_json,field_type,user_config_json)
   SELECT eid,'client',name_json,field_type,user_config_json FROM entity_fields WHERE entity_id=projects AND field_key='client'
   ON CONFLICT(entity_id,field_key) DO NOTHING;
   PERFORM pg_temp.crm_relation(eid,projects,'project','Проект / адрес','name');
   PERFORM pg_temp.crm_field(eid,'vat','НДС, %','number','{"defaultSource":"erp_vat"}');
   PERFORM pg_temp.crm_field(eid,'files','Файлы документа','files','{"file":{"documentTypes":[{"id":"source","name":"Исходные документы","allowedSources":["server","link"]},{"id":"measurement","name":"Замер","allowedSources":["server","link"]},{"id":"drawing","name":"Чертежи","allowedSources":["server","link"]},{"id":"contract","name":"Договор","allowedSources":["server","link"]}]}}');
   PERFORM pg_temp.crm_field(eid,'supplementary','Дополнительный заказ','boolean');
   PERFORM pg_temp.crm_field(eid,'activity','Последняя активность','activity');
   INSERT INTO activity_settings(entity_id,enabled) VALUES(eid,true) ON CONFLICT(entity_id) DO NOTHING;
 END LOOP;
 PERFORM pg_temp.crm_field(offers,'number','Номер КП','auto_number','{"numbering":{"prefix":"КП-","nextNumber":1,"minDigits":5}}');
 PERFORM pg_temp.crm_field(crm_orders,'order_number','Номер заказа','auto_number','{"numbering":{"prefix":"","nextNumber":50000,"minDigits":0}}');
 PERFORM pg_temp.crm_relation(crm_orders,offers,'offer','КП','number','crm_orders','Заказы CRM');
 PERFORM pg_temp.crm_field(offers,'skip_measurement','Замер уже выполнен','boolean');
 PERFORM pg_temp.crm_field(projects,'crm_files','Документы проекта','files','{"file":{"documentTypes":[{"id":"source","name":"Исходные документы","allowedSources":["server","link"]},{"id":"measurement","name":"Замер","allowedSources":["server","link"]},{"id":"drawing","name":"Чертежи","allowedSources":["server","link"]}]}}');
 FOREACH eid IN ARRAY ARRAY[offers,crm_orders] LOOP
   SELECT (relation_config_json->>'relationId')::int INTO rel FROM entity_fields WHERE entity_id=eid AND field_key='project';
   PERFORM pg_temp.crm_field(eid,'shared_files','Общие файлы проекта','lookup',jsonb_build_object('relation',jsonb_build_object('relationId',rel,'relatedFieldKey','crm_files')));
 END LOOP;
 PERFORM pg_temp.crm_field(contacts,'name','Имя','text','{"required":true}');
 PERFORM pg_temp.crm_field(contacts,'position','Должность','text');
 PERFORM pg_temp.crm_field(contacts,'phone','Телефон','phone');
 PERFORM pg_temp.crm_field(contacts,'email','Email','email');
 PERFORM pg_temp.crm_field(contacts,'comment','Комментарий','textarea');
 PERFORM pg_temp.crm_relation(contacts,projects,'project','Проект','name','crm_contacts','Контакты проекта');
 PERFORM pg_temp.crm_relation(products,catalog,'product','Товар каталога','product_name');
 line_rel := pg_temp.crm_relation(products,offers,'offer','КП','number');
 PERFORM pg_temp.crm_field(offers,'products','Товары КП','relation',jsonb_build_object('relation',jsonb_build_object('relationId',line_rel,'relatedFieldKey','location','selectionMode','multiple','allowCreate',true)));
 PERFORM pg_temp.crm_field(products,'location','Место расположения','text');
 PERFORM pg_temp.crm_field(products,'quantity','Количество','number','{"required":true}');
 FOR spec IN SELECT * FROM (VALUES
   ('price','Цена','product_price'),('manufacturer_price','Цена производителя','product_manufacturer_price'),
   ('paint_price','Цена покраски','product_paint_price'),('designer_price','Цена проектировщика','product_designer_price'),
   ('sku','Артикул','product_sku'),('architect_sku','Артикул архитектора','product_manufacturer_sku')) AS x(k,n,src)
 LOOP
   PERFORM pg_temp.crm_field(products,spec.k,spec.n,CASE WHEN spec.k IN ('sku','architect_sku') THEN 'text' ELSE 'number' END,
     jsonb_build_object('copy',jsonb_build_object('relationFieldKey','product','sourceFieldKey',spec.src)));
 END LOOP;
 SELECT (relation_config_json->>'relationId')::int INTO rel FROM entity_fields WHERE entity_id=products AND field_key='product';
 IF NOT EXISTS(SELECT 1 FROM entity_fields WHERE entity_id=products AND field_key='unit') THEN
   INSERT INTO entity_fields(entity_id,field_key,name_json,field_type,options_json,copy_value_config_json)
   SELECT products,'unit',jsonb_build_object('ru','Единица измерения'),'select',options_json,
     '{"relationFieldKey":"product","sourceFieldKey":"product_units_of_measurement"}' FROM entity_fields WHERE entity_id=catalog AND field_key='product_units_of_measurement';
 END IF;
 PERFORM pg_temp.crm_field(products,'amount','Сумма без НДС','function','{"formula":{"expression":"{quantity} * {price}","decimals":2}}');
 PERFORM pg_temp.crm_field(offers,'subtotal','Итого без НДС','function',jsonb_build_object('formula',jsonb_build_object('expression','{aggregate:sum}','decimals',2,'sources',jsonb_build_array(jsonb_build_object('kind','aggregate','key','aggregate:sum','targetEntityId',products,'value',jsonb_build_object('scope','entity','fieldKey','amount'),'join',jsonb_build_object('kind','relation','relationId',line_rel,'baseSide','target'),'aggregate','sum')))));
 PERFORM pg_temp.crm_field(offers,'vat_amount','Сумма НДС','function','{"formula":{"expression":"{subtotal} * {vat} / 100","decimals":2}}');
 PERFORM pg_temp.crm_field(offers,'total','Итого с НДС','function','{"formula":{"expression":"{subtotal} + {vat_amount}","decimals":2}}');
 FOR spec IN SELECT * FROM (VALUES
 ('new','Новый'),('preparing','Создание КП'),('sent','КП отправлено клиенту'),('interested','Заинтересованный'),('signed','КП подписан'),
 ('contract_request','Отправлен запрос на контракт'),('lawyer','Передано адвокату'),('contract_approval','Согласование с клиентом'),
 ('contract_signed','Контракт подписан'),('management','Управление проектами'),('measurement','Замер'),('design','Проектирование'),
 ('customer_approval','Согласование с заказчиком'),('partial','Частично передано в производство'),('production','Передано в производство'),('done','Выполнено'),('lost','Не реализовано')) AS x(k,n)
 LOOP
   INSERT INTO entity_statuses(entity_id,status_key,name_json,is_default,is_final,sort_order,color)
   VALUES(offers,spec.k,jsonb_build_object('ru',spec.n,'en',spec.n,'he',spec.n),spec.k='new',spec.k IN ('done','lost'),stage_order, '#3b82f6')
   ON CONFLICT(entity_id,status_key) DO NOTHING;
   stage_order := stage_order+1;
 END LOOP;
 SELECT jsonb_object_agg(status_key,id) INTO stage_ids FROM entity_statuses WHERE entity_id=offers;
 FOR spec IN SELECT * FROM (VALUES ('new','В составе КП'),('partial','Частично передано в производство'),('production','Передано в производство')) AS x(k,n) LOOP
   INSERT INTO entity_statuses(entity_id,status_key,name_json,is_default,color)
   VALUES(products,spec.k,jsonb_build_object('ru',spec.n,'en',spec.n,'he',spec.n),spec.k='new','#10b981') ON CONFLICT(entity_id,status_key) DO NOTHING;
 END LOOP;
 SELECT id INTO partial_id FROM entity_statuses WHERE entity_id=products AND status_key='partial';
 SELECT id INTO full_id FROM entity_statuses WHERE entity_id=products AND status_key='production';
 -- Reuse existing department pages; the source entity is shared.
 FOR spec IN SELECT * FROM (VALUES
 ('/crm-sales','Отдел продаж',ARRAY['new','preparing','sent','interested','signed','lost']),
 ('/crm-contract','Отдел контрактования',ARRAY['signed','contract_request','lawyer','contract_approval','contract_signed','management','lost']),
 ('/crm-design','Замеры и проектирование',ARRAY['management','measurement','design','customer_approval','partial','production','done'])) AS x(path,title,keys) LOOP
   SELECT id INTO pid FROM pages WHERE path=spec.path;
   IF pid IS NULL THEN INSERT INTO pages(name_json,path,parent_page_id) VALUES(jsonb_build_object('ru',spec.title),spec.path,root) RETURNING id INTO pid; END IF;
   IF EXISTS(SELECT 1 FROM entities WHERE page_id=pid AND id<>offers) THEN RAISE EXCEPTION 'Department page already belongs to another entity'; END IF;
   UPDATE pages SET mirror_entity_id=offers,status_scope_json=jsonb_build_object('statusIds',(SELECT jsonb_agg((stage_ids->>k)::int) FROM unnest(spec.keys) k),'includeNoStatus',false,'allowAllChanges',false)
   WHERE id=pid AND mirror_entity_id IS NULL;
   INSERT INTO views(entity_id,target_page_id,view_key,name_json,is_default,config_json)
   VALUES(offers,pid,replace(trim(both '/' from spec.path),'-','_'),jsonb_build_object('ru','Канбан'),true,
   '{"viewType":"kanban","kanban":{"titleField":"project","fields":["number","client","total","activity"],"showLabels":true,"hideEmptyFields":true}}')
   ON CONFLICT DO NOTHING;
 END LOOP;
 SELECT coalesce(jsonb_object_agg(field_key,field_key),'{}') INTO hmap FROM entity_fields
 WHERE entity_id=orders AND is_active AND field_type NOT IN ('lookup','function') AND field_key<>'order_number';
 SELECT coalesce(jsonb_object_agg(field_key,field_key),'{}') INTO imap FROM entity_fields
 WHERE entity_id=crm_orders AND field_type NOT IN ('lookup','function','activity','auto_number') AND field_key<>'offer';
 INSERT INTO transfer_policies(entity_id,config) VALUES(offers,jsonb_build_object(
 'enabled',true,'lineRelationFieldKey','products','labelFieldKey','product','quantityFieldKey','quantity',
 'targetEntityId',orders,'targetLineEntityId',items,'targetQuantityFieldKey','quantity','targetParentFieldKey','order_number',
 'transferStatusId',(stage_ids->>'production')::int,'partialStatusId',(stage_ids->>'partial')::int,
 'headerMappings',hmap,'lineMappings','{"item_name":"product","unit_price":"price","mnf_cost_unit":"manufacturer_price","stoimost_pokraski_za_m_kv_ed":"paint_price","designer_cost":"designer_price"}'::jsonb,
 'headerToLineMappings','{"client":"client","project_name":"project"}'::jsonb,
 'linePartialStatusId',partial_id,'lineFullStatusId',full_id,
 'intermediateEntityId',crm_orders,'intermediateSourceFieldKey','offer','intermediateNumberFieldKey','order_number',
 'targetNumberFieldKey','order_number','intermediateMappings',imap)) ON CONFLICT(entity_id) DO NOTHING;
 -- Published CRM cards use the existing shared form/related-table renderer.
 FOREACH eid IN ARRAY ARRAY[offers,crm_orders] LOOP
   IF NOT EXISTS(SELECT 1 FROM card_templates WHERE entity_id=eid AND page_id IS NULL AND state='published') THEN
     INSERT INTO card_templates(entity_id,name,state,layout)
     SELECT eid,'CRM','published',pg_temp.crm_layout(eid,eid=offers);
   END IF;
 END LOOP;
END $$;
COMMIT;
