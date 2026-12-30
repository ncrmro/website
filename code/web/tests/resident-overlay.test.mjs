import assert from "node:assert/strict";
import test from "node:test";
import { resolveAdminOverlayConfig } from "../src/lib/resident-overlay.ts";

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
