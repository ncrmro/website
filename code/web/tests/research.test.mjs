import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
	abstractExcerpt,
	canonicalPaperUrl,
	formatApaCitation,
	formatBibtex,
	formatIeeeCitation,
	statusMeta,
	summarizeAiAssistance,
} from '../src/lib/research.ts';

const samplePaper = {
	slug: 'spatiotemporal-activity-biometric-profiles',
	title: 'Reconstructing Spatiotemporal Activity & Biometric Profiles from Passive Multi-Modal Personal Data Lakes',
	rq_id: 'RQ-0046',
	status: 'working-paper',
	publish_date: new Date('2026-12-15T00:00:00Z'),
	authors: [
		{
			name: 'Nicholas Romero',
			role: 'Lead Researcher / Principal Investigator',
			affiliation: 'ncrmro.com',
			credit: ['Conceptualization', 'Methodology'],
		},
	],
};

describe('research citation and metadata helpers', () => {
	test('builds canonical ncrmro.com/research URL', () => {
		assert.equal(
			canonicalPaperUrl(samplePaper.slug),
			'https://ncrmro.com/research/spatiotemporal-activity-biometric-profiles',
		);
	});

	test('formats BibTeX crediting human lead researcher with RQ ID and canonical URL', () => {
		const bib = formatBibtex(samplePaper);
		assert.ok(bib.includes('@techreport{romero2026spatiotemporal,'));
		assert.ok(bib.includes('author      = {Romero, Nicholas},'));
		assert.ok(bib.includes('number      = {RQ-0046},'));
		assert.ok(bib.includes('year        = {2026},'));
		assert.ok(bib.includes('month       = dec,'));
		assert.ok(bib.includes('url         = {https://ncrmro.com/research/spatiotemporal-activity-biometric-profiles},'));
		assert.ok(bib.includes('note        = {Working Paper, RQ-0046}'));
	});

	test('formats IEEE and APA citations with lead researcher and RQ identifier', () => {
		const ieee = formatIeeeCitation(samplePaper);
		assert.ok(ieee.includes('N. Romero, "Reconstructing Spatiotemporal Activity'));
		assert.ok(ieee.includes('Working Paper, RQ-0046, ncrmro.com, Dec. 2026.'));
		assert.ok(ieee.includes('https://ncrmro.com/research/spatiotemporal-activity-biometric-profiles'));

		const apa = formatApaCitation(samplePaper);
		assert.ok(apa.includes('Romero, N. (2026, December 15).'));
		assert.ok(apa.includes('(Working Paper RQ-0046). ncrmro.com.'));
		assert.ok(apa.includes('https://ncrmro.com/research/spatiotemporal-activity-biometric-profiles'));
	});

	test('summarizes AI assistance and status metadata cleanly', () => {
		assert.equal(statusMeta('working-paper').label, 'Working Paper');
		assert.equal(statusMeta('preprint').label, 'Preprint');
		assert.equal(statusMeta('concluded').label, 'Concluded');
		assert.equal(
			summarizeAiAssistance([
				{ agent: 'Antigravity / T3 Code', model: 'gemini-4-neon', role: 'Prototyping' },
			]),
			'Antigravity / T3 Code (gemini-4-neon)',
		);
	});

	test('truncates long abstracts on word boundaries', () => {
		const short = abstractExcerpt('Short abstract.');
		assert.equal(short, 'Short abstract.');
		const longText = 'word '.repeat(80);
		const excerpt = abstractExcerpt(longText, 120);
		assert.ok(excerpt.length <= 121);
		assert.equal(excerpt.endsWith('…'), true);
	});
});
