import { bgJobsRepo, notificationsRepo, settingsRepo, type BgJob } from "@/lib/db";
import { runInBackground } from "@/lib/llm/background";
import { AUTOMATION_SETTING_KEY, TASK_IDS, parseAutomationConfig, type AutomationConfig, type TaskId } from "./config";
import { runTask, type TaskDeps } from "./tasks";

const RETRY_MINUTES = [5, 30];

export function automationConfig(): AutomationConfig {
  return parseAutomationConfig(settingsRepo.get(AUTOMATION_SETTING_KEY));
}

/** Queues what is due, then runs at most one job. Safe to call as often as you like. */
export async function tick(deps: TaskDeps): Promise<BgJob | null> {
  const config = automationConfig();
  for (const task of TASK_IDS) {
    if (config[task].enabled && bgJobsRepo.isDue(task, config[task].everyMinutes)) bgJobsRepo.enqueue(task);
  }
  const job = bgJobsRepo.claim();
  if (!job) return null;
  try {
    bgJobsRepo.complete(job.id, await runInBackground(() => runTask(job.task as TaskId, config, deps)));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const delay = RETRY_MINUTES[job.attempts - 1];
    if (delay === undefined) {
      bgJobsRepo.fail(job.id, message);
      if (!bgJobsRepo.wasFailing(job.task, job.id)) {
        notificationsRepo.add({
          title: "A background task keeps failing",
          message: `${job.task}: ${message.slice(0, 200)}`,
          kind: "error",
          link: "/automation",
        });
      }
    } else {
      bgJobsRepo.retry(job.id, message, delay);
    }
  }
  return job;
}
