import { describe, expect, it } from "vitest";
import {
  DEFAULT_FEATURE_FLAGS,
  FEATURES,
  featureForPath,
  isPathEnabled,
  parseFeatureFlags,
} from "@/lib/features";

describe("feature registry", () => {
  it("parks every feature by default", () => {
    expect(Object.values(DEFAULT_FEATURE_FLAGS).every((on) => on === false)).toBe(true);
    expect(Object.keys(DEFAULT_FEATURE_FLAGS).sort()).toEqual(FEATURES.map((f) => f.id).sort());
  });

  it("has unique ids and no route claimed twice", () => {
    expect(new Set(FEATURES.map((f) => f.id)).size).toBe(FEATURES.length);
    const routes = FEATURES.flatMap((f) => f.routes);
    expect(new Set(routes).size).toBe(routes.length);
  });

  it("keeps only known boolean flags", () => {
    expect(parseFeatureFlags(null)).toEqual(DEFAULT_FEATURE_FLAGS);
    expect(parseFeatureFlags("x")).toEqual(DEFAULT_FEATURE_FLAGS);
    expect(parseFeatureFlags({ agent: true, assistant: "yes", nope: true })).toEqual({
      ...DEFAULT_FEATURE_FLAGS,
      agent: true,
    });
  });

  it("maps routes to their feature, including sub-paths and trailing slashes", () => {
    expect(featureForPath("/agent")?.id).toBe("agent");
    expect(featureForPath("/agent/")?.id).toBe("agent");
    expect(featureForPath("/assistant/thread")?.id).toBe("assistant");
    expect(featureForPath("/agents-list")).toBeUndefined();
    expect(featureForPath("/tracker")).toBeUndefined();
    expect(featureForPath("/")).toBeUndefined();
  });

  it("gates only parked routes that are switched off", () => {
    expect(isPathEnabled(DEFAULT_FEATURE_FLAGS, "/agent")).toBe(false);
    expect(isPathEnabled({ ...DEFAULT_FEATURE_FLAGS, agent: true }, "/agent")).toBe(true);
    expect(isPathEnabled(DEFAULT_FEATURE_FLAGS, "/assistant")).toBe(false);
    expect(isPathEnabled(DEFAULT_FEATURE_FLAGS, "/tracker")).toBe(true);
  });
});
