import { describe, it, expect } from "vitest";
import {
  maskSecret,
  isMasked,
  MASK_PREFIX,
  redactSettings,
  restoreRedactedSetting,
  isPreservedOnResetSettingKey,
  PRESERVED_ON_RESET_SETTING_KEYS,
} from "@/lib/masking";

describe("maskSecret", () => {
  it("returns empty for empty input", () => {
    expect(maskSecret()).toBe("");
    expect(maskSecret("")).toBe("");
  });

  it("returns just the prefix for short secrets", () => {
    expect(maskSecret("abc")).toBe(MASK_PREFIX);
    expect(maskSecret("abcdef")).toBe(MASK_PREFIX);
  });

  it("keeps only the last 4 characters", () => {
    expect(maskSecret("sk-abcdefghijkl")).toBe(`${MASK_PREFIX}ijkl`);
    expect(maskSecret("sk-1234567890")).toBe(`${MASK_PREFIX}7890`);
  });
});

describe("isMasked", () => {
  it("detects masked values", () => {
    expect(isMasked(`${MASK_PREFIX}abcd`)).toBe(true);
    expect(isMasked(MASK_PREFIX)).toBe(true);
  });

  it("rejects plaintext and empty values", () => {
    expect(isMasked("sk-1234")).toBe(false);
    expect(isMasked("")).toBe(false);
    expect(isMasked(undefined)).toBe(false);
    expect(isMasked(null)).toBe(false);
  });
});

describe("google_client_secret redaction and restoration", () => {
  it("masks google_client_secret while keeping google_client_id visible", () => {
    const redacted = redactSettings({
      google_client_id: "123456.apps.googleusercontent.com",
      google_client_secret: "GOCSPX-supersecret9876",
    });
    expect(redacted.google_client_id).toBe("123456.apps.googleusercontent.com");
    expect(redacted.google_client_secret).toBe(`${MASK_PREFIX}9876`);
  });

  it("restores stored google_client_secret when a masked value comes back", () => {
    const real = "GOCSPX-supersecret9876";
    const masked = `${MASK_PREFIX}9876`;
    expect(restoreRedactedSetting("google_client_secret", masked, real)).toBe(real);
    expect(restoreRedactedSetting("google_client_secret", masked, undefined)).toBeNull();
    expect(restoreRedactedSetting("google_client_secret", "GOCSPX-rotated1111", real)).toBe("GOCSPX-rotated1111");
    expect(restoreRedactedSetting("google_client_secret", "", real)).toBe("");
    expect(restoreRedactedSetting("google_client_id", "new-id.apps.googleusercontent.com", "old-id")).toBe(
      "new-id.apps.googleusercontent.com"
    );
  });

  it("leaves non-object or non-array JSON intact instead of throwing", () => {
    expect(restoreRedactedSetting("llm_providers", "{}", undefined)).toBe("{}");
    expect(restoreRedactedSetting("mail_settings", "null", undefined)).toBe("null");
    expect(restoreRedactedSetting("cloudinary_settings", "[]", undefined)).toBe("[]");
    expect(restoreRedactedSetting("connector_key:adzuna", `${MASK_PREFIX}1234`, "real-1234")).toBe("real-1234");
  });
});

describe("isPreservedOnResetSettingKey", () => {
  it("preserves the exact credentials and connections allowlist", () => {
    for (const key of PRESERVED_ON_RESET_SETTING_KEYS) {
      expect(isPreservedOnResetSettingKey(key), key).toBe(true);
    }
    expect(isPreservedOnResetSettingKey("connector_key:adzuna")).toBe(true);
    expect(isPreservedOnResetSettingKey("profile")).toBe(false);
    expect(isPreservedOnResetSettingKey("insights")).toBe(false);
    expect(isPreservedOnResetSettingKey("connectorXkey:adzuna")).toBe(false);
  });
});
