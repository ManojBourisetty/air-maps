import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Durable storage (SQLite, built into Node ≥ 22.13). One file, zero ops — swap for Postgres/PostGIS
 * when running several server replicas. DATABASE_PATH=":memory:" for tests.
 */
export class Store {
  private db: DatabaseSync;
  constructor(path = process.env.DATABASE_PATH ?? '.data/airmaps.db') {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS docs (
        kind TEXT NOT NULL, id TEXT NOT NULL, owner TEXT NOT NULL,
        created INTEGER NOT NULL, updated INTEGER NOT NULL, json TEXT NOT NULL,
        PRIMARY KEY (kind, id)
      );
      CREATE INDEX IF NOT EXISTS docs_owner ON docs (kind, owner, created);
    `);
  }

  put<T extends { id: string; createdAt: number; updatedAt: number }>(kind: string, owner: string, doc: T): T {
    this.db
      .prepare('INSERT INTO docs (kind, id, owner, created, updated, json) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(kind, id) DO UPDATE SET updated = excluded.updated, json = excluded.json')
      .run(kind, doc.id, owner, doc.createdAt, doc.updatedAt, JSON.stringify(doc));
    return doc;
  }

  get<T>(kind: string, id: string): { owner: string; doc: T } | undefined {
    const row = this.db.prepare('SELECT owner, json FROM docs WHERE kind = ? AND id = ?').get(kind, id) as { owner: string; json: string } | undefined;
    return row ? { owner: row.owner, doc: JSON.parse(row.json) as T } : undefined;
  }

  list<T>(kind: string, owner: string, limit = 50): T[] {
    return (this.db.prepare('SELECT json FROM docs WHERE kind = ? AND owner = ? ORDER BY created DESC LIMIT ?').all(kind, owner, limit) as { json: string }[]).map((r) => JSON.parse(r.json) as T);
  }

  close() {
    this.db.close();
  }
}
