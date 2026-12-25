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

  it("fails closed on non-object or non-array JSON without overwriting stored secrets", () => {
    expect(restoreRedactedSetting("llm_providers", "{}", undefined)).toBeNull();
    expect(restoreRedactedSetting("llm_providers", "[object Object]", '[{"id":"openai","apiKey":"sk-keep"}]')).toBe(
      '[{"id":"openai","apiKey":"sk-keep"}]'
    );
    expect(restoreRedactedSetting("mail_settings", "null", '{"imapHost":"imap.gmail.com","imapPass":"pw"}')).toBe(
      '{"imapHost":"imap.gmail.com","imapPass":"pw"}'
    );
    expect(restoreRedactedSetting("cloudinary_settings", "[]", '{"cloudName":"demo","apiSecret":"cs"}')).toBe(
      '{"cloudName":"demo","apiSecret":"cs"}'
    );
    expect(restoreRedactedSetting("connector_key:adzuna", `${MASK_PREFIX}1234`, "real-1234")).toBe("real-1234");
  });

  it("refuses to restore masked llm_providers apiKey when baseURL or providerId changes", () => {
    const stored = JSON.stringify([
      {
        id: "openai-1",
        providerId: "openai",
        baseURL: "https://api.openai.com/v1",
        apiKey: "fake-key-9999",
      },
    ]);
    const same = restoreRedactedSetting(
      "llm_providers",
      JSON.stringify([
        {
          id: "openai-1",
          providerId: "openai",
          baseURL: "https://api.openai.com/v1",
          apiKey: `${MASK_PREFIX}9999`,
        },
      ]),
      stored
    );
    expect(JSON.parse(same!)[0].apiKey).toBe("fake-key-9999");

    const changedUrl = restoreRedactedSetting(
      "llm_providers",
      JSON.stringify([
        {
          id: "openai-1",
          providerId: "openai",
          baseURL: "https://attacker.example/v1",
          apiKey: `${MASK_PREFIX}9999`,
        },
      ]),
      stored
    );
    expect(JSON.parse(changedUrl!)[0].apiKey).toBe("");

    const changedProvider = restoreRedactedSetting(
      "llm_providers",
      JSON.stringify([
        {
          id: "openai-1",
          providerId: "groq",
          baseURL: "https://api.openai.com/v1",
          apiKey: `${MASK_PREFIX}9999`,
        },
      ]),
      stored
    );
    expect(JSON.parse(changedProvider!)[0].apiKey).toBe("");
  });

  it("refuses to restore masked mail_settings passwords when host or port changes", () => {
    const stored = JSON.stringify({
      imapHost: "imap.gmail.com",
      imapPort: 993,
      imapPass: "imap-secret-1111",
      smtpHost: "smtp.gmail.com",
      smtpPort: 587,
      smtpPass: "smtp-secret-2222",
    });
    const same = JSON.parse(
      restoreRedactedSetting(
        "mail_settings",
        JSON.stringify({
          imapHost: "IMAP.GMAIL.COM",
          imapPort: 993,
          imapPass: `${MASK_PREFIX}1111`,
          smtpHost: "smtp.gmail.com",
          smtpPort: 587,
          smtpPass: `${MASK_PREFIX}2222`,
        }),
        stored
      )!
    );
    expect(same.imapPass).toBe("imap-secret-1111");
    expect(same.smtpPass).toBe("smtp-secret-2222");

    const changed = JSON.parse(
      restoreRedactedSetting(
        "mail_settings",
        JSON.stringify({
          imapHost: "evil.imap.test",
          imapPort: 993,
          imapPass: `${MASK_PREFIX}1111`,
          smtpHost: "smtp.gmail.com",
          smtpPort: 465,
          smtpPass: `${MASK_PREFIX}2222`,
        }),
        stored
      )!
    );
    expect(changed.imapPass).toBe("");
    expect(changed.smtpPass).toBe("");
  });

  it("redacts and restores browser_session:* cookies and proxyUrl and fails closed on corrupt JSON", () => {
    const stored = JSON.stringify({
      id: "default",
      name: "LinkedIn",
      proxyUrl: "http://user:pass@proxy.example:8080",
      cookies: [{ name: "li_at", value: "AQEDAR-super-secret-cookie", domain: ".linkedin.com" }],
    });
    const redacted = redactSettings({ "browser_session:default": stored, llm_providers: "{broken" });
    const parsedRedacted = JSON.parse(redacted["browser_session:default"]);
    expect(isMasked(parsedRedacted.proxyUrl)).toBe(true);
    expect(isMasked(parsedRedacted.cookies[0].value)).toBe(true);
    expect(redacted.llm_providers).toBe("[]");

    const restored = JSON.parse(
      restoreRedactedSetting("browser_session:default", redacted["browser_session:default"], stored)!
    );
    expect(restored.proxyUrl).toBe("http://user:pass@proxy.example:8080");
    expect(restored.cookies[0].value).toBe("AQEDAR-super-secret-cookie");

    const corrupt = redactSettings({ "browser_session:bad": "raw-cookie-value" });
    expect(isMasked(corrupt["browser_session:bad"])).toBe(true);
    expect(corrupt["browser_session:bad"]).not.toContain("raw-cookie-value");
  });
});

describe("isPreservedOnResetSettingKey", () => {
  it("preserves the exact credentials and connections allowlist", () => {
    for (const key of PRESERVED_ON_RESET_SETTING_KEYS) {
      expect(isPreservedOnResetSettingKey(key), key).toBe(true);
    }
    expect(isPreservedOnResetSettingKey("connector_key:adzuna")).toBe(true);
    expect(isPreservedOnResetSettingKey("browser_session:default")).toBe(true);
    expect(isPreservedOnResetSettingKey("crawler_connector_keys")).toBe(true);
    expect(isPreservedOnResetSettingKey("crawler_keys")).toBe(true);
    expect(isPreservedOnResetSettingKey("profile")).toBe(false);
    expect(isPreservedOnResetSettingKey("insights")).toBe(false);
    expect(isPreservedOnResetSettingKey("connectorXkey:adzuna")).toBe(false);
  });
});
