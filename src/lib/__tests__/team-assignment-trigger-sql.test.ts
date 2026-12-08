/**
 * The e2e database gets the TeamAssignment triggers from
 * prisma/sql/team-assignment-touch-match.sql (db push never creates
 * triggers); production gets them from the migration. The two must be the
 * same DDL, or the e2e spec proves a trigger production does not have.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

describe("teamsChangedAt triggers: e2e SQL = production migration", () => {
  it("the migration carries the e2e file's DDL verbatim", () => {
    const sql = read("prisma/sql/team-assignment-touch-match.sql");
    const ddl = sql.slice(sql.indexOf("-- Statement-level"));
    expect(ddl.length).toBeGreaterThan(200);
    expect(read("prisma/migrations/20261208200000_match_teams_changed_at/migration.sql")).toContain(ddl);
  });

  it("is statement-level, on insert, update and delete", () => {
    const sql = read("prisma/sql/team-assignment-touch-match.sql");
    for (const ev of ["AFTER INSERT", "AFTER UPDATE", "AFTER DELETE"]) expect(sql).toContain(ev);
    expect(sql.match(/FOR EACH STATEMENT/g)?.length).toBe(3);
  });
});
