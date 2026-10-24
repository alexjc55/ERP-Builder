BEGIN;
ALTER TABLE record_transfers ADD COLUMN IF NOT EXISTS document_selections jsonb NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS project_document_policies (
 entity_id integer PRIMARY KEY REFERENCES entities(id),
 project_entity_id integer NOT NULL REFERENCES entities(id),
 project_relation_field_key text,
 CHECK ((entity_id=project_entity_id AND project_relation_field_key IS NULL) OR
        (entity_id<>project_entity_id AND project_relation_field_key IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS project_documents (
 id serial PRIMARY KEY, project_id integer NOT NULL REFERENCES entity_records(id),
 owner_id integer REFERENCES entity_records(id), title text NOT NULL, type text NOT NULL,
 tags jsonb NOT NULL DEFAULT '[]', version integer NOT NULL DEFAULT 1,
 current_revision_id integer, archived boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS project_documents_project_idx ON project_documents(project_id);
CREATE TABLE IF NOT EXISTS project_document_revisions (
 id serial PRIMARY KEY, document_id integer NOT NULL REFERENCES project_documents(id),
 file jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(document_id,id)
);
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='project_document_current_revision_fk') THEN
 ALTER TABLE project_documents ADD CONSTRAINT project_document_current_revision_fk
 FOREIGN KEY(id,current_revision_id) REFERENCES project_document_revisions(document_id,id);
 END IF;
END $$;
COMMIT;
