import { NextRequest } from "next/server";
import { z } from "zod";
import { routeError } from "@/lib/errors";
import { probeCli } from "@/lib/llm/cliProbe";
import { CLI_PROVIDER_IDS } from "@/lib/llm/providers";

const CliProbeRequestSchema = z.object({
  cli: z.enum(CLI_PROVIDER_IDS),
});

export async function POST(req: NextRequest) {
  try {
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return Response.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const parsed = CliProbeRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return Response.json(
        {
          error: `Unsupported CLI provider. Expected one of: ${CLI_PROVIDER_IDS.join(", ")}.`,
          field: "cli",
        },
        { status: 400 },
      );
    }

    const result = await probeCli(parsed.data.cli);
    return Response.json(result);
  } catch (err) {
    return routeError(err);
  }
}
