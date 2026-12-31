import assert from "node:assert/strict";
import test from "node:test";
import { handleLabBundleRequest } from "../src/lib/lab-bundles.ts";
import {
  injectAdminOverlayHtml,
  renderAdminOverlayScript,
  resolveAdminOverlayConfig,
} from "../src/lib/resident-overlay.ts";

const PROD_ENV = {
  RESIDENT_OVERLAY_LOADER_URL: "https://lineage.ncrmro.com/ks/overlay/resident-overlay-loader.js",
  RESIDENT_OVERLAY_API_BASE: "https://lineage.ncrmro.com",
};

test("resident overlay stays completely disabled for public and non-admin visitors", () => {
  assert.equal(resolveAdminOverlayConfig({ isAdmin: false, pathname: "/", env: PROD_ENV }), null);
  assert.equal(resolveAdminOverlayConfig({ isAdmin: false, pathname: "/posts/demo", env: PROD_ENV }), null);
  assert.equal(resolveAdminOverlayConfig({ isAdmin: false, pathname: "/admin", env: PROD_ENV }), null);
});

test("resident overlay renders only for authenticated admin outside /connect/*", () => {
  const cfg = resolveAdminOverlayConfig({ isAdmin: true, pathname: "/posts/demo", env: PROD_ENV });
  assert.deepEqual(cfg, {
    loaderUrl: "https://lineage.ncrmro.com/ks/overlay/resident-overlay-loader.js",
    apiBase: "https://lineage.ncrmro.com",
    mode: "always",
  });

  assert.equal(resolveAdminOverlayConfig({ isAdmin: true, pathname: "/connect/login", env: PROD_ENV }), null);
  assert.equal(resolveAdminOverlayConfig({ isAdmin: true, pathname: "/connect", env: PROD_ENV }), null);
});

test("resident overlay fails closed when loader URL is missing or non-https", () => {
  assert.equal(resolveAdminOverlayConfig({ isAdmin: true, pathname: "/", env: {} }), null);
  assert.equal(
    resolveAdminOverlayConfig({
      isAdmin: true,
      pathname: "/",
      env: { RESIDENT_OVERLAY_LOADER_URL: "javascript:alert(1)" },
    }),
    null,
  );
  assert.equal(
    resolveAdminOverlayConfig({
      isAdmin: true,
      pathname: "/",
      env: { RESIDENT_OVERLAY_LOADER_URL: "http://insecure.example/overlay.js" },
    }),
    null,
  );
});

test("injectAdminOverlayHtml injects script tag cleanly and is idempotent", () => {
  const cfg = resolveAdminOverlayConfig({ isAdmin: true, pathname: "/lab/trip-fotos/", env: PROD_ENV });
  assert.ok(cfg);
  const tag = renderAdminOverlayScript(cfg);
  assert.match(tag, /data-ks-resident-overlay="true"/);
  assert.match(tag, /src="https:\/\/lineage\.ncrmro\.com\/ks\/overlay\/resident-overlay-loader\.js"/);

  const injected = injectAdminOverlayHtml("<!doctype html><html><head><title>App</title></head><body>Hi</body></html>", cfg);
  assert.match(injected, /resident-overlay-loader\.js.*<\/head>/);
  assert.equal(injectAdminOverlayHtml(injected, cfg), injected);
});

test("lab bundle proxy injects resident overlay only for authenticated admins with private no-store cache", async () => {
  const store = {
    kind: "r2",
    async get(key) {
      if (key !== "lab/demo/index.html") return null;
      return {
        body: "<!doctype html><html><head><title>Demo</title></head><body>Hello</body></html>",
        contentType: "text/html; charset=utf-8",
        etag: '"abc"',
        size: 76,
      };
    },
  };

  const publicRes = await handleLabBundleRequest({
    request: new Request("https://ncrmro.com/lab/demo/"),
    slug: "demo",
    rawPath: "",
    store,
    adminOverlay: null,
  });
  assert.equal(publicRes.status, 200);
  assert.equal(publicRes.headers.get("cache-control"), "public, max-age=0, must-revalidate");
  assert.doesNotMatch(await publicRes.text(), /resident-overlay-loader/);

  const cfg = resolveAdminOverlayConfig({ isAdmin: true, pathname: "/lab/demo/", env: PROD_ENV });
  const adminRes = await handleLabBundleRequest({
    request: new Request("https://ncrmro.com/lab/demo/", { headers: { "if-none-match": '"abc"' } }),
    slug: "demo",
    rawPath: "",
    store,
    adminOverlay: cfg,
  });
  assert.equal(adminRes.status, 200);
  assert.equal(adminRes.headers.get("cache-control"), "private, no-store");
  assert.equal(adminRes.headers.get("vary"), "Cookie");
  assert.match(await adminRes.text(), /resident-overlay-loader\.js/);
});
