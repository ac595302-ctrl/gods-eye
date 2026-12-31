import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("export_corpus", Path(__file__).with_name("export_corpus.py"))
export = importlib.util.module_from_spec(spec)
spec.loader.exec_module(export)


class CorpusTests(unittest.TestCase):
    def test_legacy_project_receipts_require_explicit_policy_and_safe_producer(self):
        row = {"sensitivity": "internal", "quarantine_status": "clear", "deleted_at": None,
               "source_app": "global-feed", "source_kind": "blackboard", "origin_class": "app_snapshot"}
        allowed = {"modelProcessing": "allowed", "exportPolicy": "allowed"}
        self.assertTrue(export.allowed_project_source(row, allowed))
        self.assertFalse(export.allowed_project_source(row, {"modelProcessing": "allowed", "exportPolicy": "restricted"}))
        self.assertFalse(export.allowed_project_source({**row, "source_app": "gmail"}, allowed))
        self.assertFalse(export.allowed_project_source({**row, "source_kind": "session_event"}, allowed))
        self.assertFalse(export.allowed_project_source({**row, "origin_class": "private_account"}, allowed))
        self.assertFalse(export.allowed_project_source({**row, "quarantine_status": "quarantined"}, allowed))

    def test_unicode_offsets_and_final_tail(self):
        text = "é🌎" * 2700
        spans = list(export.chunks(text))
        self.assertEqual(spans[-1][1], len(text))
        for start, end, body in spans:
            self.assertEqual(body, text[start:end])
            self.assertLessEqual(len(body), 2400)
        self.assertEqual(spans[0][1] - spans[1][0], 200)

    def test_ordinary_task_names_are_not_mistaken_for_credentials(self):
        text = "run-control-task-cancellation-and-observation-history"
        self.assertEqual(export.redact(text), text)

    def test_redaction_and_nonoverwrite(self):
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp) / "corpus"
            c = export.Corpus(out)
            c.add("one", "email", "Title", "visit https://github.com/a/invitations/secret and sk-proj-" + "x" * 28)
            c.finish({})
            record = json.loads((out / "records.jsonl").read_text())
            self.assertNotIn("/invitations/secret", record["text"])
            self.assertNotIn("sk-proj-", record["text"])
            with self.assertRaises(FileExistsError):
                export.Corpus(out)

    def test_repeated_text_shares_embedding_input_without_losing_policy_locators(self):
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp) / "out"
            c = export.Corpus(out)
            c.add("public", "source", "Public", "shared exact text", privacy_policy={"sensitivity": "public"})
            c.add("private", "source", "Private", "shared exact text", privacy_policy={"sensitivity": "private-project"})
            manifest = c.finish({})
            locators = [json.loads(line) for line in (out / "chunks.jsonl").read_text().splitlines()]
            self.assertEqual(len(locators), 2)
            self.assertEqual(locators[0]["embedding_input_id"], locators[1]["embedding_input_id"])
            self.assertNotEqual(locators[0]["privacy_policy"], locators[1]["privacy_policy"])
            self.assertEqual(manifest["counts"]["unique_embedding_inputs"], 1)
            self.assertEqual(len((out / "embedding_inputs.jsonl").read_text().splitlines()), 1)

    def test_mail_attachment_dedup_keeps_both_parent_links(self):
        from email.message import EmailMessage
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            mail = root / "emails"
            mail.mkdir()
            for name in ("one", "two"):
                message = EmailMessage()
                message["Subject"] = name
                message.set_content("Exact source text")
                message.add_attachment(b"same image", maintype="image", subtype="png", filename=name + ".png")
                (mail / (name + ".eml")).write_bytes(message.as_bytes())
            c = export.Corpus(root / "out")
            counts = export.export_emails(c, mail)
            c.finish({})
            self.assertEqual(counts["messages"], 2)
            self.assertEqual(counts["attachment_references"], 2)
            self.assertEqual(len(list((root / "email-attachments").iterdir())), 1)
            rows = [json.loads(line) for line in (root / "out/records.jsonl").read_text().splitlines()]
            self.assertEqual(len({r["parent_record_id"] for r in rows if "parent_record_id" in r}), 2)

    def test_policy_boundary_and_source_database_unchanged(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            db = root / "source.sqlite"
            con = sqlite3.connect(db)
            con.executescript("""
            CREATE TABLE intel_world_memory_sources(id,title,source_app,metadata_json,deleted_at,quarantine_status,sensitivity,created_at,updated_at,tags_json);
            CREATE TABLE intel_world_memory_object_sources(object_id,source_id);
            CREATE TABLE intel_world_memory_objects(id,display_label,description,metadata_json,deleted_at,quarantine_status,review_status,sensitivity,kind,subtype,revision,aliases_json,identifiers_json,epistemic_class,confidence_mode,confidence_calibrated,created_at,updated_at);
            CREATE TABLE intel_world_memory_relation_sources(relation_id,source_id);
            CREATE TABLE intel_world_memory_relations(id,source_object_id,target_object_id,origin_source_id,deleted_at,quarantine_status,label,relation_type,description,revision,direction,status,epistemic_status,validation_status,evidence_json,confidence_mode,confidence_calibrated);
            CREATE TABLE intel_news_memory_projections(revision_id,world_memory_source_id,review_status,status);
            CREATE TABLE intel_news_article_revisions(id,article_id,revision_number,title,summary,content,publisher,published_at,image_url,language);
            CREATE TABLE intel_news_articles(id,normalized_url,current_revision_id);
            """)
            policy = json.dumps({"policyEnvelope": {"modelProcessing": "allowed", "exportPolicy": "allowed"}})
            for sid, sensitivity, meta in [("public", "public", policy), ("private", "internal", policy), ("denied", "public", "{}")]:
                con.execute("INSERT INTO intel_world_memory_sources VALUES(?,?,?,?,NULL,'clear',?,'now','now','[]')", (sid, sid, "global-feed", meta, sensitivity))
            for oid, sources in [("safe", ["public"]), ("mixed", ["public", "private"]), ("orphan", []), ("denied", ["denied"])]:
                con.execute("INSERT INTO intel_world_memory_objects VALUES(?,?,?,'{}',NULL,'clear','unreviewed','public','entity','person',1,'[]','{}','observed','uncalibrated',0,'now','now')", (oid, oid, oid + " text"))
                con.executemany("INSERT INTO intel_world_memory_object_sources VALUES(?,?)", [(oid, sid) for sid in sources])
            con.executescript("""
              CREATE TABLE intel_world_memory_promotion_decisions(candidate_type,canonical_target_id,batch_id);
              ALTER TABLE intel_news_memory_projections ADD COLUMN promotion_batch_id;
              ALTER TABLE intel_news_memory_projections ADD COLUMN promoted_at;
              ALTER TABLE intel_news_memory_projections ADD COLUMN id;
              INSERT INTO intel_world_memory_promotion_decisions VALUES('object','orphan','batch');
              INSERT INTO intel_news_memory_projections VALUES('revision','public','approved','projected','batch','now','projection');
              ALTER TABLE intel_world_memory_relations ADD COLUMN metadata_json;
              INSERT INTO intel_world_memory_relations VALUES('metadata-link','safe','orphan',NULL,NULL,'clear','mentions','mentions','Source-backed',1,'directed','draft','observed','valid','[]','unassessed',0,'{"originSourceId":"public"}');
              INSERT INTO intel_world_memory_relations VALUES('unattributed-link','safe','orphan',NULL,NULL,'clear','mentions','mentions','No source receipt',1,'directed','draft','provisional','unvalidated','[]','unassessed',0,'{}');
            """)
            con.commit()
            con.close()
            before = export.digest(db.read_bytes())
            c = export.Corpus(root / "out")
            coverage = export.export_memory(c, db)
            c.finish(coverage)
            self.assertEqual(before, export.digest(db.read_bytes()))
            rows = [json.loads(line) for line in (root / "out/records.jsonl").read_text().splitlines()]
            self.assertEqual([r["canonical_id"] for r in rows if r["record_kind"] == "canonical_object"], ["safe", "orphan"])
            self.assertEqual(coverage["reviewed_identity_training_pairs"], 0)
            self.assertEqual(coverage["excluded"]["object_missing_or_mixed_policy_bindings"], 2)
            self.assertEqual([r["canonical_id"] for r in rows if r["record_kind"] == "canonical_relation"], ["metadata-link"])
            self.assertEqual(coverage["excluded"]["relation_endpoint_or_source_policy"], 1)
            search = sqlite3.connect(root / "out/search.sqlite")
            self.assertEqual(search.execute("select count(*) from chunks where chunks match 'safe'").fetchone()[0], 1)
            self.assertEqual(search.execute("pragma integrity_check").fetchone()[0], "ok")
            search.close()


if __name__ == "__main__":
    unittest.main()
