import { describe, it, expect } from "vitest";
import { escapeHtml, renderMiniMarkdown } from "@/lib/md";

describe("renderMiniMarkdown", () => {
  it("escapes injected markup before rendering", () => {
    const out = renderMiniMarkdown('<script>alert("x")</script>');
    expect(out).not.toContain("<script>");
    expect(out).toContain("&lt;script&gt;");
  });

  it("renders bold, code, and links", () => {
    const out = renderMiniMarkdown("Rewrote **bullets** with `pdflatex` — see [docs](https://example.com/a).");
    expect(out).toContain("<strong>bullets</strong>");
    expect(out).toContain("<code>pdflatex</code>");
    expect(out).toContain('<a href="https://example.com/a"');
  });

  it("never links non-http protocols", () => {
    const out = renderMiniMarkdown("[x](javascript:alert(1))");
    expect(out).not.toContain("<a href");
    expect(out).toContain("[x](javascript:alert(1))");
  });

  it("renders dash lists as list items", () => {
    const out = renderMiniMarkdown("- one\n- two");
    expect(out).toContain("<ul>");
    expect(out).toContain("<li>one</li>");
    expect(out).toContain("<li>two</li>");
  });

  it("keeps plain paragraphs readable", () => {
    const out = renderMiniMarkdown("Hello\n\nWorld");
    expect(out).toBe("<p>Hello</p>\n<p>World</p>");
  });
});
