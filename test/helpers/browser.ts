import { cleanup } from "@testing-library/react";
import { vi } from "vitest";

/**
 * Put the simulated browser back the way a fresh page load would find it:
 * nothing rendered, no stored locale or catalogs, no cookies, and a bare
 * <html> element. Call it after every test that renders.
 */
export function resetBrowser(): void {
  cleanup();
  window.localStorage.clear();
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  const html = document.documentElement;
  html.removeAttribute("lang");
  html.removeAttribute("dir");
  html.removeAttribute("data-i18n-font");
  vi.restoreAllMocks();
}

/** A promise that settles when the test says so. */
export function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
