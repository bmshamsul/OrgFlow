/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * Content Security Policy of the served build (security-architecture.md). The web client is
 * same-origin with the API, loads nothing from third parties, and needs no inline script or style.
 * The meta tag cannot carry ``frame-ancestors``, so the same policy plus that directive is also sent
 * as a header by ``vite preview`` here and by nginx in production (docs/operations).
 */
const POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
];
const HEADER_POLICY = [...POLICY, "frame-ancestors 'none'"].join("; ");

const contentSecurityPolicy = (): Plugin => ({
  name: "orgflow-csp",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: { "http-equiv": "Content-Security-Policy", content: POLICY.join("; ") },
      injectTo: "head-prepend",
    },
  ],
});

const API = process.env.ORGFLOW_API_URL ?? "http://127.0.0.1:8000";

export default defineConfig({
  plugins: [react(), contentSecurityPolicy()],
  server: { proxy: { "/api": API } },
  preview: {
    proxy: { "/api": API },
    headers: {
      "Content-Security-Policy": HEADER_POLICY,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/test-setup.ts"],
  },
});
