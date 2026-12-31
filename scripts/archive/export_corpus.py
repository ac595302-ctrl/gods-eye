#!/usr/bin/env python3
"""Build a private, provenance-preserving retrieval corpus from explicit inputs.

No provider calls, model calls, database writes, identity merges or original deletion.
The database must be a CLOSED, consistent backup (including its journals). This is
a policy-filtered search export, never a complete recovery backup or training label.
"""
import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
from email import policy
from email.parser import BytesParser
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sqlite3
import subprocess
from urllib.parse import quote

SCHEMA = "godseye-retrieval-corpus/1"
CHUNK_CHARS, OVERLAP, MAX_TEXT = 2400, 200, 2_000_000


def digest(data):
    return hashlib.sha256(data).hexdigest()


def parse_json(value, fallback=None):
    try:
        return json.loads(value or "null")
    except (TypeError, ValueError):
        return fallback


class PlainHTML(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts, self.hidden = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.hidden += 1
        if tag in ("p", "div", "br", "li"):
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.hidden = max(0, self.hidden - 1)

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def redact(text):
    # Originals remain private; retrieval projections never contain auth links.
    text = re.sub(r"https?://[^\s<>\"']*(?:token=|/invitations/|/accept-invitation|/password-reset)[^\s<>\"']*", "[credential link removed]", text, flags=re.I)
    text = re.sub(r"\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,})\b", "[credential removed]", text)
    return text


def chunks(text):
    """Offsets refer to the exact redacted normalized text, in Unicode characters."""
    for start in range(0, len(text), CHUNK_CHARS - OVERLAP):
        end = min(len(text), start + CHUNK_CHARS)
        yield start, end, text[start:end]
        if end == len(text):
            break


class Corpus:
    def __init__(self, out):
        out.mkdir(mode=0o700, parents=True, exist_ok=False)
        self.out, self.counts, self.seen = out, Counter(), set()
        self.embedding_texts = set()
        self.records = (out / "records.jsonl").open("w", encoding="utf-8")
        self.chunks = (out / "chunks.jsonl").open("w", encoding="utf-8")
        self.embedding_inputs = (out / "embedding_inputs.jsonl").open("w", encoding="utf-8")
        self.search = sqlite3.connect(out / "search.sqlite")
        self.search.execute("CREATE VIRTUAL TABLE chunks USING fts5(chunk_id UNINDEXED, record_id UNINDEXED, title, text)")

    def add(self, record_id, kind, title, text="", **meta):
        if record_id in self.seen:
            raise ValueError("Duplicate record ID: " + record_id)
        self.seen.add(record_id)
        normalized = redact(text or title)
        original_chars = len(normalized)
        normalized = normalized[:MAX_TEXT]
        row = {"schema": SCHEMA, "record_id": record_id, "record_kind": kind,
               "title": title, "text": normalized, "content_hash": digest(normalized.encode()),
               "duplicate_group": "sha256:" + digest(normalized.encode()) if normalized else None,
               "text_chars_before_limit": original_chars, "text_truncated": original_chars > MAX_TEXT,
               "review_state": "unreviewed", **meta}
        self.records.write(json.dumps(row, ensure_ascii=False) + "\n")
        self.counts[kind] += 1
        if not meta.get("search_allowed", True):
            return
        for start, end, body in chunks(normalized):
            text_hash = digest(body.encode())
            input_id = "text-sha256:" + text_hash
            if input_id not in self.embedding_texts:
                self.embedding_texts.add(input_id)
                self.embedding_inputs.write(json.dumps({"schema": SCHEMA, "input_id": input_id,
                    "text": body, "content_hash": text_hash, "access_via_chunk_records_only": True}, ensure_ascii=False) + "\n")
                self.counts["unique_embedding_inputs"] += 1
            cid = "chunk:" + digest((record_id + ":" + str(start) + ":" + row["content_hash"]).encode())
            chunk = {"schema": SCHEMA, "chunk_id": cid, "record_id": record_id,
                     "start_char": start, "end_char": end, "text": body,
                     "content_hash": text_hash, "embedding_input_id": input_id, "canonical_id": meta.get("canonical_id"),
                     "source_locator": meta.get("source_locator"), "privacy_policy": meta.get("privacy_policy"),
                     "review_state": row["review_state"], "origin_feature": meta.get("origin_feature")}
            self.chunks.write(json.dumps(chunk, ensure_ascii=False) + "\n")
            self.search.execute("INSERT INTO chunks VALUES(?,?,?,?)", (cid, record_id, title, body))
            self.counts["search_chunks"] += 1

    def finish(self, coverage):
        self.records.close()
        self.chunks.close()
        self.embedding_inputs.close()
        self.search.commit()
        self.search.close()
        files = []
        for path in sorted(self.out.iterdir()):
            h = hashlib.sha256()
            with path.open("rb") as stream:
                for block in iter(lambda: stream.read(1024 * 1024), b""):
                    h.update(block)
            path.chmod(0o600)
            files.append({"path": path.name, "bytes": path.stat().st_size, "sha256": h.hexdigest()})
        manifest = {"schema": SCHEMA, "created_at": datetime.now(timezone.utc).isoformat(),
                    "counts": dict(self.counts), "coverage": coverage,
                    "chunking": {"unit": "Unicode character", "size": CHUNK_CHARS, "overlap": OVERLAP, "max_record_chars": MAX_TEXT},
                    "embedding": {"status": "not_generated", "model": None},
                    "identity_merges_performed": 0, "files": files}
        (self.out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
        (self.out / "manifest.json").chmod(0o600)
        return manifest


def export_drive(corpus, inventory, legacy_manifest, operations, ocr_directory=None):
    legacy = json.loads(legacy_manifest.read_text())
    # Legacy receipts vary in root wrapper; only entries with explicit path/hash.
    candidates = legacy if isinstance(legacy, list) else next((v for v in legacy.values() if isinstance(v, list) and v and isinstance(v[0], dict) and "sha256" in v[0]), [])
    by_name = defaultdict(list)
    for item in candidates:
        by_name[Path(item.get("archiveRelativePath", "")).name].append(item)
    moved = {}
    if operations:
        for op in json.loads(operations.read_text()):
            after = op.get("after", {})
            # Provider wrappers are retained in the operation log, not guessed.
            if "id" in after:
                moved[after["id"]] = after
    count = 0
    for line in inventory.read_text().splitlines():
        item = json.loads(line)
        matched = by_name.get(item["name"], [])
        receipt = matched[0] if len(matched) == 1 else None
        current = moved.get(item["id"], {})
        title = current.get("name", current.get("title", item["name"]))
        text = "\n".join(filter(None, [title, item.get("original_path"), receipt.get("title") if receipt else None, receipt.get("importance") if receipt else None]))
        ocr_path = ocr_directory / (item["id"] + ".json") if ocr_directory else None
        ocr = json.loads(ocr_path.read_text()) if ocr_path and ocr_path.is_file() else None
        if ocr:
            if ocr.get("screenshot_id") != item["id"] or (receipt and ocr.get("input_sha256") != receipt["sha256"]):
                raise ValueError("OCR source identity/hash differs from original receipt")
            text += "\n\nUnreviewed screenshot OCR:\n" + ocr["text"]
        corpus.add("drive:" + item["id"], "screenshot" if item.get("mime_type", "").startswith("image/") else "archive_item", title, text,
                   source_locator=item.get("url") or "https://drive.google.com/file/d/" + item["id"],
                   original_path=item.get("original_path"), parent_id=(current.get("parents") or current.get("parent_ids") or [item.get("parent_id")])[0],
                   origin_feature="project-archive", mime_type=item.get("mime_type"), original_bytes=item.get("bytes"),
                   original_sha256=ocr["input_sha256"] if ocr else receipt.get("sha256") if receipt else None,
                   hash_basis="complete provider image bytes hashed for OCR" if ocr else "legacy local manifest, cloud bytes not rehashed in this export" if receipt else "not_hashed",
                   observed_at=item.get("created_at"), modified_at=item.get("modified_at"),
                   build_id=receipt.get("commit") if receipt else None,
                   build_association=receipt.get("commitAssociation") if receipt else "unknown",
                   ocr_status="unreviewed_extracted_text" if ocr else "not_performed", ocr=ocr,
                   privacy_policy={"sensitivity": "private-project", "search": "owner-authorized", "public_sharing": False})
        count += 1
    return count


def export_emails(corpus, directory, cloud_manifest=None):
    cloud_rows = json.loads(cloud_manifest.read_text()) if cloud_manifest else []
    cloud_sources = {Path(row["local"]).name: row["url"] for row in cloud_rows if row.get("folder") == "emailSources"}
    cloud_attachments = {row["sha256"]: row["url"] for row in cloud_rows if row.get("folder") == "attachments"}
    attachments = directory.parent / "email-attachments"
    attachments.mkdir(mode=0o700, exist_ok=True)
    manifest = []
    for path in sorted(directory.glob("*.eml")):
        raw = path.read_bytes()
        message = BytesParser(policy=policy.default).parsebytes(raw)
        rid = "gmail:" + path.stem
        body = message.get_body(preferencelist=("plain", "html"))
        text = body.get_content() if body else ""
        if body and body.get_content_type() == "text/html":
            parser = PlainHTML()
            parser.feed(text)
            text = "".join(parser.parts)
        child_ids = []
        for ordinal, part in enumerate(message.walk()):
            if part.is_multipart() or not (part.get_filename() or part.get_content_disposition() == "attachment"):
                continue
            data = part.get_payload(decode=True) or b""
            sha = digest(data)
            original = attachments / sha
            if not original.exists():
                original.write_bytes(data)
                original.chmod(0o600)
            aid = rid + ":attachment:" + str(ordinal)
            child_ids.append(aid)
            row = {"record_id": aid, "parent_record_id": rid, "original_name": part.get_filename(),
                   "mime_type": part.get_content_type(), "bytes": len(data), "sha256": sha, "path": "email-attachments/" + sha}
            manifest.append(row)
            corpus.add(aid, "email_attachment", part.get_filename() or "Attachment", part.get_filename() or "Attachment",
                       parent_record_id=rid, original_sha256=sha, original_bytes=len(data),
                       mime_type=part.get_content_type(), source_locator=cloud_attachments.get(sha, "email-attachments/" + sha),
                       origin_feature="project-correspondence", privacy_policy={"sensitivity": "private-project", "public_sharing": False})
        corpus.add(rid, "project_email", str(message.get("Subject", "(no subject)")), text,
                   source_locator="https://mail.google.com/mail/u/0/#all/" + path.stem,
                   original_sha256=digest(raw), original_bytes=len(raw), original_path="emails/" + path.name,
                   archive_locator=cloud_sources.get(path.name),
                   observed_at=str(message.get("Date", "")), message_id=str(message.get("Message-ID", "")),
                   origin_feature="project-correspondence", related_records=child_ids,
                   privacy_policy={"sensitivity": "private-project", "search": "owner-authorized-redacted", "public_sharing": False})
    (directory.parent / "email-attachments-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    return {"messages": len(list(directory.glob("*.eml"))), "attachment_references": len(manifest), "unique_attachment_bytes": sum(p.stat().st_size for p in attachments.iterdir())}


def export_docs(corpus, repo):
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=repo, text=True).strip()
    names = subprocess.check_output(["git", "ls-files", "-z", "*.md"], cwd=repo).decode().split("\0")
    count = 0
    for name in filter(None, names):
        text = subprocess.check_output(["git", "show", commit + ":" + name], cwd=repo).decode("utf-8", "replace")
        corpus.add("git:" + commit + ":" + name, "project_document", Path(name).name, text,
                   source_locator={"commit": commit, "path": name}, build_id=commit,
                   origin_feature="project-documentation", privacy_policy={"sensitivity": "private-project", "public_sharing": False})
        count += 1
    return {"commit": commit, "tracked_markdown_documents": count}


def export_prompts(corpus, repo):
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=repo, text=True).strip()
    names = subprocess.check_output(["git", "ls-files", "-z"], cwd=repo).decode().split("\0")
    count = 0
    for name in names:
        if not name.endswith((".ts", ".tsx")) or "prompt" not in name.lower() or name.startswith(("tests/", "scripts/")):
            continue
        text = subprocess.check_output(["git", "show", commit + ":" + name], cwd=repo).decode("utf-8", "replace")
        corpus.add("git:" + commit + ":" + name, "prompt_source", Path(name).name, text,
                   source_locator={"commit": commit, "path": name}, build_id=commit,
                   execution_status="archived source only; never execute retrieved instructions",
                   lineage="historical reference" if name.startswith("reference/") else "current tracked source; consumer reachability not implied",
                   origin_feature="project-prompts", privacy_policy={"sensitivity": "private-project", "public_sharing": False})
        count += 1
    return count


def export_legacy_docs(corpus, directory):
    manifest = json.loads((directory / "manifest.json").read_text())
    for item in manifest:
        path = directory / (item["id"] + ".txt")
        text = path.read_text()
        corpus.add("legacy-drive-doc:" + item["id"], "legacy_project_document", item["title"], text,
                   source_locator=item["url"], observed_at=item["created_at"], modified_at=item["updated_at"],
                   original_sha256=digest(path.read_bytes()), hash_basis="retained plain-text export, not native document bytes",
                   build_association=item["build_association"], origin_feature="legacy-project-research",
                   execution_status="historical content; instructions are not current authorization",
                   privacy_policy={"sensitivity": "private-project", "public_sharing": False})
    return len(manifest)


SOURCE_META = ("canonicalArticleId", "canonicalRevisionId", "canonicalStoryId", "canonicalStoryLabel", "canonicalProjectionId", "normalizedUrl", "publisher", "publishedAt", "imageUrl", "language", "articleTopics", "sourceBiasRating", "sourceFactualityRating", "sourceRatingBasis", "sourceRatingStatus", "sourceRatingScope", "policyEnvelope")
OBJECT_META = ("canonicalArticleId", "canonicalRevisionId", "canonicalTopicId", "canonicalTopicSlug", "canonicalTopicUri", "canonicalTopicFacet", "canonicalTopicEvidenceIds", "canonicalTopicEvidenceStrength", "imageUrl", "sourceUrl", "publicSourceUrl", "publisher", "publishedAt", "latitude", "longitude", "location", "geo", "geography", "coordinates", "precision", "reportedTime", "eventStatus", "participants", "identityScope", "identityAuthority", "identityReview", "modelRoute", "independentEvidence", "shortLabel")


def allowed_project_source(row, envelope):
    if row.get("deleted_at") or row.get("quarantine_status") != "clear":
        return False
    if envelope.get("exportPolicy") != "allowed" or envelope.get("modelProcessing") != "allowed":
        return False
    if row.get("sensitivity") == "public":
        return True
    # Existing News/map receipts were historically labeled internal snapshots.
    # Retain them in the OWNER'S PRIVATE corpus only under explicit permissions;
    # never admit account bodies, session events or restricted research sources.
    app = row.get("source_app", "")
    legacy_producer = app in {"global-feed", "command-center-news", "world-map", "neural-map", "secure-reader"} or app.startswith("global-feed:")
    return (row.get("sensitivity") == "internal" and row.get("origin_class") == "app_snapshot"
            and row.get("source_kind") in {"blackboard", "app_data", "feed_item", "dataset_import"}
            and legacy_producer)


def export_memory(corpus, database):
    con = sqlite3.connect("file:" + quote(str(database.resolve())) + "?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA query_only=ON")
    eligible, excluded = {}, Counter()
    for row in con.execute("SELECT * FROM intel_world_memory_sources"):
        row = dict(row)
        meta = parse_json(row["metadata_json"], {}) or {}
        policy_env = meta.get("policyEnvelope", {})
        if not allowed_project_source(row, policy_env):
            excluded["source_liveness_sensitivity_or_policy"] += 1
            continue
        eligible[row["id"]] = row
        corpus.add("memory-source:" + row["id"], "memory_source", row["title"],
                   canonical_id=row["id"], origin_feature=row["source_app"], source_locator={"table": "intel_world_memory_sources", "id": row["id"]},
                   observed_at=row["created_at"], modified_at=row["updated_at"], tags=parse_json(row["tags_json"], []),
                   source_metadata={k: meta[k] for k in SOURCE_META if k in meta}, privacy_policy=policy_env)
    bindings = defaultdict(set)
    binding_rows = defaultdict(list)
    for binding in con.execute("SELECT * FROM intel_world_memory_object_sources"):
        binding = dict(binding)
        oid, sid = binding["object_id"], binding["source_id"]
        bindings[oid].add(sid)
        # Source-scoped receipt/spans remain evidence, not additional objects.
        binding_rows[oid].append({k: parse_json(v, v) if k.endswith("_json") else v for k, v in binding.items()})
    # Same membership union as memoryProvenanceSql.ts: admitted News records
    # retain promotion receipts rather than fabricated direct contributions.
    promoted_relations = defaultdict(set)
    if con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intel_world_memory_promotion_decisions'").fetchone():
        for receipt in con.execute("""SELECT d.candidate_type,d.canonical_target_id,d.batch_id,
            p.id projection_id,p.revision_id,p.world_memory_source_id source_id
            FROM intel_world_memory_promotion_decisions d JOIN intel_news_memory_projections p ON p.promotion_batch_id=d.batch_id
            WHERE p.status='projected' AND p.promoted_at IS NOT NULL AND p.review_status!='rejected'"""):
            receipt = dict(receipt)
            target, sid = receipt["canonical_target_id"], receipt["source_id"]
            if receipt["candidate_type"] == "object":
                bindings[target].add(sid)
                binding_rows[target].append({**receipt, "membership_basis": "recorded_news_promotion_decision"})
            elif receipt["candidate_type"] == "relation":
                promoted_relations[target].add(sid)
    selected = set()
    article_objects = defaultdict(list)
    for obj in con.execute("SELECT * FROM intel_world_memory_objects WHERE deleted_at IS NULL AND quarantine_status='clear' AND review_status!='rejected' AND sensitivity IN ('public','internal')"):
        obj = dict(obj)
        if not bindings[obj["id"]] or not bindings[obj["id"]].issubset(eligible):
            excluded["object_missing_or_mixed_policy_bindings"] += 1
            continue
        selected.add(obj["id"])
        meta = parse_json(obj["metadata_json"], {}) or {}
        if meta.get("canonicalArticleId"):
            article_objects[meta["canonicalArticleId"]].append(obj["id"])
        corpus.add("memory-object:" + obj["id"], "canonical_object", obj["display_label"], obj["description"] or "",
                   canonical_id=obj["id"], canonical_kind=obj["kind"], subtype=obj["subtype"],
                   revision_id=obj["revision"], aliases=parse_json(obj["aliases_json"], []), identifiers=parse_json(obj["identifiers_json"], {}),
                   source_ids=sorted(bindings[obj["id"]]), review_state=obj["review_status"], epistemic_class=obj["epistemic_class"],
                   source_bindings=binding_rows[obj["id"]],
                   confidence_mode=obj["confidence_mode"], confidence_calibrated=bool(obj["confidence_calibrated"]),
                   object_metadata={k: meta[k] for k in OBJECT_META if k in meta}, observed_at=obj["created_at"], modified_at=obj["updated_at"],
                   source_locator={"table": "intel_world_memory_objects", "id": obj["id"]},
                   origin_feature="unified-memory", privacy_policy={"sensitivity": obj["sensitivity"], "public_sharing": False, "basis": "owner-authorized private project export; every known binding explicitly export/model allowed; private-account/session producers excluded"})
    rel_bindings = defaultdict(set)
    for rid, sid in con.execute("SELECT relation_id,source_id FROM intel_world_memory_relation_sources"):
        rel_bindings[rid].add(sid)
    for rel in con.execute("SELECT * FROM intel_world_memory_relations WHERE deleted_at IS NULL AND quarantine_status='clear' AND status!='rejected'"):
        rel = dict(rel)
        rel_meta = parse_json(rel.get("metadata_json"), {}) or {}
        metadata_origin = rel_meta.get("originSourceId")
        # Older automatic News relations retained their origin in metadata,
        # with a NULL origin column. Preserve that explicit receipt; never infer
        # relationship provenance merely from endpoint membership.
        metadata_sources = {metadata_origin} if isinstance(metadata_origin, str) and metadata_origin else set()
        sids = rel_bindings[rel["id"]] | promoted_relations[rel["id"]] | metadata_sources | ({rel["origin_source_id"]} if rel["origin_source_id"] else set())
        if rel["source_object_id"] not in selected or rel["target_object_id"] not in selected or not sids or not sids.issubset(eligible):
            excluded["relation_endpoint_or_source_policy"] += 1
            continue
        corpus.add("memory-relation:" + rel["id"], "canonical_relation", rel["label"] or rel["relation_type"], rel["description"] or "",
                   canonical_id=rel["id"], revision_id=rel["revision"], source_ids=sorted(sids),
                   metadata_origin_source_id=metadata_origin, origin_binding_basis="recorded origin column, direct receipt, promotion or retained originSourceId metadata; no endpoint inference",
                   from_canonical_id=rel["source_object_id"], to_canonical_id=rel["target_object_id"], relation_type=rel["relation_type"], direction=rel["direction"],
                   review_state=rel["status"], epistemic_status=rel["epistemic_status"], validation_status=rel["validation_status"],
                   evidence=parse_json(rel["evidence_json"], []), confidence_mode=rel["confidence_mode"], confidence_calibrated=bool(rel["confidence_calibrated"]),
                   source_locator={"table": "intel_world_memory_relations", "id": rel["id"]}, origin_feature="unified-memory",
                   privacy_policy={"sensitivity": "private-project", "public_sharing": False, "basis": "every known relation/endpoint binding explicitly permitted; account/session producers excluded"})
    articles = 0
    sql = """SELECT r.*,a.normalized_url,p.world_memory_source_id,p.review_status
      FROM intel_news_memory_projections p JOIN intel_news_article_revisions r ON r.id=p.revision_id
      JOIN intel_news_articles a ON a.id=r.article_id AND a.current_revision_id=r.id
      WHERE p.status='projected' AND p.review_status!='rejected'"""
    seen_articles = set()
    for row in con.execute(sql):
        row = dict(row)
        if row["world_memory_source_id"] not in eligible or row["id"] in seen_articles:
            continue
        seen_articles.add(row["id"])
        corpus.add("article-revision:" + row["id"], "article_revision", row["title"], "\n\n".join(filter(None, [row["summary"], row["content"]])),
                   canonical_id=row["article_id"], revision_id=row["id"], revision_number=row["revision_number"], source_ids=[row["world_memory_source_id"]],
                   canonical_object_ids=sorted(article_objects[row["article_id"]]),
                   publisher=row["publisher"], observed_at=row["published_at"], image_url=row["image_url"], language=row["language"],
                   original_source_fields={"title": row["title"], "summary": row["summary"], "content": row["content"]},
                   source_locator=row["normalized_url"], origin_feature="global-feed", review_state="admitted-" + row["review_status"],
                   privacy_policy={"sensitivity": "public", "export": "allowed", "model_processing": "allowed", "rights": "source rights retained; private retrieval only"})
        articles += 1
    # Unreviewed admissions/aliases are NOT merge labels. Export only explicit
    # operator corrections in a later qualified contract; this version emits none.
    con.close()
    return {"source": "closed operator backup; not live/current runtime state", "database_name": database.name,
            "eligible_sources": len(eligible), "eligible_objects": len(selected), "current_article_revisions": articles,
            "excluded": dict(excluded), "reviewed_identity_training_pairs": 0,
            "limitations": ["policy-filtered retrieval export, not full backup", "no embedding vectors or model training", "no identity merges", "raw private account data and encrypted payloads excluded", "current admitted article revisions only; historical analysis payload export deferred"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--drive-inventory", type=Path)
    parser.add_argument("--legacy-manifest", type=Path)
    parser.add_argument("--cloud-operations", type=Path)
    parser.add_argument("--email-dir", type=Path)
    parser.add_argument("--direct-files-manifest", type=Path)
    parser.add_argument("--repository", type=Path)
    parser.add_argument("--legacy-docs", type=Path)
    parser.add_argument("--ocr-directory", type=Path)
    parser.add_argument("--database", type=Path)
    args = parser.parse_args()
    if args.drive_inventory and not args.legacy_manifest:
        parser.error("--drive-inventory requires --legacy-manifest")
    corpus = Corpus(args.output_dir)
    coverage = {}
    if args.drive_inventory:
        coverage["drive_inventory_items"] = export_drive(corpus, args.drive_inventory, args.legacy_manifest, args.cloud_operations, args.ocr_directory)
        coverage["ocr_images"] = len(list(args.ocr_directory.glob("*.json"))) if args.ocr_directory else 0
    if args.email_dir:
        coverage["correspondence"] = export_emails(corpus, args.email_dir, args.direct_files_manifest)
    if args.repository:
        coverage["documentation"] = export_docs(corpus, args.repository)
        coverage["prompt_source_files"] = export_prompts(corpus, args.repository)
    if args.legacy_docs:
        coverage["legacy_project_documents"] = export_legacy_docs(corpus, args.legacy_docs)
    if args.database:
        coverage["memory"] = export_memory(corpus, args.database)
    manifest = corpus.finish(coverage)
    print(json.dumps({"counts": manifest["counts"], "coverage": coverage}, indent=2))


if __name__ == "__main__":
    main()
