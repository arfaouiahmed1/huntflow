import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

function call(method: string, headers: Record<string, string>) {
  const req = new NextRequest("http://localhost:3000/api/data/jobs", { method, headers });
  return proxy(req);
}

describe("API request filter", () => {
  it("allows a same-origin POST", async () => {
    const res = call("POST", { host: "localhost:3000", origin: "http://localhost:3000", "sec-fetch-site": "same-origin" });
    expect(res.status).toBe(200);
  });

  it("rejects a cross-site POST by Sec-Fetch-Site", async () => {
    const res = call("POST", { host: "localhost:3000", "sec-fetch-site": "cross-site" });
    expect(res.status).toBe(403);
  });

  it("rejects a POST whose Origin differs from Host", async () => {
    const res = call("DELETE", { host: "127.0.0.1:3000", origin: "https://evil.example" });
    expect(res.status).toBe(403);
  });

  it("allows a POST with neither Origin nor Sec-Fetch-Site (curl, worker)", async () => {
    expect(call("POST", { host: "127.0.0.1:3000" }).status).toBe(200);
  });

  it("allows user-initiated navigation (Sec-Fetch-Site none) and the OAuth callback GET", async () => {
    expect(call("POST", { host: "localhost:3000", "sec-fetch-site": "none" }).status).toBe(200);
    expect(call("GET", { host: "localhost:3000", "sec-fetch-site": "cross-site" }).status).toBe(200);
  });

  it("rejects a foreign Host on GET (DNS rebinding)", async () => {
    expect(call("GET", { host: "rebind.example:3000" }).status).toBe(403);
  });

  it("accepts loopback host forms", async () => {
    for (const host of ["localhost", "127.0.0.1:3000", "[::1]:3000", "app.localhost:3000"]) {
      expect(call("GET", { host }).status).toBe(200);
    }
  });
});
