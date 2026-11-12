import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { escapeHtml, fromHeader, sendEmail } = await import("./email");

const message = { to: "a@b.com", subject: "s", text: "t", html: "<p>t</p>" };

describe("email", () => {
  it("escapes html", () => expect(escapeHtml(`<b>"x" & y</b>`)).toBe("&lt;b&gt;&quot;x&quot; &amp; y&lt;/b&gt;"));
  it("keeps the display name inside its quotes", () => {
    expect(fromHeader('Rancho "Relaxo" <x>\r\nBcc: z', "n@d.com")).toBe('"Rancho Relaxo xBcc: z" <n@d.com>');
  });
  it("does nothing without an API key", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const fetcher = vi.fn();
    expect(await sendEmail(message, "P", fetcher as never)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("posts to Resend and reports success", async () => {
    vi.stubEnv("RESEND_API_KEY", "k");
    const fetcher = vi.fn().mockResolvedValue({ ok: true });
    expect(await sendEmail(message, "P", fetcher as never)).toBe(true);
    expect(fetcher.mock.calls[0][0]).toBe("https://api.resend.com/emails");
  });
  it("returns false when Resend refuses or the network fails", async () => {
    vi.stubEnv("RESEND_API_KEY", "k");
    expect(await sendEmail(message, "P", vi.fn().mockResolvedValue({ ok: false, status: 422 }) as never)).toBe(false);
    expect(await sendEmail(message, "P", vi.fn().mockRejectedValue(new Error("x")) as never)).toBe(false);
  });
});
