import { describe, it, expect, beforeAll, vi } from "vitest";
import { GET } from "@/app/api/data/route";
import { GET as GET_COLLECTION, POST as POST_COLLECTION } from "@/app/api/data/[collection]/route";
import {
  GET as GET_ENTITY,
  PUT as PUT_ENTITY,
  PATCH as PATCH_ENTITY,
  DELETE as DELETE_COLLECTION,
} from "@/app/api/data/[collection]/[id]/route";
import { GET as GET_EXPORT } from "@/app/api/data/export/route";
import { POST as POST_IMPORT } from "@/app/api/data/import/route";
import { POST as POST_RESET } from "@/app/api/data/reset/route";
import { GET as GET_STATS } from "@/app/api/data/stats/route";
import { NextRequest } from "next/server";
import { jobsRepo, contactsRepo, settingsRepo, emailsRepo, resumeRepo, exportAllData } from "@/lib/db";
import { isMasked, MASK_PREFIX, PRESERVED_ON_RESET_SETTING_KEYS } from "@/lib/masking";
import { invalidateLLMRouterCache, loadAgentRoutesFromDb, loadChainFromDb } from "@/lib/llm/router";
import { initialProfile } from "@/lib/initialData";

function post(url: string, body: unknown) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function put(url: string, body: unknown) {
  return new NextRequest(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function patch(url: string, body: unknown) {
  return new NextRequest(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("GET /api/data — hydration contract", () => {
  it("returns every collection the frontend hydrates from", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const data = await res.json();
    for (const key of ["jobs", "contacts", "emails", "interviews", "reminders", "settings"]) {
      expect(data).toHaveProperty(key);
    }
    expect(Array.isArray(data.jobs)).toBe(true);
    expect(Array.isArray(data.contacts)).toBe(true);
    expect(Array.isArray(data.emails)).toBe(true);
    expect(Array.isArray(data.interviews)).toBe(true);
    expect(Array.isArray(data.reminders)).toBe(true);
  });

  it("seeds the database on first access", async () => {
    const res = await GET();
    const data = await res.json();
    expect(data.jobs.length).toBeGreaterThan(0);
  });
});

describe("GET /api/data — settings redaction", () => {
  it("masks stored API keys when returning llm_providers", async () => {
    const realKey = "sk-live-abcdefgh";
    settingsRepo.set("llm_providers", JSON.stringify([{ id: "openrouter", apiKey: realKey, enabled: true }]));
    const res = await GET();
    const { settings } = await res.json();
    const chain = JSON.parse(settings.llm_providers);
    expect(chain[0].apiKey).not.toBe(realKey);
    expect(isMasked(chain[0].apiKey)).toBe(true);
  });

  it("masks mail passwords when returning mail_settings", async () => {
    settingsRepo.set("mail_settings", JSON.stringify({ imapPass: "supersecret", smtpPass: "smtpsecret", imapUser: "u" }));
    const res = await GET();
    const { settings } = await res.json();
    const ms = JSON.parse(settings.mail_settings);
    expect(isMasked(ms.imapPass)).toBe(true);
    expect(isMasked(ms.smtpPass)).toBe(true);
    expect(ms.imapUser).toBe("u");
  });

  it("never leaks Gmail OAuth tokens when returning gmail_oauth", async () => {
    settingsRepo.set(
      "gmail_oauth",
      JSON.stringify({
        email: "you@gmail.com",
        accessToken: "ya29.ACCESS",
        refreshToken: "1//REFRESH",
        expiry: 9999999999999,
        scope: "https://mail.google.com/",
      })
    );
    const res = await GET();
    const { settings } = await res.json();
    const g = JSON.parse(settings.gmail_oauth);
    expect(g).not.toHaveProperty("accessToken");
    expect(g).not.toHaveProperty("refreshToken");
    expect(g).toHaveProperty("email", "you@gmail.com");
    expect(g).toHaveProperty("connected", true);
    expect(JSON.stringify(g)).not.toMatch(/ya29\.|1\/\/REFRESH/);
  });

  it("POSTing a masked chain back preserves the real stored key", async () => {
    const realKey = "sk-live-zyxwvu";
    settingsRepo.set("llm_providers", JSON.stringify([{ id: "gemini", apiKey: realKey, enabled: true }]));
    /* frontend round-trips the masked value */
    const res = await POST_COLLECTION(
      post("http://localhost/api/data/settings", {
        llm_providers: JSON.stringify([{ id: "gemini", apiKey: `${MASK_PREFIX}wvu`, enabled: true }]),
      }),
      { params: Promise.resolve({ collection: "settings" }) }
    );
    expect(res.status).toBe(200);
    const stored = JSON.parse(settingsRepo.get("llm_providers") as string);
    expect(stored[0].apiKey).toBe(realKey);
  });

  it("masks google_client_secret across /api/data, /api/data/settings, /api/data/settings/[id], and /api/data/export while keeping google_client_id visible", async () => {
    const clientId = "123456.apps.googleusercontent.com";
    const clientSecret = "GOCSPX-real-secret-4321";
    settingsRepo.set("google_client_id", clientId);
    settingsRepo.set("google_client_secret", clientSecret);

    const dataRes = await (await GET()).json();
    expect(dataRes.settings.google_client_id).toBe(clientId);
    expect(dataRes.settings.google_client_secret).toBe(`${MASK_PREFIX}4321`);

    const settingsRes = await (
      await GET_COLLECTION(new NextRequest("http://localhost/api/data/settings"), {
        params: Promise.resolve({ collection: "settings" }),
      })
    ).json();
    expect(settingsRes.settings.google_client_id).toBe(clientId);
    expect(settingsRes.settings.google_client_secret).toBe(`${MASK_PREFIX}4321`);

    const singleRes = await (
      await GET_ENTITY(new NextRequest("http://localhost/api/data/settings/google_client_secret"), {
        params: Promise.resolve({ collection: "settings", id: "google_client_secret" }),
      })
    ).json();
    expect(singleRes.value).toBe(`${MASK_PREFIX}4321`);

    const exportRes = await (await GET_EXPORT(new NextRequest("http://localhost/api/data/export"))).json();
    expect(exportRes.data.settings.google_client_id).toBe(clientId);
    expect(exportRes.data.settings.google_client_secret).toBe(`${MASK_PREFIX}4321`);
  });

  it("POST, PUT, and PATCH share redaction restoration, router cache invalidation, and sidecar sync", async () => {
    settingsRepo.wipe();
    invalidateLLMRouterCache();

    const realTokens = JSON.stringify({
      email: "user@gmail.com",
      accessToken: "ya29.REAL_ACCESS",
      refreshToken: "1//REAL_REFRESH",
      expiry: 9999999999999,
      scope: "https://mail.google.com/",
    });
    const stubTokens = JSON.stringify({ connected: true, email: "user@gmail.com", expiry: 9999999999999 });
    settingsRepo.set("google_client_secret", "GOCSPX-keep-me-5678");
    settingsRepo.set("gmail_oauth", realTokens);
    settingsRepo.set("connector_key:adzuna", JSON.stringify({ appKey: "adzuna-secret-9999" }));
    settingsRepo.set(
      "llm_providers",
      JSON.stringify([{ id: "openai", providerId: "openai", label: "OpenAI", model: "gpt-4o", apiKey: "sk-orig-1111", enabled: true }])
    );
    settingsRepo.set("llm_agent_routes", JSON.stringify([{ agent: "pitch", providerSlotId: "openai", model: "gpt-4o" }]));
    settingsRepo.set(
      "cloudinary_settings",
      JSON.stringify({ cloudName: "demo", apiKey: "ck-real-2222", apiSecret: "cs-real-3333", concurrency: 2 })
    );

    // Warm router caches before mutating through PUT/PATCH.
    expect(loadChainFromDb()?.[0].apiKey).toBe("sk-orig-1111");
    expect(loadAgentRoutesFromDb()[0].model).toBe("gpt-4o");

    // POST preserves google_client_secret, gmail_oauth, and connector_key:*.
    const postRes = await POST_COLLECTION(
      post("http://localhost/api/data/settings", {
        google_client_secret: `${MASK_PREFIX}5678`,
        gmail_oauth: stubTokens,
        "connector_key:adzuna": JSON.stringify({ appKey: `${MASK_PREFIX}9999` }),
      }),
      { params: Promise.resolve({ collection: "settings" }) }
    );
    expect(postRes.status).toBe(200);
    expect(settingsRepo.get("google_client_secret")).toBe("GOCSPX-keep-me-5678");
    expect(settingsRepo.get("gmail_oauth")).toBe(realTokens);
    expect(settingsRepo.get("connector_key:adzuna")).toBe(JSON.stringify({ appKey: "adzuna-secret-9999" }));

    // PUT preserves masked llm_providers key and invalidates cached chain.
    const putLlmRes = await PUT_ENTITY(
      put("http://localhost/api/data/settings/llm_providers", {
        value: JSON.stringify([
          { id: "openai", providerId: "openai", label: "OpenAI", model: "gpt-4.1", apiKey: `${MASK_PREFIX}1111`, enabled: true },
        ]),
      }),
      { params: Promise.resolve({ collection: "settings", id: "llm_providers" }) }
    );
    expect(putLlmRes.status).toBe(200);
    const updatedChain = loadChainFromDb();
    expect(updatedChain?.[0].apiKey).toBe("sk-orig-1111");
    expect(updatedChain?.[0].model).toBe("gpt-4.1");

    // PATCH invalidates cached agent routes.
    const patchRoutesRes = await PATCH_ENTITY(
      patch("http://localhost/api/data/settings/llm_agent_routes", {
        value: JSON.stringify([{ agent: "pitch", providerSlotId: "openai", model: "gpt-4.1" }]),
      }),
      { params: Promise.resolve({ collection: "settings", id: "llm_agent_routes" }) }
    );
    expect(patchRoutesRes.status).toBe(200);
    expect(loadAgentRoutesFromDb()[0].model).toBe("gpt-4.1");

    // PUT preserves masked google_client_secret, gmail_oauth, and connector_key:*.
    await PUT_ENTITY(
      put("http://localhost/api/data/settings/google_client_secret", { value: `${MASK_PREFIX}5678` }),
      { params: Promise.resolve({ collection: "settings", id: "google_client_secret" }) }
    );
    await PATCH_ENTITY(
      patch("http://localhost/api/data/settings/gmail_oauth", { value: stubTokens }),
      { params: Promise.resolve({ collection: "settings", id: "gmail_oauth" }) }
    );
    await PUT_ENTITY(
      put("http://localhost/api/data/settings/connector_key:adzuna", {
        value: JSON.stringify({ appKey: `${MASK_PREFIX}9999` }),
      }),
      { params: Promise.resolve({ collection: "settings", id: "connector_key:adzuna" }) }
    );
    expect(settingsRepo.get("google_client_secret")).toBe("GOCSPX-keep-me-5678");
    expect(settingsRepo.get("gmail_oauth")).toBe(realTokens);
    expect(settingsRepo.get("connector_key:adzuna")).toBe(JSON.stringify({ appKey: "adzuna-secret-9999" }));

    // PUT cloudinary_settings restores secrets and syncs sidecar /config.
    const originalFetch = global.fetch;
    const fetchSpy = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    global.fetch = fetchSpy;
    try {
      const putCloudRes = await PUT_ENTITY(
        put("http://localhost/api/data/settings/cloudinary_settings", {
          value: JSON.stringify({
            cloudName: "demo",
            apiKey: `${MASK_PREFIX}2222`,
            apiSecret: `${MASK_PREFIX}3333`,
            concurrency: 4,
          }),
        }),
        { params: Promise.resolve({ collection: "settings", id: "cloudinary_settings" }) }
      );
      expect(putCloudRes.status).toBe(200);
      expect(JSON.parse(settingsRepo.get("cloudinary_settings")!)).toEqual({
        cloudName: "demo",
        apiKey: "ck-real-2222",
        apiSecret: "cs-real-3333",
        concurrency: 4,
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(url).toMatch(/\/config$/);
      expect(JSON.parse(String(init.body))).toMatchObject({
        cloudinary_cloud_name: "demo",
        cloudinary_api_key: "ck-real-2222",
        cloudinary_api_secret: "cs-real-3333",
        max_concurrency: 4,
      });
    } finally {
      global.fetch = originalFetch;
    }
  });

  it("POST /api/data/import accepts connector_key:*, preserves google_client_secret, invalidates router cache, and skips sidecar sync on rollback", async () => {
    settingsRepo.wipe();
    invalidateLLMRouterCache();
    settingsRepo.set("google_client_secret", "GOCSPX-keep-7777");
    settingsRepo.set("connector_key:adzuna", JSON.stringify({ appKey: "adzuna-keep-8888" }));
    settingsRepo.set(
      "llm_providers",
      JSON.stringify([{ id: "openai", providerId: "openai", label: "OpenAI", model: "gpt-4o", apiKey: "sk-cached-1", enabled: true }])
    );
    expect(loadChainFromDb()?.[0].apiKey).toBe("sk-cached-1");

    const snapshot = exportAllData();
    const originalFetch = global.fetch;
    const fetchSpy = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    global.fetch = fetchSpy;
    try {
      // Valid import omitting llm_providers still invalidates cached chain, keeps google_client_secret and connector_key:*.
      const impRes = await POST_IMPORT(
        post("http://localhost/api/data/import", {
          app: "huntflow",
          format: 1,
          data: {
            ...snapshot,
            settings: {
              google_client_secret: `${MASK_PREFIX}7777`,
              "connector_key:adzuna": JSON.stringify({ appKey: `${MASK_PREFIX}8888` }),
              "connector_key:reed": JSON.stringify({ appKey: "reed-new-9999" }),
              cloudinary_settings: JSON.stringify({
                cloudName: "imported-cloud",
                apiKey: "ck-imp",
                apiSecret: "cs-imp",
                concurrency: 3,
              }),
            },
          },
        })
      );
      expect(impRes.status).toBe(200);
      expect(settingsRepo.get("google_client_secret")).toBe("GOCSPX-keep-7777");
      expect(settingsRepo.get("connector_key:adzuna")).toBe(JSON.stringify({ appKey: "adzuna-keep-8888" }));
      expect(settingsRepo.get("connector_key:reed")).toBe(JSON.stringify({ appKey: "reed-new-9999" }));
      expect(loadChainFromDb()).toBeNull();
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // Failed import rolls back and must not notify sidecar.
      fetchSpy.mockClear();
      const badRes = await POST_IMPORT(
        post("http://localhost/api/data/import", {
          app: "huntflow",
          format: 1,
          data: {
            jobs: [{ invalid_column: "boom" }],
            settings: {
              cloudinary_settings: JSON.stringify({ cloudName: "should-not-sync", apiKey: "k", apiSecret: "s", concurrency: 2 }),
            },
          },
        })
      );
      expect(badRes.status).toBe(400);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      global.fetch = originalFetch;
    }
  });
});

describe("POST /api/data/settings — profile roundtrip", () => {
  it("stores and returns the profile exactly as JSON", async () => {
    const profile = { name: "Test User", targetTitle: "Engineer", skills: ["a", "b"] };
    const res = await POST_COLLECTION(
      post("http://localhost/api/data/settings", { profile: JSON.stringify(profile) }),
      { params: Promise.resolve({ collection: "settings" }) }
    );
    expect(res.status).toBe(200);
    const getRes = await GET();
    const { settings } = await getRes.json();
    expect(JSON.parse(settings.profile)).toEqual(profile);
  });
});

describe("collection CRUD — RESTful collection and item methods", () => {
  it("GET /api/data/[collection] lists items or settings with redaction", async () => {
    jobsRepo.upsert({
      id: "list-job-1",
      title: "Staff Eng",
      company: "Acme",
      location: "Remote",
      status: "applied",
      jobDescription: "",
      autoApplyStatus: "idle",
      autoApplyLogs: [],
      createdDate: "2026-08-01",
    });
    const jobRes = await GET_COLLECTION(new NextRequest("http://localhost/api/data/jobs"), {
      params: Promise.resolve({ collection: "jobs" }),
    });
    expect(jobRes.status).toBe(200);
    const jobData = await jobRes.json();
    expect(Array.isArray(jobData.jobs)).toBe(true);
    expect(jobData.jobs.some((j: { id: string }) => j.id === "list-job-1")).toBe(true);

    const settingsRes = await GET_COLLECTION(new NextRequest("http://localhost/api/data/settings"), {
      params: Promise.resolve({ collection: "settings" }),
    });
    expect(settingsRes.status).toBe(200);
    const settingsData = await settingsRes.json();
    expect(settingsData).toHaveProperty("settings");
  });

  it("GET /api/data/emails?jobId= filters emails by job", async () => {
    emailsRepo.upsert({
      id: "em-filter-1",
      jobId: "filter-job-1",
      direction: "sent",
      subject: "Test",
      body: "Body",
      sentAt: "2026-08-01T00:00:00Z",
      threadId: "t-1",
      status: "sent",
      read: true,
    });
    const res = await GET_COLLECTION(new NextRequest("http://localhost/api/data/emails?jobId=filter-job-1"), {
      params: Promise.resolve({ collection: "emails" }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data.emails)).toBe(true);
    expect(data.emails.every((e: { jobId?: string }) => e.jobId === "filter-job-1")).toBe(true);
  });

  it("GET, PUT, PATCH, DELETE /api/data/[collection]/[id]", async () => {
    const job = {
      id: "rest-job-1",
      title: "Frontend Engineer",
      company: "Acme",
      location: "Remote",
      status: "wishlist",
      jobDescription: "desc",
      autoApplyStatus: "idle",
      autoApplyLogs: [],
      createdDate: "2026-08-01",
    };
    await POST_COLLECTION(post("http://localhost/api/data/jobs", job), {
      params: Promise.resolve({ collection: "jobs" }),
    });

    // GET single
    const getRes = await GET_ENTITY(new NextRequest("http://localhost/api/data/jobs/rest-job-1"), {
      params: Promise.resolve({ collection: "jobs", id: "rest-job-1" }),
    });
    expect(getRes.status).toBe(200);
    const single = await getRes.json();
    expect(single.item.title).toBe("Frontend Engineer");

    // PUT single
    const putRes = await PUT_ENTITY(
      put("http://localhost/api/data/jobs/rest-job-1", { ...job, title: "Principal Engineer" }),
      { params: Promise.resolve({ collection: "jobs", id: "rest-job-1" }) }
    );
    expect(putRes.status).toBe(200);
    expect(jobsRepo.get("rest-job-1")?.title).toBe("Principal Engineer");

    // PATCH single
    const patchRes = await PATCH_ENTITY(
      patch("http://localhost/api/data/jobs/rest-job-1", { status: "interviewing" }),
      { params: Promise.resolve({ collection: "jobs", id: "rest-job-1" }) }
    );
    expect(patchRes.status).toBe(200);
    expect(jobsRepo.get("rest-job-1")?.status).toBe("interviewing");
    expect(jobsRepo.get("rest-job-1")?.title).toBe("Principal Engineer");

    // DELETE single
    const delRes = await DELETE_COLLECTION(new NextRequest("http://localhost/api/data/jobs/rest-job-1"), {
      params: Promise.resolve({ collection: "jobs", id: "rest-job-1" }),
    });
    expect(delRes.status).toBe(200);
    expect(jobsRepo.get("rest-job-1")).toBeNull();
  });

  it("rejects unknown collections with 404", async () => {
    const res = await POST_COLLECTION(post("http://localhost/api/data/nope", { id: "x" }), {
      params: Promise.resolve({ collection: "nope" }),
    });
    expect(res.status).toBe(404);
    const del = await DELETE_COLLECTION(new NextRequest("http://localhost/api/data/nope/x"), {
      params: Promise.resolve({ collection: "nope", id: "x" }),
    });
    expect(del.status).toBe(404);
  });

  it("deleting a job cascades to its emails", async () => {
    jobsRepo.upsert({
      id: "cascade-job",
      title: "Cascade",
      company: "Co",
      location: "",
      status: "applied",
      jobDescription: "",
      autoApplyStatus: "idle",
      autoApplyLogs: [],
      createdDate: "2026-08-01",
    });
    emailsRepo.upsert({
      id: "cascade-mail", jobId: "cascade-job", direction: "sent", subject: "s", body: "b",
      sentAt: "2026-08-01T00:00:00Z", threadId: "t", status: "draft", read: false,
    });
    await DELETE_COLLECTION(new NextRequest("http://localhost/api/data/jobs/cascade-job"), {
      params: Promise.resolve({ collection: "jobs", id: "cascade-job" }),
    });
    expect(emailsRepo.list().some((e) => e.id === "cascade-mail")).toBe(false);
  });
});

describe("POST /api/data/reset — database reset route", () => {
  it("wipes database, resets seed_version, and re-seeds default data", async () => {
    resumeRepo.upsert({
      id: "reset-res",
      name: "Resume",
      kind: "resume",
      templateId: "classic",
      tex: "tex",
      source: "scratch",
      autoCompile: false,
      createdAt: "2026-08-01",
      updatedAt: "2026-08-01",
    });
    expect(resumeRepo.count()).toBeGreaterThan(0);

    const res = await POST_RESET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(resumeRepo.count()).toBe(0);
    expect(jobsRepo.count()).toBeGreaterThan(0);
  });

  it("preserves credential and connection settings while resetting profile, insights, and other settings", async () => {
    const saved: Record<string, string> = {
      llm_providers: JSON.stringify([{ id: "openai", apiKey: "sk-keep-1234", enabled: true }]),
      llm_agent_routes: JSON.stringify([{ agent: "pitch", providerSlotId: "openai", model: "gpt-4o" }]),
      mail_settings: JSON.stringify({ imapHost: "imap.example.test", imapPass: "pw-1", smtpPass: "pw-2" }),
      cloudinary_settings: JSON.stringify({ cloudName: "keep-cloud", apiKey: "k", apiSecret: "s", concurrency: 2 }),
      gmail_oauth: JSON.stringify({ email: "a@b.test", accessToken: "at", refreshToken: "rt", expiry: 99 }),
      gmail_settings: JSON.stringify({ email: "a@b.test", accessToken: "at2", refreshToken: "rt2", expiry: 99 }),
      google_client_id: "keep-id.apps.googleusercontent.com",
      google_client_secret: "GOCSPX-keep-secret",
      crawler_connector_keys: JSON.stringify({ adzuna: "adzuna-secret" }),
      crawler_keys: JSON.stringify({ jooble: "jooble-secret" }),
    };
    for (const key of PRESERVED_ON_RESET_SETTING_KEYS) {
      settingsRepo.set(key, saved[key]);
    }
    settingsRepo.set("connector_key:adzuna", JSON.stringify({ appKey: "keep-adzuna" }));
    settingsRepo.set("browser_session:default", JSON.stringify({ id: "default", cookies: [{ name: "li_at", value: "tok", domain: ".linkedin.com" }] }));
    settingsRepo.set("connectorXkey:fake", "should-delete");
    settingsRepo.set("profile", JSON.stringify({ name: "Custom User" }));
    settingsRepo.set("insights", JSON.stringify({ summary: "delete me" }));
    settingsRepo.set("custom_temp", "delete me");

    const res = await POST_RESET();
    expect(res.status).toBe(200);

    for (const key of PRESERVED_ON_RESET_SETTING_KEYS) {
      expect(settingsRepo.get(key), key).toBe(saved[key]);
    }
    expect(settingsRepo.get("connector_key:adzuna")).toBe(JSON.stringify({ appKey: "keep-adzuna" }));
    expect(settingsRepo.get("browser_session:default")).toBe(
      JSON.stringify({ id: "default", cookies: [{ name: "li_at", value: "tok", domain: ".linkedin.com" }] })
    );
    expect(settingsRepo.get("connectorXkey:fake")).toBeNull();
    expect(settingsRepo.get("insights")).toBeNull();
    expect(settingsRepo.get("custom_temp")).toBeNull();
    expect(JSON.parse(settingsRepo.get("profile") as string).name).toBe(initialProfile.name);
  });
});

describe("GET /api/data/stats — dashboard contract", () => {
  beforeAll(async () => {
    jobsRepo.removeAll();
    contactsRepo.removeAll();
    jobsRepo.upsert({
      id: "stats-1", title: "A", company: "Co", location: "", status: "applied",
      jobDescription: "", appliedDate: "2026-08-05", autoApplyStatus: "idle",
      autoApplyLogs: [], createdDate: "2026-08-01",
    });
    contactsRepo.upsert({
      id: "c1", name: "X", role: "", company: "", email: "", phone: "", linkedin: "",
      source: "other", relationship: "other", notes: "", priority: "medium",
      companyIds: [], createdAt: "2026-08-01", updatedAt: "2026-08-01",
    });
  });

  it("returns the exact AnalyticsStats shape AppContext expects", async () => {
    const res = await GET_STATS();
    expect(res.status).toBe(200);
    const stats = await res.json();
    expect(Array.isArray(stats.funnel)).toBe(true);
    expect(stats.funnel[0]).toHaveProperty("status");
    expect(stats.funnel[0]).toHaveProperty("count");
    expect(Array.isArray(stats.weekly)).toBe(true);
    expect(stats.weekly).toHaveLength(8);
    expect(stats.weekly[0]).toHaveProperty("applied");
    expect(stats.weekly[0]).toHaveProperty("interviews");
    expect(typeof stats.responseRate.rate).toBe("number");
    expect(typeof stats.overdueFollowUps).toBe("number");
    expect(typeof stats.upcomingInterviews).toBe("number");
    expect(Array.isArray(stats.topCompanies)).toBe(true);
    expect(typeof stats.contactCount).toBe("number");
    expect(typeof stats.openPositions).toBe("number");
  });

  it("reflects seeded data in the funnel", async () => {
    const stats = await (await GET_STATS()).json();
    expect(stats.funnel.find((f: { status: string }) => f.status === "applied")?.count).toBe(1);
    expect(stats.contactCount).toBe(1);
  });
});
