import fs from "fs";
import path from "path";
import { DOCTORS } from "../clinic/catalog";
import type { Db } from "./client";

let migrated = false;
let migrationChain: Promise<void> = Promise.resolve();
const ready = new WeakSet<Db>();

function migrationFiles(): string[] {
  const dir = path.join(process.cwd(), "db", "migrations");
  return fs.readdirSync(dir).filter((file) => file.endsWith(".sql")).sort();
}

export async function migrate(db: Db): Promise<void> {
  if (ready.has(db)) return;
  const run = migrationChain.then(() => applyMigrations(db));
  migrationChain = run.then(
    () => undefined,
    () => undefined
  );
  await run;
  ready.add(db);
}

async function applyMigrations(db: Db): Promise<void> {
  const files = migrationFiles();
  let applied: { id: string }[] = [];
  try {
    applied = await db.query<{ id: string }>(`SELECT id FROM schema_migrations`);
  } catch {
    applied = [];
  }
  const have = new Set(applied.map((row) => row.id));
  const pending = files.filter((file) => !have.has(file));
  if (pending.length > 0 || applied.length === 0) {
    await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (id text PRIMARY KEY)`);
    const dir = path.join(process.cwd(), "db", "migrations");
    for (const file of pending) {
      const sql = fs.readFileSync(path.join(dir, file), "utf8");
      await db.exec(sql);
      await db.query(`INSERT INTO schema_migrations (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`, [file]);
    }
  }
  await seed(db);
  migrated = true;
}

export function migrationWasRun(): boolean {
  return migrated;
}

function insertValues(rows: (string | number)[][]): { sql: string; params: (string | number)[] } {
  const params: (string | number)[] = [];
  const sql = rows
    .map((row) => `(${row.map((value) => `$${params.push(value)}`).join(",")})`)
    .join(",");
  return { sql, params };
}

export async function seed(db: Db): Promise<void> {
  const doctors = insertValues(DOCTORS.map((doctor) => [doctor.id, doctor.name, doctor.specialty]));
  await db.query(
    `INSERT INTO doctors (id, name, specialty) VALUES ${doctors.sql} ON CONFLICT (id) DO NOTHING`,
    doctors.params
  );
  const locks = insertValues(DOCTORS.map((doctor) => [doctor.id]));
  await db.query(
    `INSERT INTO doctor_locks (doctor_id) VALUES ${locks.sql} ON CONFLICT (doctor_id) DO NOTHING`,
    locks.params
  );
  const hours = insertValues(
    DOCTORS.flatMap((doctor) => doctor.hours.map((slot) => [doctor.id, slot.weekday, slot.open, slot.close]))
  );
  await db.query(
    `INSERT INTO doctor_hours (doctor_id, weekday, open_time, close_time)
     VALUES ${hours.sql}
     ON CONFLICT (doctor_id, weekday, open_time) DO NOTHING`,
    hours.params
  );
}

export async function prepareDatabase(db: Db): Promise<Db> {
  await migrate(db);
  return db;
}
