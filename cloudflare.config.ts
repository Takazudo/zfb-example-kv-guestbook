import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./dist/_worker.js" with { type: "cf-worker" };

// Custom domains remain dashboard-managed during the verified hostname cutover.
export default defineConfig({
  worker: {
    name: "zfb-example-kv-guestbook",
    entrypoint,
    compatibilityDate: "2026-05-01",
    compatibilityFlags: ["nodejs_compat"],
    workersDev: true,
    previewUrls: true,
    env: { ASSETS: bindings.assets(), GUESTBOOK: bindings.kv({ id: "c9f6b0b214fd4b9d9137d0c31d781884" }) },
    assets: { notFoundHandling: "404-page", runWorkerFirst: ["/", "/api/*"] },
  },
});
