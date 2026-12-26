/** The public job board behind a posting link, for the providers the sidecar has a JSON connector for. */

export interface AtsBoard {
  provider: "greenhouse" | "lever" | "ashby" | "smartrecruiters" | "workable" | "recruitee" | "personio" | "pinpoint";
  token: string;
  companyName: string;
}

/** Boards where the company is the first path segment. */
const PATH_HOSTS: Record<string, AtsBoard["provider"]> = {
  "boards.greenhouse.io": "greenhouse",
  "job-boards.greenhouse.io": "greenhouse",
  "jobs.lever.co": "lever",
  "jobs.ashbyhq.com": "ashby",
  "jobs.smartrecruiters.com": "smartrecruiters",
  "apply.workable.com": "workable",
};

/** Boards where the company is the subdomain. */
const SUBDOMAIN_HOSTS: [string, AtsBoard["provider"]][] = [
  [".recruitee.com", "recruitee"],
  [".jobs.personio.de", "personio"],
  [".pinpointhq.com", "pinpoint"],
];

// Path segments that are part of the portal, not a company.
const NOT_COMPANIES = new Set(["j", "embed", "api"]);
const TOKEN = /^[a-z0-9._-]{1,100}$/i;

export function boardFromUrl(jobUrl: string): Omit<AtsBoard, "companyName"> | null {
  let url: URL;
  try {
    url = new URL(jobUrl);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  let provider = PATH_HOSTS[host];
  let token = "";
  if (provider) {
    const first = url.pathname.split("/").filter(Boolean)[0] ?? "";
    // Greenhouse's embedded form names the company in the query instead.
    token = first === "embed" ? (url.searchParams.get("for") ?? "") : NOT_COMPANIES.has(first) ? "" : first;
  } else {
    const match = SUBDOMAIN_HOSTS.find(([suffix]) => host.endsWith(suffix));
    if (!match) return null;
    provider = match[1];
    token = host.slice(0, -match[0].length);
  }
  return TOKEN.test(token) ? { provider, token: token.toLowerCase() } : null;
}

/** One entry per company, in the order the jobs are given. */
export function boardsFromJobs(jobs: { url?: string; company: string }[]): AtsBoard[] {
  const boards = new Map<string, AtsBoard>();
  for (const job of jobs) {
    const board = boardFromUrl(job.url ?? "");
    if (board) boards.set(`${board.provider}:${board.token}`, { ...board, companyName: job.company });
  }
  return [...boards.values()];
}
