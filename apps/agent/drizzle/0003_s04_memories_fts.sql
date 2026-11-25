-- Full-text search over memories (PLAN §2.2: FTS5 table + three sync triggers, a custom migration).
CREATE VIRTUAL TABLE `memories_fts` USING fts5(fact, source UNINDEXED, content='memories', content_rowid='id');
--> statement-breakpoint
CREATE TRIGGER `memories_ai` AFTER INSERT ON `memories` BEGIN
  INSERT INTO memories_fts(rowid, fact, source) VALUES (new.id, new.fact, new.source);
END;
--> statement-breakpoint
CREATE TRIGGER `memories_ad` AFTER DELETE ON `memories` BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, fact, source) VALUES ('delete', old.id, old.fact, old.source);
END;
--> statement-breakpoint
CREATE TRIGGER `memories_au` AFTER UPDATE ON `memories` BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, fact, source) VALUES ('delete', old.id, old.fact, old.source);
  INSERT INTO memories_fts(rowid, fact, source) VALUES (new.id, new.fact, new.source);
END;
