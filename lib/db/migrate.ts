import fs from "fs";
import path from "path";
import { DOCTORS } from "../clinic/catalog";
import type { Db } from "./client";

let migrated = false;
let migrationChain: Promise<void> = Promise.resolve();

export async function migrate(db: Db): Promise<void> {
  const run = migrationChain.then(() => applyMigrations(db));
  migrationChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function applyMigrations(db: Db): Promise<void> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (id text PRIMARY KEY)`);
  const dir = path.join(process.cwd(), "db", "migrations");
  const files = fs.readdirSync(dir).filter((file) => file.endsWith(".sql")).sort();
  for (const file of files) {
    const done = await db.query<{ id: string }>(`SELECT id FROM schema_migrations WHERE id = $1`, [file]);
    if (done.length > 0) continue;
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    await db.exec(sql);
    await db.query(`INSERT INTO schema_migrations (id) VALUES ($1)`, [file]);
  }
  await seed(db);
  migrated = true;
}

export function migrationWasRun(): boolean {
  return migrated;
}

export async function seed(db: Db): Promise<void> {
  for (const doctor of DOCTORS) {
    await db.query(
      `INSERT INTO doctors (id, name, specialty) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING`,
      [doctor.id, doctor.name, doctor.specialty]
    );
    await db.query(`INSERT INTO doctor_locks (doctor_id) VALUES ($1) ON CONFLICT (doctor_id) DO NOTHING`, [
      doctor.id,
    ]);
    for (const hours of doctor.hours) {
      await db.query(
        `INSERT INTO doctor_hours (doctor_id, weekday, open_time, close_time)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (doctor_id, weekday, open_time) DO NOTHING`,
        [doctor.id, hours.weekday, hours.open, hours.close]
      );
    }
  }
}

export async function prepareDatabase(db: Db): Promise<Db> {
  await migrate(db);
  return db;
}
