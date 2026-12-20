import test from 'node:test';
import assert from 'node:assert/strict';
import {db, pool} from '@workspace/db';
import {sql} from 'drizzle-orm';
import {automationTemplateRevision} from './automation-template';
import {canonicalDocumentRequestKey} from './document-generation';

test('saved automation follows publications only, stays within its template and keys runs by the actual version', async () => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.REPLIT_ENVIRONMENT, 'development');
  try {
    await db.transaction(async tx => {
      await tx.execute(sql`CREATE TEMP TABLE document_templates(id int, entity_id int, is_archived boolean) ON COMMIT DROP`);
      await tx.execute(sql`CREATE TEMP TABLE document_template_revisions(id int, template_id int, revision int, state text) ON COMMIT DROP`);
      await tx.execute(sql`INSERT INTO pg_temp.document_templates VALUES (1,10,false),(2,10,false),(3,10,true)`);
      await tx.execute(sql`INSERT INTO pg_temp.document_template_revisions VALUES (11,1,1,'published'),(12,1,2,'draft'),(21,2,9,'published'),(31,3,4,'published')`);
      const resolve = (anchor=11, entity=10) => automationTemplateRevision(entity,anchor,tx);
      const key = (revisionId:number) => canonicalDocumentRequestKey({callerKey:'same',recordId:5,revisionId,output:{destination:'local',localFolderId:1,targetFileFieldKey:'doc',filenameTemplate:'doc',overwrite:'replace',outputFormat:'docx'}});
      const first = await resolve();
      assert.equal(first,11);
      await tx.execute(sql`INSERT INTO pg_temp.document_template_revisions VALUES (13,1,3,'published'),(14,1,4,'draft')`);
      assert.equal(await resolve(),13);
      assert.equal(key(await resolve()),key(await resolve(13)));
      assert.notEqual(key(first),key(await resolve()));
      for(const anchor of [12,31,99]) await assert.rejects(resolve(anchor),/not found/);
      await assert.rejects(resolve(11,42),/not found/);
    });
  } finally {await pool.end();}
});
