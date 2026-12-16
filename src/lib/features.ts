/**
 * Registry of parkable ("experimental") features.
 *
 * Everything that can be switched off lives here once: id, label, and the
 * app routes it owns. Navigation, the route gate in the app layout and the
 * Settings toggles all read this list. The on/off state is stored with the
 * other workspace prefs (`WorkspacePrefs.features`, read with `useFeatures` in workspacePrefs.ts). All features are parked
 * (off) by default; their code and API routes stay untouched.
 */

export interface FeatureDef {
  id: string;
  label: string;
  description: string;
  /** App routes owned by the feature (the route and everything below it). Hidden from nav and gated when off. */
  routes: readonly string[];
}

export const FEATURES = [
  {
    id: "agent",
    label: "Auto-Apply Agent",
    description: "Agent page, auto-apply buttons and per-job agent runs.",
    routes: ["/agent"],
  },
  {
    id: "assistant",
    label: "Assistant",
    description: "Chat assistant page and the Ctrl/Cmd+K shortcut.",
    routes: ["/assistant"],
  },
  {
    id: "voiceStar",
    label: "VoiceStar interview simulator",
    description: "Spoken STAR practice on the Interviews page.",
    routes: [],
  },
  {
    id: "linkedin",
    label: "LinkedIn tools",
    description: "LinkedIn job search in the tracker and profile import in the vault.",
    routes: [],
  },
  {
    id: "jobExtras",
    label: "Salary and job extras",
    description: "Salary intelligence panel on job detail (contract, visa and questionnaire extras).",
    routes: [],
  },
] as const satisfies readonly FeatureDef[];

export type FeatureId = (typeof FEATURES)[number]["id"];
export type FeatureFlags = Record<FeatureId, boolean>;

export const DEFAULT_FEATURE_FLAGS: FeatureFlags = Object.fromEntries(
  FEATURES.map((f) => [f.id, false]),
) as FeatureFlags;

/** Where the "turn it on" link points. */
export const EXPERIMENTAL_SETTINGS_HREF = "/settings#experimental";

/** Merge-partial parse: unknown ids are dropped, missing or non-boolean values stay parked. */
export function parseFeatureFlags(raw: unknown): FeatureFlags {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const flags = { ...DEFAULT_FEATURE_FLAGS };
  for (const { id } of FEATURES) if (typeof source[id] === "boolean") flags[id] = source[id];
  return flags;
}

/** The parkable feature that owns `pathname`, if any. */
export function featureForPath(pathname: string): FeatureDef | undefined {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return (FEATURES as readonly FeatureDef[]).find((f) =>
    f.routes.some((route) => path === route || path.startsWith(`${route}/`)),
  );
}

/** False only when `pathname` belongs to a parked feature that is switched off. */
export function isPathEnabled(flags: FeatureFlags, pathname: string): boolean {
  const feature = featureForPath(pathname);
  return !feature || flags[feature.id as FeatureId];
}
