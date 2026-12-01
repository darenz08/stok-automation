import { expect, it } from "vitest";
import { getSupportHref } from "../../apps/web/src/lib/support-link";

it("opens HTTP and HTTPS support links", () => {
  for (const url of ["http://example.org/guide", "https://example.org/guide"]) {
    expect(getSupportHref(url)).toBe(url);
  }
});

it("keeps instructions and unsafe or incomplete links as plain text", () => {
  for (const text of ["Buka menu Aktivasi", "javascript:alert(1)", "https://", "https://user:pass@example.org"]) {
    expect(getSupportHref(text)).toBeUndefined();
  }
});
