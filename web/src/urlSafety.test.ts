import { describe, expect, test } from "bun:test";
import { isDuetOriginUrl, isLoopbackHost, safeCssColor } from "./urlSafety";

describe("urlSafety preview origin & CSS helpers", () => {
  test("isLoopbackHost recognizes localhost, 127.0.0.1, ::1, [::1], and *.localhost", () => {
    expect(isLoopbackHost("localhost")).toBe(true);
    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost("::1")).toBe(true);
    expect(isLoopbackHost("[::1]")).toBe(true);
    expect(isLoopbackHost("app.localhost")).toBe(true);
    expect(isLoopbackHost("example.com")).toBe(false);
  });

  test("isDuetOriginUrl matches loopback aliases on the same port and normalizes default ports", () => {
    const win = "http://127.0.0.1:4321/";
    expect(isDuetOriginUrl(new URL("http://localhost:4321/"), win, null)).toBe(true);
    expect(isDuetOriginUrl(new URL("http://[::1]:4321/api/health"), win, null)).toBe(true);
    expect(isDuetOriginUrl(new URL("http://127.0.0.1:4321/foo"), win, null)).toBe(true);
    // Different port on loopback is allowed (e.g. dev server)
    expect(isDuetOriginUrl(new URL("http://localhost:5173/"), win, null)).toBe(false);
    expect(isDuetOriginUrl(new URL("http://127.0.0.1:5173/"), win, null)).toBe(false);

    // Default port normalization (80 / 443)
    expect(isDuetOriginUrl(new URL("http://localhost:80/"), "http://127.0.0.1/", null)).toBe(true);
    expect(isDuetOriginUrl(new URL("https://[::1]:443/"), "https://localhost/", null)).toBe(true);
    expect(isDuetOriginUrl(new URL("https://duet.example.com:443/"), "https://duet.example.com/", null)).toBe(true);
    expect(isDuetOriginUrl(new URL("http://duet.example.com:80/"), "https://duet.example.com/", null)).toBe(false);

    // Also checks activeApiTarget URL
    expect(
      isDuetOriginUrl(new URL("http://localhost:7777/"), "http://127.0.0.1:4321/", "http://127.0.0.1:7777"),
    ).toBe(true);
    expect(
      isDuetOriginUrl(new URL("https://other.example.com/"), "https://duet.example.com/", "https://remote.example.com/m/abc"),
    ).toBe(false);
    expect(
      isDuetOriginUrl(new URL("https://remote.example.com:443/"), "https://duet.example.com/", "https://remote.example.com/m/abc"),
    ).toBe(true);
  });

  test("safeCssColor accepts safe color values and rejects CSS injection strings", () => {
    expect(safeCssColor("#38bdf8")).toBe("#38bdf8");
    expect(safeCssColor("rgb(10, 20, 30)")).toBe("rgb(10, 20, 30)");
    expect(safeCssColor("var(--accent)")).toBe("var(--accent)");
    expect(safeCssColor("#fff; background-image: url(https://evil.example/x)")).toBeNull();
    expect(safeCssColor("expression(alert(1))")).toBeNull();
  });
});
