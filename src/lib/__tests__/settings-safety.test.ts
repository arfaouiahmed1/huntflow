import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import type { CloudinarySettings, MailSettings } from "@/types";
import { EMPTY_CLOUDINARY_SETTINGS, EMPTY_MAIL_SETTINGS } from "@/context/useProfileAndSettings";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class MockNode {
  nodeType = 1;
  nodeName = "DIV";
  tagName = "DIV";
  nodeValue: string | null = null;
  childNodes: MockNode[] = [];
  children: MockElement[] = [];
  ownerDocument: MockDocument | null = null;
  parentNode: MockNode | null = null;

  get firstChild(): MockNode | null {
    return this.childNodes[0] ?? null;
  }
  get nextSibling(): MockNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
  }
  get textContent(): string {
    if (this.nodeType === 3 || this.childNodes.length === 0) return this.nodeValue ?? "";
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(v: string) {
    this.nodeValue = v;
    this.childNodes = [];
    this.children = [];
  }
  addEventListener() {}
  removeEventListener() {}
  appendChild<T extends MockNode>(child: T): T {
    this.childNodes.push(child);
    child.parentNode = this;
    if (child instanceof MockElement) this.children.push(child);
    return child;
  }
  removeChild<T extends MockNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) this.childNodes.splice(idx, 1);
    if (child instanceof MockElement) {
      const elIdx = this.children.indexOf(child);
      if (elIdx !== -1) this.children.splice(elIdx, 1);
    }
    child.parentNode = null;
    return child;
  }
  insertBefore<T extends MockNode>(newChild: T, refChild: MockNode | null = null): T {
    const idx = refChild ? this.childNodes.indexOf(refChild) : -1;
    if (idx !== -1) this.childNodes.splice(idx, 0, newChild);
    else this.childNodes.push(newChild);
    newChild.parentNode = this;
    if (newChild instanceof MockElement) {
      const elIdx = refChild instanceof MockElement ? this.children.indexOf(refChild) : -1;
      if (elIdx !== -1) this.children.splice(elIdx, 0, newChild);
      else this.children.push(newChild);
    }
    return newChild;
  }
}

class MockElement extends MockNode {
  style: Record<string, string> = {};
  attrs = new Map<string, string>();
  value = "";
  setAttribute(k: string, v: string) {
    this.attrs.set(k, String(v));
  }
  removeAttribute(k: string) {
    this.attrs.delete(k);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  getBoundingClientRect(): DOMRect {
    return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) };
  }
}

class MockHTMLElement extends MockElement {
  offsetParent = null;
  focus() {}
  querySelectorAll() {
    return [];
  }
}
globalThis.requestAnimationFrame = (cb) => Number(setTimeout(() => cb(0), 0));
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
class MockHTMLIFrameElement extends MockHTMLElement {}

interface MockDocument {
  nodeType: number;
  nodeName: string;
  documentElement: MockHTMLElement;
  body: MockHTMLElement;
  activeElement: MockHTMLElement | null;
  createElement: (tag: string) => MockHTMLElement;
  createElementNS: (_ns: string, tag: string) => MockHTMLElement;
  createDocumentFragment: () => MockNode;
  createTextNode: (text: string) => MockNode;
  createComment: (text: string) => MockNode;
  addEventListener: () => void;
  removeEventListener: () => void;
  getElementById: () => null;
}

const storageMap = new Map<string, string>();
const mockStorage: Storage = {
  get length() {
    return storageMap.size;
  },
  getItem: (k: string) => storageMap.get(k) ?? null,
  setItem: (k: string, v: string) => {
    storageMap.set(k, String(v));
  },
  removeItem: (k: string) => {
    storageMap.delete(k);
  },
  clear: () => {
    storageMap.clear();
  },
  key: () => null,
};

const reloadSpy = vi.fn();

if (typeof document === "undefined" || !document.createElement) {
  const makeEl = (tag = "div"): MockHTMLElement => {
    const node = new MockHTMLElement();
    node.tagName = tag.toUpperCase();
    node.nodeName = tag.toUpperCase();
    return node;
  };
  const docNode = makeEl("html");
  const bodyNode = makeEl("body");
  docNode.appendChild(bodyNode);

  const mockDoc: MockDocument = {
    nodeType: 9,
    nodeName: "#document",
    documentElement: docNode,
    body: bodyNode,
    activeElement: null,
    createElement: (tag: string) => {
      const el = makeEl(tag);
      el.ownerDocument = mockDoc;
      return el;
    },
    createElementNS: (_ns: string, tag: string) => {
      const el = makeEl(tag);
      el.ownerDocument = mockDoc;
      return el;
    },
    createDocumentFragment: () => {
      const n = new MockNode();
      n.nodeType = 11;
      n.ownerDocument = mockDoc;
      return n;
    },
    createTextNode: (text: string) => {
      const n = new MockNode();
      n.nodeType = 3;
      n.nodeValue = text;
      return n;
    },
    createComment: () => {
      const n = new MockNode();
      n.nodeType = 8;
      return n;
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    getElementById: () => null,
  };

  Object.defineProperty(globalThis, "document", { value: mockDoc, writable: true });
  Object.defineProperty(globalThis, "window", { value: globalThis, writable: true });
  Object.defineProperty(globalThis, "Node", { value: MockNode, writable: true });
  Object.defineProperty(globalThis, "Element", { value: MockElement, writable: true });
  Object.defineProperty(globalThis, "HTMLElement", { value: MockHTMLElement, writable: true });
  Object.defineProperty(globalThis, "HTMLIFrameElement", { value: MockHTMLIFrameElement, writable: true });
  Object.defineProperty(globalThis, "localStorage", { value: mockStorage, writable: true });
  Object.defineProperty(globalThis, "location", {
    value: { reload: reloadSpy, search: "", hash: "", origin: "http://localhost:3000" },
    writable: true,
  });
  Object.defineProperty(globalThis, "history", { value: { replaceState: vi.fn() }, writable: true });
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
}

const toastMock = { success: vi.fn(), error: vi.fn(), warn: vi.fn() };
const checkLinkedInSessionMock = vi.fn().mockResolvedValue({ authenticated: false, state: "signed_out" });
const saveMailSettingsMock = vi.fn<(s: MailSettings) => Promise<boolean>>();
const saveCloudinarySettingsMock = vi.fn<(s: CloudinarySettings) => Promise<boolean>>();
const noop = vi.fn();
const refreshDataMock = vi.fn().mockResolvedValue(undefined);
const mockAppearance = {
  appearance: { mode: "dark", sidebarCollapsed: false },
  resolvedTheme: "dark",
  setMode: noop,
  setSidebarCollapsed: noop,
};

let mockMailSettings: MailSettings = { ...EMPTY_MAIL_SETTINGS };
let mockCloudinarySettings: CloudinarySettings = { ...EMPTY_CLOUDINARY_SETTINGS };

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) =>
    React.createElement("a", { href, ...props }, children),
}));

vi.mock("@/components/ui/Toaster", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ui/Toaster")>();
  return { ...actual, useToast: () => toastMock };
});

vi.mock("@/context/AppearanceContext", () => ({
  useAppearance: () => mockAppearance,
}));

vi.mock("@/context/AppContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/context/AppContext")>();
  return {
    ...actual,
    useApp: () => ({
      providers: [],
      updateProviders: noop,
      agentModelRoutes: [],
      updateAgentModelRoutes: noop,
      checkLinkedInSession: checkLinkedInSessionMock,
      openLinkedInLogin: noop,
      logoutLinkedIn: noop,
      mailSettings: mockMailSettings,
      saveMailSettings: saveMailSettingsMock,
      cloudinarySettings: mockCloudinarySettings,
      saveCloudinarySettings: saveCloudinarySettingsMock,
      refreshData: refreshDataMock,
    }),
  };
});

import { usePersistence } from "@/context/usePersistence";
import { useProfileAndSettings } from "@/context/useProfileAndSettings";
import { ToasterProvider } from "@/components/ui/Toaster";
import SettingsPage from "@/app/(app)/settings/page";

function collectElements(root: MockElement): MockElement[] {
  const out: MockElement[] = [root];
  for (const child of root.children) out.push(...collectElements(child));
  return out;
}

function getReactProps(el: MockElement): Record<string, unknown> {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? ((el as unknown as Record<string, Record<string, unknown>>)[key] ?? {}) : {};
}

async function clickElement(el: MockElement) {
  const onClick = getReactProps(el).onClick as (() => unknown) | undefined;
  if (!onClick) throw new Error(`Element <${el.tagName}> has no onClick handler: "${el.textContent}"`);
  await act(async () => {
    await onClick();
  });
}

function findButton(container: MockElement, textPart: string): MockElement {
  const match = collectElements(container).find(
    (el) => el.tagName === "BUTTON" && el.textContent.includes(textPart)
  );
  if (!match) throw new Error(`Button containing "${textPart}" not found`);
  return match;
}

function findInputByAriaLabel(container: MockElement, label: string): MockElement {
  const match = collectElements(container).find(
    (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === label
  );
  if (!match) throw new Error(`Input with aria-label="${label}" not found`);
  return match;
}

const originalFetch = global.fetch;

beforeEach(() => {
  storageMap.clear();
  reloadSpy.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
  toastMock.warn.mockReset();
  saveMailSettingsMock.mockReset();
  saveCloudinarySettingsMock.mockReset();
  mockMailSettings = { ...EMPTY_MAIL_SETTINGS };
  mockCloudinarySettings = { ...EMPTY_CLOUDINARY_SETTINGS };
  global.fetch = vi.fn().mockImplementation((url: string | URL | Request) => {
    const u = String(url);
    if (u.includes("/api/auth/gmail/status")) {
      return Promise.resolve(new Response(JSON.stringify({ connected: false }), { status: 200 }));
    }
    if (u.includes("/api/auth/gmail/config")) {
      return Promise.resolve(new Response(JSON.stringify({ configured: false }), { status: 200 }));
    }
    return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
  });
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe("useProfileAndSettings return booleans", () => {
  it("saveCloudinarySettings and saveMailSettings return false on HTTP failure and true on success", async () => {
    let shouldFail = true;
    global.fetch = vi.fn().mockImplementation((url: string | URL | Request, opts?: RequestInit) => {
      if (String(url) === "/api/data/settings" && opts?.method === "POST") {
        return Promise.resolve(
          shouldFail
            ? new Response(JSON.stringify({ error: "Settings write failed" }), { status: 500 })
            : new Response(JSON.stringify({ ok: true }), { status: 200 })
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ settings: {} }), { status: 200 }));
    });

    let api!: ReturnType<typeof useProfileAndSettings>;
    function Consumer() {
      const persistence = usePersistence(refreshDataMock, toastMock.error);
      api = useProfileAndSettings(persistence);
      return null;
    }

    const container = document.createElement("div");
    const root = createRoot(container as unknown as HTMLElement);
    await act(async () => {
      root.render(React.createElement(ToasterProvider, null, React.createElement(Consumer)));
    });

    let cloudResult!: boolean;
    let mailResult!: boolean;
    await act(async () => {
      cloudResult = await api.saveCloudinarySettings({ cloudName: "demo", apiKey: "k", apiSecret: "s", concurrency: 2 });
      mailResult = await api.saveMailSettings({ ...EMPTY_MAIL_SETTINGS, imapUser: "me@example.test" });
    });
    expect(cloudResult).toBe(false);
    expect(mailResult).toBe(false);

    shouldFail = false;
    await act(async () => {
      cloudResult = await api.saveCloudinarySettings({ cloudName: "demo", apiKey: "k", apiSecret: "s", concurrency: 2 });
      mailResult = await api.saveMailSettings({ ...EMPTY_MAIL_SETTINGS, imapUser: "me@example.test" });
    });
    expect(cloudResult).toBe(true);
    expect(mailResult).toBe(true);

    await act(async () => {
      root.unmount();
    });
  });
});

describe("SettingsPage data safety", () => {
  async function renderSettings() {
    const container = document.createElement("div") as unknown as MockElement;
    const root = createRoot(container as unknown as HTMLElement);
    const rerender = async () => {
      await act(async () => {
        root.render(React.createElement(SettingsPage));
      });
    };
    await rerender();
    return {
      container,
      rerender,
      unmount: () => act(async () => root.unmount()),
    };
  }

  it("syncs mailForm when mailSettings hydrates and awaits saveMailSettings before /api/mail/test", async () => {
    const view = await renderSettings();
    await clickElement(findButton(view.container, "Connections"));
    expect(findInputByAriaLabel(view.container, "IMAP user").value).toBe("");

    // Simulate hydration delivering saved mail settings.
    mockMailSettings = {
      ...EMPTY_MAIL_SETTINGS,
      imapUser: "hydrated@example.test",
      imapPass: "••••1234",
      smtpUser: "hydrated@example.test",
      smtpPass: "••••5678",
    };
    await view.rerender();

    expect(findInputByAriaLabel(view.container, "IMAP user").value).toBe("hydrated@example.test");
    expect(findInputByAriaLabel(view.container, "IMAP app password").value).toBe("••••1234");

    const callOrder: string[] = [];
    let resolveSave!: (ok: boolean) => void;
    saveMailSettingsMock.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          callOrder.push("save:start");
          resolveSave = (ok) => {
            callOrder.push("save:end");
            resolve(ok);
          };
        })
    );
    const fetchMock = vi.fn().mockImplementation((url: string | URL | Request) => {
      if (String(url) === "/api/mail/test") callOrder.push("mail:test");
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    });
    global.fetch = fetchMock;

    // 1. Failed save stops before /api/mail/test.
    const testBtn = findButton(view.container, "Test & save connection");
    const onTestClick = getReactProps(testBtn).onClick as () => Promise<void>;
    let pending!: Promise<void>;
    await act(async () => {
      pending = onTestClick();
      await Promise.resolve();
    });
    expect(callOrder).toEqual(["save:start"]);
    expect(fetchMock).not.toHaveBeenCalledWith("/api/mail/test", expect.anything());
    await act(async () => {
      resolveSave(false);
      await pending;
    });
    expect(callOrder).toEqual(["save:start", "save:end"]);
    expect(fetchMock).not.toHaveBeenCalledWith("/api/mail/test", expect.anything());

    // 2. Successful save awaits completion before calling /api/mail/test.
    callOrder.length = 0;
    saveMailSettingsMock.mockImplementationOnce(async (s) => {
      expect(s.imapUser).toBe("hydrated@example.test");
      expect(s.imapPass).toBe("••••1234");
      callOrder.push("save:done");
      return true;
    });
    await clickElement(findButton(view.container, "Test & save connection"));
    expect(callOrder).toEqual(["save:done", "mail:test"]);

    await view.unmount();
  });

  it("does not sync or toast success when saveCloudinarySettings returns false", async () => {
    mockCloudinarySettings = { cloudName: "demo", apiKey: "••••1111", apiSecret: "••••2222", concurrency: 2 };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ cloudinary_configured: true }), { status: 200 }));
    global.fetch = fetchMock;
    const view = await renderSettings();
    await clickElement(findButton(view.container, "Crawler"));

    saveCloudinarySettingsMock.mockResolvedValueOnce(false);
    await clickElement(findButton(view.container, "Save Media & Concurrency"));
    expect(fetchMock).not.toHaveBeenCalledWith("/api/agent/config", expect.anything());
    expect(toastMock.success).not.toHaveBeenCalled();

    saveCloudinarySettingsMock.mockResolvedValueOnce(true);
    await clickElement(findButton(view.container, "Save Media & Concurrency"));
    expect(fetchMock).toHaveBeenCalledWith("/api/agent/config", expect.anything());
    expect(toastMock.success).toHaveBeenCalledWith("Cloudinary & Parallelism settings saved!");

    await view.unmount();
  });

  it("does not clear localStorage or reload when /api/data/reset fails, and shows the real error", async () => {
    for (const k of ["job_finder_apps", "job_finder_profile", "huntflow_insights", "huntflow_storage_version"]) {
      storageMap.set(k, "keep-me");
    }
    const fetchMock = vi.fn().mockImplementation((url: string | URL | Request) => {
      if (String(url) === "/api/data/reset") {
        return Promise.resolve(new Response(JSON.stringify({ error: "Database busy" }), { status: 500 }));
      }
      return Promise.resolve(new Response(JSON.stringify({ connected: false }), { status: 200 }));
    });
    global.fetch = fetchMock;

    const view = await renderSettings();
    const dataTab = collectElements(view.container).find((el) => el.getAttribute("data-testid") === "settings-tab-data");
    if (!dataTab) throw new Error("Data tab not found");
    await clickElement(dataTab);

    // Arm then confirm failed reset.
    await clickElement(findButton(view.container, "Reset all data"));
    await clickElement(findButton(view.container, "Confirm reset"));

    expect(toastMock.error).toHaveBeenCalledWith("Database busy");
    expect(reloadSpy).not.toHaveBeenCalled();
    for (const k of ["job_finder_apps", "job_finder_profile", "huntflow_insights", "huntflow_storage_version"]) {
      expect(storageMap.get(k), k).toBe("keep-me");
    }

    // Subsequent successful reset clears the 4 keys and reloads.
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    );
    await clickElement(findButton(view.container, "Reset all data"));
    await clickElement(findButton(view.container, "Confirm reset"));

    expect(reloadSpy).toHaveBeenCalledTimes(1);
    for (const k of ["job_finder_apps", "job_finder_profile", "huntflow_insights", "huntflow_storage_version"]) {
      expect(storageMap.has(k), k).toBe(false);
    }

    await view.unmount();
  });
});
