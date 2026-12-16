import { NextResponse, type NextRequest } from "next/server";
import { checkApiRequest } from "@/lib/requestGuard";

export function proxy(request: NextRequest) {
  const reason = checkApiRequest(request.method, request.headers);
  if (reason) return NextResponse.json({ error: reason }, { status: 403 });
  return NextResponse.next();
}

export const config = {
  matcher: "/api/:path*",
};
