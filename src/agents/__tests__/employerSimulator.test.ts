import { describe, it, expect, vi, beforeEach } from "vitest";
import { generateJSON } from "@/lib/llm/client";
import { runEmployerSimulator, employerReviewFallback } from "../employerSimulatorAgent";
import { UserProfile, JobApplication } from "@/types";

vi.mock("@/lib/llm/client", () => ({ generateJSON: vi.fn() }));
vi.mock("@/lib/agents/tools/multiAgentTools", () => ({
  executeCompanyIntelTool: vi.fn().mockRejectedValue(new Error("no network")),
}));
const mockGenerateJSON = vi.mocked(generateJSON);

const mockProfile: UserProfile = {
  name: "Jane Dev",
  targetTitle: "Senior Full Stack Engineer",
  email: "jane@example.com",
  phone: "+1 555-0199",
  location: "Remote / Berlin",
  summary: "Senior Full Stack Engineer with 7 years of experience in React, Node.js, and TypeScript.",
  skills: ["React", "TypeScript", "Node.js", "GraphQL", "AWS", "Docker", "Tailwind CSS"],
  experience: [
    {
      id: "exp_1",
      company: "Acme Corp",
      role: "Senior Engineer",
      duration: "2021 - Present",
      bulletPoints: ["Led frontend architecture overhaul using Next.js and React 19.", "Reduced LCP by 40%."],
    },
  ],
  education: [
    {
      id: "edu_1",
      school: "MIT",
      degree: "B.S. Computer Science",
      year: "2018",
    },
  ],
};

const mockJob: JobApplication = {
  id: "job_sim_123",
  title: "Lead Frontend Developer",
  company: "Stripe",
  location: "Remote",
  status: "wishlist",
  jobDescription: "Looking for a Lead Frontend Developer proficient in React, TypeScript, GraphQL, and AWS.",
  createdDate: new Date().toISOString(),
};

describe("Employer Simulator Agent", () => {
  beforeEach(() => {
    mockGenerateJSON.mockReset();
  });

  it("marks the fallback explicitly and invents no probability or praise", () => {
    const review = employerReviewFallback(mockJob, mockProfile);
    expect(review.fallback).toBe(true);
    expect(review.acceptanceProbability).toBe(0);
    expect(review.strengths.every((s) => s.startsWith("Posting terms found"))).toBe(true);
    expect(review.atsPassScore).toBeGreaterThan(0);
  });

  it("reports ATS 0 rather than an invented 75 when the posting has no measurable terms", () => {
    const review = employerReviewFallback({ ...mockJob, jobDescription: "" }, mockProfile);
    expect(review.atsPassScore).toBe(0);
    expect(review.strengths).toEqual([]);
  });

  it("returns the model review unchanged in shape when the model answers", async () => {
    mockGenerateJSON.mockResolvedValue({
      acceptanceProbability: 82, atsPassScore: 90, verdict: "interview_likely",
      strengths: ["a"], riskFactors: ["b"], actionableFixes: ["c"],
    });
    const review = await runEmployerSimulator({ job: mockJob, profile: mockProfile });
    expect(review.fallback).toBeUndefined();
    expect(review.acceptanceProbability).toBe(82);
    expect(review.verdict).toBe("interview_likely");
  });

  it("falls back with the failure reason when the model call throws", async () => {
    mockGenerateJSON.mockRejectedValue(new Error("provider down"));
    const review = await runEmployerSimulator({ job: mockJob, profile: mockProfile });
    expect(review.fallback).toBe(true);
    expect(review.fallbackReason).toBe("provider down");
    expect(review.acceptanceProbability).toBe(0);
  });

  it("does not substitute 70/75 when the model omits the scores", async () => {
    mockGenerateJSON.mockResolvedValue({ verdict: "interview_likely", strengths: ["x"] });
    const review = await runEmployerSimulator({ job: mockJob, profile: mockProfile });
    expect(review.fallback).toBe(true);
    expect(review.acceptanceProbability).toBe(0);
  });
});
