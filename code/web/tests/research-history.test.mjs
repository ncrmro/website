import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
	diffMarkdownSections,
	fetchGitFileAtRef,
	fetchGitFileCommits,
	isAllowedRevisionSha,
	isPubliclyDisclosableResearch,
	LEGACY_STATIC_RESEARCH_SLUGS,
	mergeHistoryWithAmendments,
	parseHistoricalMarkdownDocument,
	parseMarkdownSections,
} from '../src/lib/research-history.ts';
import { researchCreateSchema } from '../src/mcp/publish-core.ts';

const SHA_1 = '1111111111111111111111111111111111111111';
const SHA_2 = '2222222222222222222222222222222222222222';
const SHA_OTHER = '3333333333333333333333333333333333333333';

describe('research native Git history & AST section diff', () => {
	test('parseMarkdownSections ignores headings inside fenced code blocks', () => {
		const md = [
			'---',
			'title: Demo',
			'---',
			'## Answer',
			'Summary line.',
			'```md',
			'## Not A Real Heading',
			'```',
			'## Limitations',
			'Caveat.',
		].join('\n');
		const sections = parseMarkdownSections(md);
		assert.deepEqual(
			sections.map((s) => s.heading),
			['Answer', 'Limitations'],
		);
		assert.ok(sections[0].text.includes('## Not A Real Heading'));
	});

	test('diffMarkdownSections reports added, modified, and removed sections accurately', () => {
		const before = [
			'---',
			'title: Demo',
			'---',
			'## Answer',
			'Old accuracy: 57%.',
			'## Legacy Section',
			'Removed text.',
		].join('\n');
		const after = [
			'---',
			'title: Demo',
			'---',
			'## Answer',
			'New accuracy: 100%.',
			'## New Evidence',
			'EV-0223 passed 4/4 gates.',
		].join('\n');
		const diff = diffMarkdownSections(before, after, SHA_1, SHA_2);
		assert.equal(diff.changedSections, 3);
		assert.equal(diff.sections.find((s) => s.heading === 'Answer')?.status, 'modified');
		assert.equal(diff.sections.find((s) => s.heading === 'New Evidence')?.status, 'added');
		assert.equal(diff.sections.find((s) => s.heading === 'Legacy Section')?.status, 'removed');
		assert.ok(diff.totalAddedLines >= 2);
		assert.ok(diff.totalRemovedLines >= 2);
	});

	test('mergeHistoryWithAmendments joins Git commits and frontmatter amendments by SHA or date', () => {
		const commits = [
			{
				sha: SHA_2,
				date: '2026-12-27T18:00:00Z',
				author: 'Nicholas Romero',
				message: 'research(RQ-0226): v1.1 update',
				htmlUrl: `https://github.com/ncrmro/website/commit/${SHA_2}`,
			},
			{
				sha: SHA_1,
				date: '2026-12-26T12:00:00Z',
				author: 'Nicholas Romero',
				message: 'research(RQ-0226): initial publish',
				htmlUrl: `https://github.com/ncrmro/website/commit/${SHA_1}`,
			},
		];
		const amendments = [
			{
				date: new Date('2026-12-27T00:00:00Z'),
				version: 'v1.1',
				summary: 'Added EV-0222 and EV-0223 results.',
				commit_sha: SHA_2,
			},
			{
				date: new Date('2026-12-25T00:00:00Z'),
				version: 'v0.9',
				summary: 'Private pre-publication milestone.',
			},
		];
		const merged = mergeHistoryWithAmendments(commits, amendments, 'git+frontmatter');
		assert.equal(merged.length, 3);
		assert.equal(merged[0].sha, SHA_2);
		assert.equal(merged[0].version, 'v1.1');
		assert.equal(merged[0].source, 'git+frontmatter');
		assert.equal(merged[1].sha, SHA_1);
		assert.equal(merged[1].source, 'git');
		assert.equal(merged[2].version, 'v0.9');
		assert.equal(merged[2].source, 'frontmatter');

		assert.deepEqual(mergeHistoryWithAmendments(commits, amendments, 'off'), []);
		const fmOnly = mergeHistoryWithAmendments(commits, amendments, 'frontmatter-only');
		assert.equal(fmOnly.length, 2);
		assert.ok(fmOnly.every((e) => e.source === 'frontmatter'));
	});

	test('isAllowedRevisionSha enforces strict commit allowlist per paper', () => {
		const commits = [{ sha: SHA_1 }, { sha: SHA_2 }];
		assert.equal(isAllowedRevisionSha(SHA_1, commits), true);
		assert.equal(isAllowedRevisionSha(SHA_OTHER, commits), false);
		assert.equal(isAllowedRevisionSha('HEAD', commits), false);
		assert.equal(isAllowedRevisionSha('../secret', commits), false);
	});

	test('fetchGitFileCommits and fetchGitFileAtRef parse GitHub responses safely', async () => {
		const mockFetch = async (url) => {
			if (String(url).includes('/commits?')) {
				return new Response(
					JSON.stringify([
						{
							sha: SHA_2,
							html_url: `https://github.com/ncrmro/website/commit/${SHA_2}`,
							commit: {
								message: 'research: update\n\nLonger body',
								author: { name: 'Nicholas Romero', date: '2026-12-27T18:00:00Z' },
							},
						},
					]),
					{ status: 200 },
				);
			}
			const content = Buffer.from('---\ntitle: Demo\n---\n## Answer\nHello', 'utf8').toString('base64');
			return new Response(JSON.stringify({ type: 'file', encoding: 'base64', content }), { status: 200 });
		};
		const commits = await fetchGitFileCommits({
			owner: 'ncrmro',
			repo: 'website',
			path: 'content/research/demo.md',
			fetchImpl: mockFetch,
		});
		assert.equal(commits.length, 1);
		assert.equal(commits[0].message, 'research: update');

		const raw = await fetchGitFileAtRef({
			owner: 'ncrmro',
			repo: 'website',
			path: 'content/research/demo.md',
			ref: SHA_2,
			fetchImpl: mockFetch,
		});
		assert.ok(raw?.includes('## Answer\nHello'));
		assert.equal(
			await fetchGitFileAtRef({
				owner: 'ncrmro',
				repo: 'website',
				path: 'content/research/demo.md',
				ref: 'main',
				fetchImpl: mockFetch,
			}),
			null,
		);
	});

	test('researchCreateSchema enforces fail-closed N2K data_boundary and validates lab_url', () => {
		const base = {
			title: 'AST Section Masking',
			slug: 'ast-section-masking',
			description: 'Summary',
			abstract: 'Abstract text.',
			rq_id: 'RQ-0226',
			status: 'concluded',
			lab_url: '/lab/',
			authors: [{ name: 'Nicholas Romero', role: 'Lead Researcher' }],
			body: '## Answer\nVerified.',
		};
		assert.equal(researchCreateSchema.safeParse({ ...base, data_boundary: 'sanitized-external-ok', published: true }).success, true);
		assert.equal(researchCreateSchema.safeParse({ ...base, data_boundary: 'self-hosted-only', published: true }).success, false);
		assert.equal(researchCreateSchema.safeParse({ ...base, data_boundary: 'local-only', published: true }).success, false);
		assert.equal(researchCreateSchema.safeParse({ ...base, data_boundary: 'self-hosted-only', published: false }).success, false);
		assert.equal(researchCreateSchema.safeParse({ ...base }).success, false);
		assert.equal(researchCreateSchema.safeParse({ ...base, data_boundary: 'sanitized-external-ok', lab_url: 'javascript:alert(1)' }).success, false);
	});

	test('diffMarkdownSections distinguishes duplicate headings and Preamble vs Introduction', () => {
		const before = [
			'Preamble text.',
			'## Introduction',
			'Intro text.',
			'## Experiment A',
			'### Results',
			'Old A: 50%',
			'## Experiment B',
			'### Results',
			'B: 90%',
		].join('\n');
		const after = [
			'Preamble text.',
			'## Introduction',
			'Intro text.',
			'## Experiment A',
			'### Results',
			'New A: 95%',
			'## Experiment B',
			'### Results',
			'B: 90%',
		].join('\n');
		const diff = diffMarkdownSections(before, after, SHA_1, SHA_2);
		assert.equal(diff.changedSections, 1);
		assert.equal(diff.sections[0].heading, 'Experiment A / Results');
		assert.equal(diff.sections[0].status, 'modified');
	});

	test('isPubliclyDisclosableResearch and parseHistoricalMarkdownDocument fail closed on unclassified or malformed snapshots', () => {
		const hidden = parseHistoricalMarkdownDocument(
			'---\npublished: false\ndata_boundary: sanitized-external-ok\n---\nBody',
		);
		const local = parseHistoricalMarkdownDocument(
			'---\npublished: true\ndata_boundary: local-only\n---\nBody',
		);
		const missingBoundary = parseHistoricalMarkdownDocument('---\npublished: true\ntitle: Unclassified\n---\nBody');
		const nullBoundary = parseHistoricalMarkdownDocument('---\npublished: true\ndata_boundary: null\n---\nBody');
		const emptyBoundary = parseHistoricalMarkdownDocument('---\npublished: true\ndata_boundary: ""\n---\nBody');
		const publicDoc = parseHistoricalMarkdownDocument(
			'---\npublished: true\ndata_boundary: sanitized-external-ok\ntitle: "Safe"\n---\n## Answer\nOk',
		);
		// Duplicate YAML keys and missing frontmatter fail closed in strict parser
		const duplicateKey = parseHistoricalMarkdownDocument(
			'---\ndata_boundary: sanitized-external-ok\ndata_boundary: local-only\n---\nBody',
		);
		assert.equal(duplicateKey, null);
		assert.equal(parseHistoricalMarkdownDocument('No frontmatter at all'), null);

		assert.ok(hidden && local && missingBoundary && nullBoundary && emptyBoundary && publicDoc);
		assert.equal(isPubliclyDisclosableResearch(hidden.frontmatter), false);
		assert.equal(isPubliclyDisclosableResearch(local.frontmatter), false);
		assert.equal(isPubliclyDisclosableResearch(missingBoundary.frontmatter), false);
		assert.equal(isPubliclyDisclosableResearch(nullBoundary.frontmatter), false);
		assert.equal(isPubliclyDisclosableResearch(emptyBoundary.frontmatter), false);
		assert.equal(isPubliclyDisclosableResearch(publicDoc.frontmatter), true);
		assert.equal(publicDoc.frontmatter.title, 'Safe');

		// Explicit legacy static allowlist ONLY allows `undefined` boundary for enumerated legacy static slugs
		const legacySlug = [...LEGACY_STATIC_RESEARCH_SLUGS][0];
		assert.equal(isPubliclyDisclosableResearch(missingBoundary.frontmatter, { legacyStaticSlug: legacySlug }), true);
		assert.equal(isPubliclyDisclosableResearch(nullBoundary.frontmatter, { legacyStaticSlug: legacySlug }), false);
		assert.equal(isPubliclyDisclosableResearch(emptyBoundary.frontmatter, { legacyStaticSlug: legacySlug }), false);
		assert.equal(isPubliclyDisclosableResearch(local.frontmatter, { legacyStaticSlug: legacySlug }), false);
		assert.equal(isPubliclyDisclosableResearch(missingBoundary.frontmatter, { legacyStaticSlug: 'unknown-slug' }), false);
	});
});
