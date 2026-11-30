/**
 * The embedded test cluster stores UTF-8 on every OS.
 *
 * initdb takes its encoding from the OS locale. On a Windows machine set to
 * English that is WIN1252, and the first message with an emoji in it (the
 * cancel notice's "❌") failed the insert with
 * `character with byte sequence 0xe2 0x9d 0x8c ... has no equivalent in
 * encoding "WIN1252"` and a 500 from the route under test.
 */
import { describe, expect, it } from "vitest";
import { clusterEncodingProblem, initdbFlagsFor } from "./pg-cluster";

describe("initdbFlagsFor", () => {
  it("asks for UTF-8 on Windows, whose locale would give WIN1252", () => {
    expect(initdbFlagsFor("win32")).toEqual(["--encoding=UTF8"]);
  });

  it("changes nothing on macOS and Linux", () => {
    expect(initdbFlagsFor("darwin")).toEqual([]);
    expect(initdbFlagsFor("linux")).toEqual([]);
  });
});

describe("clusterEncodingProblem", () => {
  it("accepts a UTF-8 database", () => {
    expect(clusterEncodingProblem("UTF8", "/x/.e2e/pgdata")).toBeNull();
  });

  it("accepts SQL_ASCII, which a C-locale cluster on macOS or Linux gets and which stores emoji bytes as they are", () => {
    expect(clusterEncodingProblem("SQL_ASCII", "/x/.e2e/pgdata")).toBeNull();
  });

  it("refuses any other encoding, naming the data dir to delete", () => {
    const msg = clusterEncodingProblem("WIN1252", "/x/.e2e/pgdata");
    expect(msg).toContain("WIN1252");
    expect(msg).toContain("/x/.e2e/pgdata");
  });
});
