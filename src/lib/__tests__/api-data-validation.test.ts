import { describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST as POST_COLLECTION } from "@/app/api/data/[collection]/route";
import { PUT as PUT_ENTITY, PATCH as PATCH_ENTITY } from "@/app/api/data/[collection]/[id]/route";
import { POST as MERGE_COMPANIES } from "@/app/api/data/companies/merge/route";
import { companiesRepo, resetDatabase } from "@/lib/db";
import type { EntityCollection } from "@/lib/validation/entities";

interface ErrorPayload {
  error: string;
  issues?: Array<{ path: string; message: string }>;
}

function jsonReq(url: string, method: string, body: unknown) {
  return new NextRequest(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function rawReq(url: string, method: string, rawBody: string) {
  return new NextRequest(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: rawBody,
  });
}

interface CollectionCase {
  collection: EntityCollection;
  valid: Record<string, unknown>;
  missingField: string;
  invalidField: string;
  invalidValue: unknown;
  invalidDescription: string;
  validPatch: Record<string, unknown>;
}

const COLLECTION_CASES: CollectionCase[] = [
  {
    collection: "jobs",
    valid: {
      id: "val-job-1",
      title: "Staff Engineer",
      company: "Acme Corp",
      location: "Remote",
      status: "wishlist",
      jobDescription: "Build reliable systems.",
      autoApplyStatus: "idle",
      autoApplyLogs: [],
      createdDate: "2026-08-01",
    },
    missingField: "createdDate",
    invalidField: "status",
    invalidValue: "dreaming",
    invalidDescription: "bad status enum",
    validPatch: { status: "applied", priority: "high" },
  },
  {
    collection: "contacts",
    valid: {
      id: "val-contact-1",
      name: "Maya Lin",
      role: "Engineering Manager",
      company: "Acme Corp",
      email: "maya@acme.test",
      phone: "",
      linkedin: "",
      source: "linkedin",
      relationship: "hiring_manager",
      notes: "",
      priority: "high",
      companyIds: [],
      createdAt: "2026-08-01T10:00:00Z",
      updatedAt: "2026-08-01T10:00:00Z",
    },
    missingField: "createdAt",
    invalidField: "relationship",
    invalidValue: "best_friend",
    invalidDescription: "bad relationship enum",
    validPatch: { priority: "low" },
  },
  {
    collection: "emails",
    valid: {
      id: "val-email-1",
      jobId: "val-job-1",
      direction: "sent",
      subject: "Follow up",
      body: "Checking in on my application.",
      sentAt: "2026-08-02T09:00:00Z",
      threadId: "thread-1",
      status: "sent",
      read: true,
    },
    missingField: "sentAt",
    invalidField: "direction",
    invalidValue: "bounced",
    invalidDescription: "bad direction enum",
    validPatch: { status: "replied", read: false },
  },
  {
    collection: "interviews",
    valid: {
      id: "val-interview-1",
      jobId: "val-job-1",
      title: "Architecture Loop",
      type: "system_design",
      scheduledAt: "2026-08-10T15:00:00Z",
      durationMin: 60,
      location: "https://meet.example/arch",
      notes: "Bring diagrams",
      status: "scheduled",
      prep: ["Review distributed systems"],
      createdAt: "2026-08-01T10:00:00Z",
    },
    missingField: "scheduledAt",
    invalidField: "type",
    invalidValue: "telepathy",
    invalidDescription: "bad interview type enum",
    validPatch: { status: "done", rating: 5 },
  },
  {
    collection: "reminders",
    valid: {
      id: "val-reminder-1",
      kind: "follow_up",
      refId: "val-job-1",
      dueAt: "2026-08-15",
      done: false,
      note: "Ping recruiter",
      createdAt: "2026-08-01T10:00:00Z",
    },
    missingField: "dueAt",
    invalidField: "kind",
    invalidValue: "someday",
    invalidDescription: "bad reminder kind enum",
    validPatch: { done: true },
  },
  {
    collection: "companies",
    valid: {
      id: "val-company-1",
      name: "Linear",
      normalizedName: "linear",
      website: "https://linear.app",
      location: "Remote",
      notes: "Product-focused",
      createdAt: "2026-08-01T10:00:00Z",
    },
    missingField: "name",
    invalidField: "website",
    invalidValue: 12345,
    invalidDescription: "invalid field type (companies has no enum)",
    validPatch: { location: "San Francisco" },
  },
];

describe("API data write validation", () => {
  beforeEach(() => {
    resetDatabase();
  });

  for (const tc of COLLECTION_CASES) {
    describe(`collection: ${tc.collection}`, () => {
      it(`returns 400 with issue path when required field '${tc.missingField}' is missing`, async () => {
        const missing = { ...tc.valid };
        delete missing[tc.missingField];

        const res = await POST_COLLECTION(
          jsonReq(`http://localhost/api/data/${tc.collection}`, "POST", missing),
          { params: Promise.resolve({ collection: tc.collection }) }
        );

        expect(res.status).toBe(400);
        const body = (await res.json()) as ErrorPayload;
        expect(body.error).toBe(`Invalid ${tc.collection}`);
        expect(Array.isArray(body.issues)).toBe(true);
        expect(body.issues?.some((issue) => issue.path === tc.missingField)).toBe(true);
      });

      it(`returns 400 for ${tc.invalidDescription}`, async () => {
        const invalid = { ...tc.valid, [tc.invalidField]: tc.invalidValue };

        const res = await POST_COLLECTION(
          jsonReq(`http://localhost/api/data/${tc.collection}`, "POST", invalid),
          { params: Promise.resolve({ collection: tc.collection }) }
        );

        expect(res.status).toBe(400);
        const body = (await res.json()) as ErrorPayload;
        expect(body.error).toBe(`Invalid ${tc.collection}`);
        expect(body.issues?.some((issue) => issue.path === tc.invalidField)).toBe(true);
      });

      it("returns 400 on malformed JSON", async () => {
        const res = await POST_COLLECTION(
          rawReq(`http://localhost/api/data/${tc.collection}`, "POST", "{not-valid-json"),
          { params: Promise.resolve({ collection: tc.collection }) }
        );

        expect(res.status).toBe(400);
        const body = (await res.json()) as ErrorPayload;
        expect(body.error).toBeTruthy();
      });

      it("returns 200 for a valid payload (including unknown extra fields)", async () => {
        const res = await POST_COLLECTION(
          jsonReq(`http://localhost/api/data/${tc.collection}`, "POST", {
            ...tc.valid,
            extraClientField: "tolerated",
          }),
          { params: Promise.resolve({ collection: tc.collection }) }
        );

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.ok).toBe(true);
        expect(body.item.id).toBe(tc.valid.id);
      });

      it("validates PUT and PATCH on /[collection]/[id]", async () => {
        const id = String(tc.valid.id);

        // PUT with missing required field -> 400
        const missing = { ...tc.valid };
        delete missing[tc.missingField];
        const badPut = await PUT_ENTITY(
          jsonReq(`http://localhost/api/data/${tc.collection}/${id}`, "PUT", missing),
          { params: Promise.resolve({ collection: tc.collection, id }) }
        );
        expect(badPut.status).toBe(400);
        const badPutBody = (await badPut.json()) as ErrorPayload;
        expect(badPutBody.error).toBe(`Invalid ${tc.collection}`);
        expect(badPutBody.issues?.some((issue) => issue.path === tc.missingField)).toBe(true);

        // PUT with malformed JSON -> 400
        const malformedPut = await PUT_ENTITY(
          rawReq(`http://localhost/api/data/${tc.collection}/${id}`, "PUT", "{"),
          { params: Promise.resolve({ collection: tc.collection, id }) }
        );
        expect(malformedPut.status).toBe(400);

        // PUT with valid body (id inferred from route param) -> 200
        const withoutId = { ...tc.valid };
        delete withoutId.id;
        const okPut = await PUT_ENTITY(
          jsonReq(`http://localhost/api/data/${tc.collection}/${id}`, "PUT", withoutId),
          { params: Promise.resolve({ collection: tc.collection, id }) }
        );
        expect(okPut.status).toBe(200);

        // PATCH with invalid field -> 400
        const badPatch = await PATCH_ENTITY(
          jsonReq(`http://localhost/api/data/${tc.collection}/${id}`, "PATCH", {
            [tc.invalidField]: tc.invalidValue,
          }),
          { params: Promise.resolve({ collection: tc.collection, id }) }
        );
        expect(badPatch.status).toBe(400);
        const badPatchBody = (await badPatch.json()) as ErrorPayload;
        expect(badPatchBody.error).toBe(`Invalid ${tc.collection}`);
        expect(badPatchBody.issues?.some((issue) => issue.path === tc.invalidField)).toBe(true);

        // PATCH with malformed JSON -> 400
        const malformedPatch = await PATCH_ENTITY(
          rawReq(`http://localhost/api/data/${tc.collection}/${id}`, "PATCH", "not-json"),
          { params: Promise.resolve({ collection: tc.collection, id }) }
        );
        expect(malformedPatch.status).toBe(400);

        // PATCH with valid partial update -> 200
        const okPatch = await PATCH_ENTITY(
          jsonReq(`http://localhost/api/data/${tc.collection}/${id}`, "PATCH", tc.validPatch),
          { params: Promise.resolve({ collection: tc.collection, id }) }
        );
        expect(okPatch.status).toBe(200);
      });
    });
  }

  describe("POST /api/data/companies/merge", () => {
    it("returns 400 with issue path when targetId is missing", async () => {
      const res = await MERGE_COMPANIES(
        jsonReq("http://localhost/api/data/companies/merge", "POST", { sourceId: "co-a" })
      );
      expect(res.status).toBe(400);
      const body = (await res.json()) as ErrorPayload;
      expect(body.error).toBe("Invalid companies");
      expect(body.issues?.some((issue) => issue.path === "targetId")).toBe(true);
    });

    it("returns 400 on malformed JSON", async () => {
      const res = await MERGE_COMPANIES(
        rawReq("http://localhost/api/data/companies/merge", "POST", "{bad-json")
      );
      expect(res.status).toBe(400);
    });

    it("returns 200 for a valid merge", async () => {
      const src = companiesRepo.findOrCreateByName("Merge Source Co")!;
      const tgt = companiesRepo.findOrCreateByName("Merge Target Co")!;
      const res = await MERGE_COMPANIES(
        jsonReq("http://localhost/api/data/companies/merge", "POST", {
          sourceId: src.id,
          targetId: tgt.id,
        })
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);
      expect(body.company.id).toBe(tgt.id);
    });
  });

  describe("edge cases: settings malformed JSON & unknown collections", () => {
    it("returns 400 on malformed JSON or non-object body for settings", async () => {
      const badJson = await POST_COLLECTION(
        rawReq("http://localhost/api/data/settings", "POST", "{broken"),
        { params: Promise.resolve({ collection: "settings" }) }
      );
      expect(badJson.status).toBe(400);

      const nonObj = await POST_COLLECTION(
        jsonReq("http://localhost/api/data/settings", "POST", ["not", "an", "object"]),
        { params: Promise.resolve({ collection: "settings" }) }
      );
      expect(nonObj.status).toBe(400);
    });

    it("preserves 404 for unknown collections", async () => {
      const postRes = await POST_COLLECTION(
        jsonReq("http://localhost/api/data/unknown_col", "POST", { id: "1" }),
        { params: Promise.resolve({ collection: "unknown_col" }) }
      );
      expect(postRes.status).toBe(404);

      const putRes = await PUT_ENTITY(
        jsonReq("http://localhost/api/data/unknown_col/1", "PUT", { id: "1" }),
        { params: Promise.resolve({ collection: "unknown_col", id: "1" }) }
      );
      expect(putRes.status).toBe(404);

      const patchRes = await PATCH_ENTITY(
        jsonReq("http://localhost/api/data/unknown_col/1", "PATCH", { id: "1" }),
        { params: Promise.resolve({ collection: "unknown_col", id: "1" }) }
      );
      expect(patchRes.status).toBe(404);
    });
  });
});
