/**
 * Persistence layer for the copilot desktop app (M4+).
 *
 * SQLite audit log + settings, stored in the Electron userData directory.
 * The audit table is append-only; every agent action is recorded with
 * before/after screenshot refs, result, and approval status.
 */

import Database from 'better-sqlite3';
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';

const DB_NAME = 'copilot.db';

function dbPath(): string {
  return path.join(app.getPath('userData'), DB_NAME);
}

export interface AuditEntry {
  id: string;
  ts: number;
  agent: string;
  tool: string;
  args: string;
  before_png?: string;
  after_png?: string;
  result: string;
  approved: number;
}

export interface ApprovalRecord {
  id: string;
  ts: number;
  tool: string;
  args: string;
  reason: string;
  screenshot?: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  resolved_at?: number;
}

export class CopilotDB {
  private db: Database.Database;

  constructor() {
    const p = dbPath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    this.db = new Database(p);
    this.db.pragma('journal_mode = WAL');
    this.initSchema();
  }

  private initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        title TEXT
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        ts INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit (
        id TEXT PRIMARY KEY,
        ts INTEGER NOT NULL,
        agent TEXT NOT NULL,
        tool TEXT NOT NULL,
        args TEXT NOT NULL,
        before_png BLOB,
        after_png BLOB,
        result TEXT NOT NULL,
        approved INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        ts INTEGER NOT NULL,
        tool TEXT NOT NULL,
        args TEXT NOT NULL,
        reason TEXT NOT NULL,
        screenshot TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        resolved_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_audit_tool ON audit(tool);
      CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit(ts);
      CREATE INDEX IF NOT EXISTS idx_approvals_status ON approvals(status);
    `);
  }

  /** Append an audit entry (before action executes). Returns the entry id. */
  auditStart(entry: Omit<AuditEntry, 'id' | 'ts'>): string {
    const id = `audit_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    this.db
      .prepare(
        'INSERT INTO audit (id, ts, agent, tool, args, before_png, after_png, result, approved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        id,
        Date.now(),
        entry.agent,
        entry.tool,
        entry.args,
        entry.before_png ?? null,
        null,
        '',
        0,
      );
    return id;
  }

  /** Complete an audit entry with result and approval status. */
  auditEnd(id: string, result: string, approved: number, after_png?: string) {
    this.db
      .prepare(
        'UPDATE audit SET result = ?, approved = ?, after_png = ? WHERE id = ?',
      )
      .run(result, approved, after_png ?? null, id);
  }

  /** Get recent audit entries. */
  getAudit(limit = 50): AuditEntry[] {
    return this.db
      .prepare('SELECT * FROM audit ORDER BY ts DESC LIMIT ?')
      .all(limit) as AuditEntry[];
  }

  /** Record a pending approval request. */
  recordApproval(rec: Omit<ApprovalRecord, 'id' | 'ts' | 'status'>): string {
    const id = `approval_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    this.db
      .prepare(
        'INSERT INTO approvals (id, ts, tool, args, reason, screenshot, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        id,
        Date.now(),
        rec.tool,
        rec.args,
        rec.reason,
        rec.screenshot ?? null,
        'pending',
      );
    return id;
  }

  /** Resolve an approval (approve/reject/expire). */
  resolveApproval(id: string, status: 'approved' | 'rejected' | 'expired') {
    this.db
      .prepare('UPDATE approvals SET status = ?, resolved_at = ? WHERE id = ?')
      .run(status, Date.now(), id);
  }

  /** Get a pending approval by id. */
  getApproval(id: string): ApprovalRecord | null {
    const row = this.db
      .prepare('SELECT * FROM approvals WHERE id = ?')
      .get(id) as ApprovalRecord | undefined;
    return row ?? null;
  }

  /** Settings persistence helpers. */
  getSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  }

  setSetting(key: string, value: string) {
    this.db
      .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      .run(key, value);
  }

  close() {
    this.db.close();
  }
}

let dbInstance: CopilotDB | null = null;

export function getDB(): CopilotDB {
  if (!dbInstance) {
    dbInstance = new CopilotDB();
  }
  return dbInstance;
}
