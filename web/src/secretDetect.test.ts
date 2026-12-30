import { describe, expect, test } from "bun:test";
import { detectPastedSecrets, redactSecretsInText } from "./secretDetect";

describe("secretDetect", () => {
  test("detects API keys and redacts cleanly without overlap", () => {
    const fakeKey = "sk-ant-" + "AbCdEfGhIjKlMnOpQrStUvWxYz1234";
    const fakeGh = "ghp_" + "1234567890abcdefghijklmnop1234567890";
    const text = `Use ${fakeKey} and ${fakeGh} please`;
    const found = detectPastedSecrets(text);
    expect(found.length).toBe(2);
    expect(found[0].kind).toBe("Anthropic API key");
    expect(found[1].kind).toBe("GitHub token");
    const redacted = redactSecretsInText(text, found);
    expect(redacted).not.toContain(fakeKey);
    expect(redacted).not.toContain(fakeGh);
    expect(redacted).toContain("••••");
  });

  test("ignores normal code and prose", () => {
    expect(detectPastedSecrets("Update the theme settings and run deck run test.")).toEqual([]);
  });
});
