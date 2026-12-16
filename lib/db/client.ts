import fs from "fs";
import path from "path";
import { splitSql } from "./sql";
import { logError } from "../security/redact";

export type SqlValue = string | number | boolean | null;

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

type Queryable = {
  query: (sql: string, params?: SqlValue[]) => Promise<{ rows: Record<string, unknown>[] }>;
  exec?: (sql: string) => Promise<unknown>;
  connect?: () => Promise<{
    query: (sql: string, params?: SqlValue[]) => Promise<{ rows: Record<string, unknown>[] }>;
    release: () => void;
  }>;
};

function wrap(queryable: Queryable, transactional: boolean, close: () => Promise<void>): Db {
  let transactionChain = Promise.resolve();
  const db: Db = {
    async query<T>(sql: string, params: SqlValue[] = []) {
      const result = await queryable.query(sql, params);
      return result.rows as T[];
    },
    async exec(sql: string) {
      for (const statement of splitSql(sql)) {
        await queryable.query(statement);
      }
    },
    async tx(fn) {
      if (transactional) return fn(db);
      if (queryable.connect) {
        const client = await queryable.connect();
        const bound = wrap(
          { query: (sql, params) => client.query(sql, params) },
          true,
          close
        );
        try {
          await client.query("BEGIN");
          const result = await fn(bound);
          await client.query("COMMIT");
          return result;
        } catch (error) {
          try {
            await client.query("ROLLBACK");
          } catch {
            // The connection is already unusable.
          }
          throw error;
        } finally {
          client.release();
        }
      }
      const run = transactionChain.then(async () => {
        await queryable.query("BEGIN");
        try {
          const result = await fn(wrap(queryable, true, close));
          await queryable.query("COMMIT");
          return result;
        } catch (error) {
          await queryable.query("ROLLBACK");
          throw error;
        }
      });
      transactionChain = run.then(
        () => undefined,
        () => undefined
      );
      return run;
    },
    close,
  };
  return db;
}

let singleton: Promise<Db | null> | null = null;
let testOverride: Db | null | undefined;

export function setDatabaseForTests(db: Db | null): void {
  testOverride = db;
  singleton = null;
}

export function clearDatabaseForTests(): void {
  testOverride = undefined;
  singleton = null;
}

export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const url = env.DATABASE_URL?.trim();
  return url ? url : null;
}

export async function openDatabase(url = databaseUrl()): Promise<Db | null> {
  if (!url) return null;
  if (url.startsWith("postgres://") || url.startsWith("postgresql://")) {
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: url, max: 3, connectionTimeoutMillis: 10_000 });
    return wrap(
      {
        query: (sql, params) => pool.query(sql, params),
        connect: () => pool.connect(),
        exec: (sql) => pool.query(sql),
      },
      false,
      async () => {
        await pool.end();
      }
    );
  }
  if (url.startsWith("pglite:")) {
    const dataDir = url.slice("pglite:".length) || undefined;
    if (dataDir) fs.mkdirSync(path.dirname(path.resolve(/*turbopackIgnore: true*/ dataDir)), { recursive: true });
    const { PGlite } = await import("@electric-sql/pglite");
    const pg = new PGlite(dataDir);
    await pg.waitReady;
    return wrap(
      {
        query: async (sql, params) => {
          const result = await pg.query(sql, params);
          return { rows: result.rows as Record<string, unknown>[] };
        },
        exec: (sql) => pg.exec(sql),
      },
      false,
      () => pg.close()
    );
  }
  throw new Error("DATABASE_URL must start with postgres://, postgresql://, or pglite:");
}

export async function getDatabase(): Promise<Db | null> {
  if (testOverride !== undefined) return testOverride;
  if (!singleton) {
    singleton = openDatabase().catch((error) => {
      logError("database", error);
      singleton = null;
      return null;
    });
  }
  return singleton;
}

export async function createMemoryDatabase(): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const pg = new PGlite();
  await pg.waitReady;
  return wrap(
    {
      query: async (sql, params) => {
        const result = await pg.query(sql, params);
        return { rows: result.rows as Record<string, unknown>[] };
      },
      exec: (sql) => pg.exec(sql),
    },
    false,
    () => pg.close()
  );
}
