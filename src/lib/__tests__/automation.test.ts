import { beforeEach, describe, expect, it, vi } from "vitest";
import { bgJobsRepo, getDb, jobsRepo, notificationsRepo, savedSearchesRepo, settingsRepo } from "@/lib/db";
import { AUTOMATION_SETTING_KEY, DEFAULT_AUTOMATION, parseAutomationConfig } from "@/lib/automation/config";
import { tick } from "@/lib/automation/tick";
import { isBackground, runInBackground } from "@/lib/llm/background";
import { toLLMProvider } from "@/lib/llm/providers";
import { eligible } from "@/lib/llm/router";

const onlyCrawl = JSON.stringify({ mail: { enabled: false }, followups: { enabled: false }, boards: { enabled: false }, crawl: { everyMinutes: 5 } });
const crawl = vi.fn(async () => ({ found: 3, queued: 2 }));
const crawlBoards = vi.fn(async () => ({ found: 4, queued: 1 }));
const deps = { crawl, crawlBoards };
const errors = () => notificationsRepo.list().filter((n) => n.kind === "error");

beforeEach(() => {
  getDb().exec("DELETE FROM bg_jobs; DELETE FROM notifications; DELETE FROM saved_searches;");
  settingsRepo.set(AUTOMATION_SETTING_KEY, onlyCrawl);
  crawl.mockReset().mockResolvedValue({ found: 3, queued: 2 });
  savedSearchesRepo.create({ id: "s1", name: "Frontend", channel: "all", queryJson: "{}", enabled: true, cadenceMinutes: 180 });
  getDb().exec("UPDATE saved_searches SET next_run_at = NULL"); // due now
});

describe("automation config", () => {
  it("keeps spending off by default and ignores unusable values", () => {
    expect(DEFAULT_AUTOMATION.prepare.enabled).toBe(false);
    const config = parseAutomationConfig(JSON.stringify({ crawl: { everyMinutes: 1 }, prepare: { perDay: 500, minMatch: "x" } }));
    expect(config.crawl.everyMinutes).toBe(5);
    expect(config.prepare).toMatchObject({ perDay: 25, minMatch: 75 });
    expect(parseAutomationConfig("not json")).toEqual(DEFAULT_AUTOMATION);
  });
});

describe("background tick", () => {
  it("runs what is due once, and tells the user about new roles", async () => {
    await expect(tick(deps)).resolves.toMatchObject({ task: "crawl" });
    await expect(tick(deps)).resolves.toBeNull();
    expect(crawl).toHaveBeenCalledTimes(1);
    expect(bgJobsRepo.recent()[0]).toMatchObject({ status: "done", summary: "“Frontend”: 3 found, 2 new." });
    expect(notificationsRepo.list().map((n) => n.title)).toContain("2 new roles for “Frontend”");
  });

  it("reads the boards of companies behind saved roles, without a name list", async () => {
    jobsRepo.upsert({
      id: "j1",
      title: "Engineer",
      company: "Acme",
      location: "Remote",
      url: "https://jobs.lever.co/acme/1",
      status: "wishlist",
      createdDate: new Date().toISOString(),
    } as Parameters<typeof jobsRepo.upsert>[0]);
    bgJobsRepo.enqueue("boards");
    await tick(deps);
    expect(crawlBoards).toHaveBeenCalledWith([{ provider: "lever", token: "acme", companyName: "Acme" }]);
    expect(bgJobsRepo.recent().find((j) => j.task === "boards")?.summary).toBe("1 of 1 company board: 4 found, 1 new.");
  });

  it("retries with a delay, then gives up and says so", async () => {
    crawl.mockRejectedValue(new Error("The crawler sidecar is not running."));
    await tick(deps);
    expect(bgJobsRepo.recent()[0]).toMatchObject({ status: "queued", attempts: 1 });
    await expect(tick(deps)).resolves.toBeNull(); // still backing off
    for (let attempt = 0; attempt < 2; attempt++) {
      getDb().exec("UPDATE bg_jobs SET run_after = datetime('now', '-1 minute')");
      await tick(deps);
    }
    expect(bgJobsRepo.recent()[0]).toMatchObject({ status: "failed", attempts: 3 });
    expect(errors()).toHaveLength(1);

    // The next run failing for the same reason is not announced again.
    bgJobsRepo.enqueue("crawl");
    for (let attempt = 0; attempt < 3; attempt++) {
      getDb().exec("UPDATE bg_jobs SET run_after = datetime('now', '-1 minute')");
      await tick(deps);
    }
    expect(errors()).toHaveLength(1);
  });

  it("never queues or runs the same task twice, and recovers a job whose process died", () => {
    expect(bgJobsRepo.enqueue("crawl")).toBe(true);
    expect(bgJobsRepo.enqueue("crawl")).toBe(false);
    expect(bgJobsRepo.claim()?.task).toBe("crawl");
    bgJobsRepo.enqueue("mail");
    expect(bgJobsRepo.claim()).toBeNull();
    getDb().exec("UPDATE bg_jobs SET locked_until = datetime('now', '-1 minute') WHERE status = 'running'");
    expect(bgJobsRepo.claim()).toMatchObject({ task: "crawl", attempts: 2 });
  });
});

describe("unattended model use", () => {
  it("leaves subscription CLIs out of background work", async () => {
    const chain = [toLLMProvider({ providerId: "codex", apiKey: "", model: "" })];
    expect(eligible(chain, false)).toHaveLength(1);
    await runInBackground(async () => {
      expect(isBackground()).toBe(true);
      expect(eligible(chain, false)).toHaveLength(0);
    });
    expect(isBackground()).toBe(false);
  });
});
