import { describe, it, expect } from "vitest";
import {
  UTF8_BOM,
  mapHeaders,
  parse,
  parseCsvDateOnly,
  parseCsvDateOrTimestamp,
  stringify,
} from "@/lib/csv";

describe("src/lib/csv — RFC 4180 parse & stringify", () => {
  it("round-trips quotes, commas, newlines, BOM, accents, and Arabic text", () => {
    const rows: string[][] = [
      ["id", "title", "company", "notes"],
      [
        "1",
        'Senior "Staff" Engineer, Platform',
        "München Straße Café GmbH",
        'Line 1 with é, ü, ß\nLine 2 with "quotes" and, commas\r\nالسطر الثالث: مهندس برمجيات',
      ],
      ["2", "Développeur Backend", "شركة النور للتقنية", ""],
    ];

    const encoded = stringify(rows);
    expect(encoded.startsWith(UTF8_BOM)).toBe(true);
    expect(encoded).toContain("\r\n");

    const decoded = parse(encoded);
    expect(decoded).toEqual(rows);
  });

  it("handles both CRLF and LF line endings and optional trailing newline", () => {
    const lf = "a,b,c\n1,2,3\n4,5,6\n";
    const crlf = "a,b,c\r\n1,2,3\r\n4,5,6\r\n";
    const expected = [
      ["a", "b", "c"],
      ["1", "2", "3"],
      ["4", "5", "6"],
    ];

    expect(parse(lf)).toEqual(expected);
    expect(parse(crlf)).toEqual(expected);
  });

  it("strips UTF-8 BOM on import and preserves empty cells", () => {
    const raw = `${UTF8_BOM}name,email,notes\nAlice,,\n,bob@example.com,""\n`;
    expect(parse(raw)).toEqual([
      ["name", "email", "notes"],
      ["Alice", "", ""],
      ["", "bob@example.com", ""],
    ]);
  });

  it("handles empty input and single empty cell round-trip", () => {
    expect(parse("")).toEqual([]);
    expect(parse(UTF8_BOM)).toEqual([]);
    expect(parse(stringify([]))).toEqual([]);
    expect(parse(stringify([[""]]))).toEqual([[""]]);
  });

  it("throws a readable error on unclosed quoted fields", () => {
    expect(() => parse('title,company\n"Senior Engineer,Acme')).toThrow(/unclosed quoted field/i);
  });
});

describe("src/lib/csv — header mapping & date helpers", () => {
  it("maps Notion/LinkedIn aliases case-insensitively and reports unknown columns", () => {
    const jobsMap = mapHeaders(
      ["Company Name", "POSITION", "Date Applied", "Link", "Status", "Custom Tag"],
      "jobs"
    );
    expect(jobsMap.columnIndex.company).toBe(0);
    expect(jobsMap.columnIndex.title).toBe(1);
    expect(jobsMap.columnIndex.appliedDate).toBe(2);
    expect(jobsMap.columnIndex.url).toBe(3);
    expect(jobsMap.columnIndex.status).toBe(4);
    expect(jobsMap.ignoredColumns).toEqual(["Custom Tag"]);

    const contactsMap = mapHeaders(
      ["First Name", "Last Name", "Email Address", "Position", "URL", "Random Col"],
      "contacts"
    );
    expect(contactsMap.columnIndex.firstName).toBe(0);
    expect(contactsMap.columnIndex.lastName).toBe(1);
    expect(contactsMap.presentFields.has("name")).toBe(true);
    expect(contactsMap.columnIndex.email).toBe(2);
    expect(contactsMap.columnIndex.role).toBe(3);
    expect(contactsMap.columnIndex.linkedin).toBe(4);
    expect(contactsMap.ignoredColumns).toEqual(["Random Col"]);
  });

  it("validates calendar dates strictly without JS rollover", () => {
    expect(parseCsvDateOnly("2026-08-15")).toBe("2026-08-15");
    expect(parseCsvDateOnly("2026-08-15T09:30:00Z")).toBe("2026-08-15");
    expect(parseCsvDateOnly("2026-02-30")).toBeNull();
    expect(parseCsvDateOnly("2026-13-01")).toBeNull();
    expect(parseCsvDateOnly("08/15/2026")).toBeNull();
    expect(parseCsvDateOnly("not-a-date")).toBeNull();

    expect(parseCsvDateOrTimestamp("2026-08-15")).toBe("2026-08-15");
    expect(parseCsvDateOrTimestamp("2026-08-15T14:22:10.000Z")).toBe("2026-08-15T14:22:10.000Z");
    expect(parseCsvDateOrTimestamp("2026-02-30T14:22:10.000Z")).toBeNull();
    expect(parseCsvDateOrTimestamp("yesterday")).toBeNull();
  });
});

describe("CSV formula injection guard", () => {
  it("prefixes formula-like cells on export and restores them on import", async () => {
    const { stringify, parse, unguardFormula } = await import("@/lib/csv");
    const values = ["=HYPERLINK(\"http://x\")", "+1", "-5", "@cmd", "plain", "it's fine"];
    const text = stringify([values], { bom: false });
    expect(text).toContain("'=HYPERLINK");
    expect(parse(text)[0].slice(0, 4).every((c) => c.startsWith("'"))).toBe(true);
    expect(parse(text)[0].map(unguardFormula)).toEqual(values);
  });
});
