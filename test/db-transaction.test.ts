import { expect, test } from "bun:test";
import { openDatabase, transaction } from "../src/db";

test("automatic SQLite rollback preserves the full-database error and allows the next write", () => {
  const db = openDatabase(":memory:");
  try {
    // Limit only this in-memory database. A large row triggers SQLITE_FULL.
    db.exec("PRAGMA page_size=4096; CREATE TABLE data(value BLOB); PRAGMA max_page_count=2;");
    const write = transaction(db, () => {
      db.exec("INSERT INTO data VALUES (1)");
      db.exec("INSERT INTO data VALUES (zeroblob(65536))");
    });
    expect(write).toThrow(/database or disk is full/);
    db.exec("PRAGMA max_page_count=32");
    transaction(db, () => db.exec("INSERT INTO data VALUES (2)"))();
    expect(db.prepare("SELECT value FROM data").all()).toEqual([{ value: 2 }]);
  } finally {
    db.close();
  }
});

test("an ordinary callback error still rolls back pending writes", () => {
  const db = openDatabase(":memory:");
  try {
    db.exec("CREATE TABLE data(value INTEGER)");
    const write = transaction(db, () => {
      db.exec("INSERT INTO data VALUES (1)");
      throw new Error("cancel write");
    });
    expect(write).toThrow("cancel write");
    expect(db.prepare("SELECT value FROM data").all()).toEqual([]);
  } finally {
    db.close();
  }
});

test("an independent rollback failure reports both errors", () => {
  const cause = new Error("write failed");
  const rollback = new Error("cleanup failed");
  const db = openDatabase(":memory:");
  try {
    const write = transaction({
      exec(sql) {
        if (sql === "ROLLBACK") throw rollback;
        db.exec(sql);
      },
      prepare: sql => db.prepare(sql),
      close: () => db.close(),
    }, () => { throw cause; });
    const error = (() => { try { write(); } catch (e) { return e; } })();
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).errors).toEqual([cause, rollback]);
    expect((error as AggregateError).cause).toBe(cause);
  } finally {
    db.close();
  }
});
