import { NextResponse } from "next/server";
import { AGENT_BASE_URL, agentHeaders } from "@/lib/agentClient";

export async function GET() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(`${AGENT_BASE_URL}/health`, {
      headers: agentHeaders(),
      signal: controller.signal,
    });
    if (!res.ok) return NextResponse.json({ online: false }, { status: 503 });
    const data = await res.json();
    return NextResponse.json({ online: true, ...data });
  } catch {
    return NextResponse.json({ online: false }, { status: 503 });
  } finally {
    clearTimeout(timer);
  }
}
