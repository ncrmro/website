import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { projects } from "../src/data/projects.ts";
import {
	buildDiscoveryRegistry,
	buildJsonLd,
	buildRssFeedItems,
	buildVersionPayload,
	canonicalizePath,
	canonicalizeSiteUrl,
	isNoindexPath,
	isNonProductionHost,
	NOINDEX_ROBOTS_VALUE,
	renderIndexJson,
	renderLlmsTxt,
	renderSitemapIndexXml,
	renderSitemapXml,
	serializeJsonLd,
	shouldSendNoindexHeader,
} from "../src/lib/discovery.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ISO_8601_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const samplePosts = [
	{
		slug: "bootstrapping-nixos-secrets-before-first-boot",
		title: "Bootstrapping NixOS Secrets & Keys Before First Boot",
		description: "Provisioning TPM2 and YubiKey encrypted NixOS hosts.",
		publishDate: new Date("2026-01-10T12:00:00Z"),
		tags: ["tech"],
	},
	{
		slug: "kilimanjaro-field-notes",
		title: "Kilimanjaro Field Notes",
		description: "Trekking notes from Tanzania.",
		publishDate: new Date("2025-07-15T08:00:00Z"),
		updatedDate: new Date("2026-02-01T00:00:00Z"),
		tags: ["travel"],
	},
];

const sampleResearch = [
	{
		slug: "budget-aware-agent-orchestration",
		title: "Budget-Aware Agent Orchestration",
		description: "Kueue priority admission and ATIF trajectory accounting.",
		rqId: "RQ-0100 / RQ-0124",
		status: "working-paper",
		publishDate: new Date("2026-02-06T00:00:00Z"),
		updatedDate: new Date("2026-12-26T00:00:00Z"),
		tags: ["agent-orchestration", "atif"],
	},
	{
		slug: "openfoam-cfd-enclosure-fans",
		title: "Automated Headless OpenFOAM CFD",
		description: "Container-native CFD verification loop for 3D-printed enclosures.",
		rqId: "RQ-0201",
		status: "working-paper",
		publishDate: new Date("2026-12-24T00:00:00Z"),
		tags: ["cfd", "hardware"],
	},
];

describe("single-source discovery registry (USC-0028)", () => {
	test("collects canonical URLs with real ISO-8601 lastmod dates and zero drift across outputs", () => {
		const registry = buildDiscoveryRegistry({
			posts: samplePosts,
			research: sampleResearch,
			projects,
			includePostsRoutes: true,
			includeTripsRoute: true,
			tripsLastmod: "2026-11-20T00:00:00Z",
		});

		assert.equal(registry.site, "https://ncrmro.com");
		assert.equal(registry.updatedAt, "2026-12-26T00:00:00.000Z");

		const paths = registry.entries.map((e) => e.path);
		assert.equal(new Set(paths).size, paths.length, "paths must be deduplicated");
		for (const requiredPath of [
			"/",
			"/about/",
			"/resume/",
			"/posts/",
			"/posts/food/",
			"/posts/tech/",
			"/posts/travel/",
			"/research/",
			"/projects/",
			"/projects/chronograph/",
			"/projects/keystone/",
			"/trips/",
			"/posts/bootstrapping-nixos-secrets-before-first-boot/",
			"/research/budget-aware-agent-orchestration/",
		]) {
			assert.ok(paths.includes(requiredPath), `missing expected path ${requiredPath}`);
		}

		for (const entry of registry.entries) {
			assert.match(entry.lastmod, ISO_8601_RE, `invalid lastmod on ${entry.path}`);
			assert.equal(entry.url, `https://ncrmro.com${entry.path}`);
		}

		// Sitemap XML includes every entry with valid ISO-8601 <lastmod>
		const sitemapXml = renderSitemapXml(registry);
		assert.ok(sitemapXml.startsWith('<?xml version="1.0" encoding="UTF-8"?><urlset '));
		const urlMatches = [...sitemapXml.matchAll(/<url><loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod><\/url>/g)];
		assert.equal(urlMatches.length, registry.entries.length);
		for (const [, loc, lastmod] of urlMatches) {
			assert.ok(loc.startsWith("https://ncrmro.com/"));
			assert.match(lastmod, ISO_8601_RE);
		}
		assert.ok(
			sitemapXml.includes(
				"<loc>https://ncrmro.com/research/budget-aware-agent-orchestration/</loc><lastmod>2026-12-26T00:00:00.000Z</lastmod>",
			),
		);

		// Sitemap index references sitemap-0.xml with latest lastmod
		const indexXml = renderSitemapIndexXml(registry);
		assert.ok(indexXml.includes("<sitemapindex "));
		assert.ok(indexXml.includes("<loc>https://ncrmro.com/sitemap-0.xml</loc>"));
		assert.ok(indexXml.includes(`<lastmod>${registry.updatedAt}</lastmod>`));

		// llms.txt references every canonical URL from the same registry
		const llmsTxt = renderLlmsTxt(registry);
		assert.ok(llmsTxt.includes("# Nicholas Romero (ncrmro.com)"));
		for (const entry of registry.entries) {
			assert.ok(llmsTxt.includes(`(${entry.url})`), `llms.txt missing ${entry.url}`);
		}
		assert.ok(llmsTxt.includes("https://ncrmro.com/sitemap.xml"));
		assert.ok(llmsTxt.includes("https://ncrmro.com/index.json"));
		assert.ok(llmsTxt.includes("https://ncrmro.com/onto.json"));
		assert.ok(llmsTxt.includes("https://ncrmro.com/version.json"));

		// index.json mirrors every canonical URL and lastmod
		const indexJson = renderIndexJson(registry);
		assert.equal(indexJson.schema, "foundry.site-index.v1");
		assert.equal(indexJson.count, registry.entries.length);
		assert.deepEqual(
			indexJson.items.map((item) => item.url),
			registry.entries.map((entry) => entry.url),
		);
		const researchItem = indexJson.items.find((item) => item.path === "/research/budget-aware-agent-orchestration/");
		assert.equal(researchItem?.rq_id, "RQ-0100 / RQ-0124");
		assert.equal(researchItem?.markdown_url, "https://ncrmro.com/research/budget-aware-agent-orchestration.md");

		// RSS feed merges posts + research papers newest first
		const rssItems = buildRssFeedItems(registry);
		assert.equal(rssItems.length, samplePosts.length + sampleResearch.length);
		assert.equal(rssItems[0].link, "/research/openfoam-cfd-enclosure-fans/");
		assert.equal(rssItems[1].link, "/research/budget-aware-agent-orchestration/");
		assert.equal(rssItems[2].link, "/posts/bootstrapping-nixos-secrets-before-first-boot/");
		assert.equal(rssItems[3].link, "/posts/kilimanjaro-field-notes/");
	});

	test("includes active /lab/<slug>/ apps in dynamic sitemap.xml, llms.txt, and index.json with strict XML 1.0 compliance", () => {
		const registry = buildDiscoveryRegistry({
			posts: [
				{
					slug: "rock&roll",
					title: "Rock & Roll <Live>",
					description: "Special XML chars",
					publishDate: new Date("2026-12-28T00:00:00Z"),
					tags: ["tech"],
				},
			],
			research: sampleResearch,
			projects,
			labApps: [
				{
					slug: "photo-trips",
					title: "Trip Explorer",
					description: "Offline-first photo corpus clustering & maps",
					lastmod: "2026-12-29T15:30:00Z",
				},
				{
					slug: "workshop-studio",
					title: "Workshop Studio",
					lastmod: "2026-12-29T18:45:00Z",
				},
				{
					// Reserved private lab slug must never enter public sitemap
					slug: "aiaa",
					title: "AIAA Private",
					lastmod: "2026-12-29T19:00:00Z",
				},
				{
					slug: "autonomous-spacecraft-recovery",
					title: "Private research edition",
					lastmod: "2026-12-29T19:00:00Z",
				},
			],
			includePostsRoutes: true,
		});

		assert.equal(registry.updatedAt, "2026-12-29T18:45:00.000Z");
		const paths = registry.entries.map((e) => e.path);
		assert.ok(paths.includes("/lab/photo-trips/"));
		assert.ok(paths.includes("/lab/workshop-studio/"));
		assert.ok(!paths.includes("/lab/aiaa/"));
		assert.ok(!paths.includes("/lab/autonomous-spacecraft-recovery/"));

		// Inject a synthetic cross-origin entry to verify renderSitemapXml strictly enforces same-origin <loc>
		const pollutedRegistry = {
			...registry,
			entries: [
				...registry.entries,
				{
					path: "/evil/",
					url: "https://evil.example.com/evil/",
					title: "Evil",
					description: "Cross-origin",
					section: "core",
					lastmod: "2026-12-29T00:00:00.000Z",
				},
			],
		};

		const sitemapXml = renderSitemapXml(pollutedRegistry);
		assert.ok(sitemapXml.includes("<loc>https://ncrmro.com/lab/photo-trips/</loc><lastmod>2026-12-29T15:30:00.000Z</lastmod>"));
		assert.ok(sitemapXml.includes("<loc>https://ncrmro.com/lab/workshop-studio/</loc><lastmod>2026-12-29T18:45:00.000Z</lastmod>"));
		assert.ok(!sitemapXml.includes("evil.example.com"), "cross-origin <loc> must be excluded");
		// No bare unescaped ampersands anywhere in XML 1.0 output
		assert.doesNotMatch(sitemapXml, /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/);

		const llmsTxt = renderLlmsTxt(registry);
		assert.ok(llmsTxt.includes("## Lab Apps"));
		assert.ok(llmsTxt.includes("https://ncrmro.com/lab/photo-trips/"));
		assert.ok(llmsTxt.includes("https://ncrmro.com/lab/workshop-studio/"));

		const indexJson = renderIndexJson(registry);
		const labItems = indexJson.items.filter((i) => i.section === "lab");
		assert.deepEqual(
			labItems.map((i) => i.path),
			["/lab/photo-trips/", "/lab/workshop-studio/"],
		);
	});

	test("omits post-backed routes cleanly in preview mode without SERVICE_TOKEN", () => {
		const registry = buildDiscoveryRegistry({
			posts: [],
			research: sampleResearch,
			projects,
			includePostsRoutes: false,
			includeTripsRoute: false,
		});
		const paths = registry.entries.map((e) => e.path);
		assert.ok(!paths.includes("/"));
		assert.ok(!paths.includes("/posts/"));
		assert.ok(!paths.includes("/trips/"));
		assert.ok(paths.includes("/about/"));
		assert.ok(paths.includes("/resume/"));
		assert.ok(paths.includes("/research/"));
		assert.ok(paths.includes("/research/openfoam-cfd-enclosure-fans/"));
		assert.ok(paths.includes("/projects/"));
		assert.ok(paths.includes("/projects/chronograph/"));
	});
});

describe("version.json, canonical URLs, JSON-LD, and robots guardrails", () => {
	test("buildVersionPayload prefers runtime env and falls back to build metadata", () => {
		const fromBuild = buildVersionPayload(
			{},
			{
				releaseId: "abc1234",
				commitSha: "abc1234567890",
				deployedAt: "2026-12-26T20:00:00Z",
			},
		);
		assert.deepEqual(fromBuild, {
			site: "https://ncrmro.com",
			release_id: "abc1234",
			commit_sha: "abc1234567890",
			deployed_at: "2026-12-26T20:00:00.000Z",
		});

		const fromRuntime = buildVersionPayload(
			{
				RELEASE_ID: "rel-2026-12-26",
				COMMIT_SHA: "deadbeef",
				DEPLOYED_AT: "2026-12-27T01:02:03Z",
			},
			{
				releaseId: "fallback",
				commitSha: "fallback",
				deployedAt: "2026-01-01T00:00:00Z",
			},
		);
		assert.equal(fromRuntime.site, "https://ncrmro.com");
		assert.equal(fromRuntime.release_id, "rel-2026-12-26");
		assert.equal(fromRuntime.commit_sha, "deadbeef");
		assert.equal(fromRuntime.deployed_at, "2026-12-27T01:02:03.000Z");

		const fromCfMetadata = buildVersionPayload({
			CF_VERSION_METADATA: {
				id: "cf-ver-99",
				timestamp: "2026-12-27T02:00:00Z",
			},
		});
		assert.equal(fromCfMetadata.release_id, "cf-ver-99");
		assert.equal(fromCfMetadata.deployed_at, "2026-12-27T02:00:00.000Z");
	});

	test("canonicalizePath and canonicalizeSiteUrl normalize trailing slashes consistently", () => {
		assert.equal(canonicalizePath("/"), "/");
		assert.equal(canonicalizePath("/about"), "/about/");
		assert.equal(canonicalizePath("/about/"), "/about/");
		assert.equal(canonicalizePath("/sitemap.xml"), "/sitemap.xml");
		assert.equal(canonicalizeSiteUrl("/research/openfoam-cfd-enclosure-fans"), "https://ncrmro.com/research/openfoam-cfd-enclosure-fans/");
	});

	test("buildJsonLd emits valid WebSite, Article, and WebPage payloads with safe serialization", () => {
		const home = buildJsonLd({
			title: "Home",
			description: "Personal site",
			canonicalUrl: "https://ncrmro.com/",
			pathname: "/",
		});
		assert.equal(home["@type"], "WebSite");
		assert.equal(home.url, "https://ncrmro.com/");

		const article = buildJsonLd({
			title: "Test <script> Paper",
			description: "Desc",
			canonicalUrl: "https://ncrmro.com/research/test/",
			pathname: "/research/test/",
			type: "article",
			imageUrl: "https://ncrmro.com/android-chrome-512x512.png",
			publishedTime: "2026-12-24T00:00:00.000Z",
			modifiedTime: "2026-12-26T00:00:00.000Z",
		});
		assert.equal(article["@type"], "Article");
		assert.equal(article.datePublished, "2026-12-24T00:00:00.000Z");
		assert.equal(article.dateModified, "2026-12-26T00:00:00.000Z");
		const serialized = serializeJsonLd(article);
		assert.ok(!serialized.includes("<script>"));
		assert.equal(JSON.parse(serialized).headline, "Test <script> Paper");

		const page = buildJsonLd({
			title: "About",
			description: "About Nicholas Romero",
			canonicalUrl: "https://ncrmro.com/about/",
			pathname: "/about/",
		});
		assert.equal(page["@type"], "WebPage");
	});

	test("enforces noindex paths and non-production hosts for X-Robots-Tag", () => {
		assert.equal(NOINDEX_ROBOTS_VALUE, "noindex, nofollow");
		for (const privatePath of [
			"/admin",
			"/admin/posts/new",
			"/connect/login",
			"/lab",
			"/lab/",
			"/lab/aiaa",
			"/lab/autonomous-spacecraft-recovery/",
			"/lab/autonomous-spacecraft-recovery/slides/assets/deck.js",
			"/lab/preview/rq-0001/abc",
			"/lab/movement/",
			"/web/lab",
			"/drafts/preview",
			"/api/subscribe",
			"/mcp",
		]) {
			assert.equal(isNoindexPath(privatePath), true, privatePath);
			assert.equal(shouldSendNoindexHeader(privatePath, "ncrmro.com"), true, privatePath);
		}
		for (const publicPath of [
			"/",
			"/about/",
			"/resume/",
			"/posts/foo/",
			"/research/bar/",
			"/projects/",
			"/lab/photo-trips/",
			"/lab/workshop-studio/",
		]) {
			assert.equal(isNoindexPath(publicPath), false, publicPath);
			assert.equal(shouldSendNoindexHeader(publicPath, "ncrmro.com"), false, publicPath);
			assert.equal(shouldSendNoindexHeader(publicPath, "www.ncrmro.com"), false, publicPath);
			assert.equal(shouldSendNoindexHeader(publicPath, "127.0.0.1"), false, publicPath);
		}

		assert.equal(isNonProductionHost("ncrmro-website.ncrmro.workers.dev"), true);
		assert.equal(isNonProductionHost("pr-42-ncrmro-website.ncrmro.workers.dev"), true);
		assert.equal(isNonProductionHost("preview.ncrmro.com"), true);
		assert.equal(isNonProductionHost("ncrmro.com"), false);
		assert.equal(isNonProductionHost("www.ncrmro.com"), false);
		assert.equal(shouldSendNoindexHeader("/about/", "ncrmro-website.ncrmro.workers.dev"), true);
	});

	test("public/robots.txt keeps noindex routes crawlable and declares single canonical sitemap.xml", () => {
		const robotsPath = path.resolve(__dirname, "../public/robots.txt");
		const text = fs.readFileSync(robotsPath, "utf8");
		assert.ok(text.includes("Allow: /"));
		for (const privatePath of ["/drafts/", "/admin/", "/connect/", "/lab/", "/api/"]) {
			assert.ok(
				!text.includes(`Disallow: ${privatePath}`),
				`robots.txt should not Disallow ${privatePath} so crawlers can observe X-Robots-Tag: noindex`,
			);
			assert.equal(shouldSendNoindexHeader(privatePath, "ncrmro.com"), true);
		}
		const sitemapLines = text
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter((line) => /^Sitemap:/i.test(line));
		assert.deepEqual(sitemapLines, ["Sitemap: https://ncrmro.com/sitemap.xml"]);
	});
});
