import { describe, expect, test } from 'bun:test';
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
		expect(canonicalPaperUrl(samplePaper.slug)).toBe(
			'https://ncrmro.com/research/spatiotemporal-activity-biometric-profiles',
		);
	});

	test('formats BibTeX crediting human lead researcher with RQ ID and canonical URL', () => {
		const bib = formatBibtex(samplePaper);
		expect(bib).toContain('@techreport{romero2026spatiotemporal,');
		expect(bib).toContain('author      = {Romero, Nicholas},');
		expect(bib).toContain('number      = {RQ-0046},');
		expect(bib).toContain('year        = {2026},');
		expect(bib).toContain('month       = dec,');
		expect(bib).toContain('url         = {https://ncrmro.com/research/spatiotemporal-activity-biometric-profiles},');
		expect(bib).toContain('note        = {Working Paper, RQ-0046}');
	});

	test('formats IEEE and APA citations with lead researcher and RQ identifier', () => {
		const ieee = formatIeeeCitation(samplePaper);
		expect(ieee).toContain('N. Romero, "Reconstructing Spatiotemporal Activity');
		expect(ieee).toContain('Working Paper, RQ-0046, ncrmro.com, Dec. 2026.');
		expect(ieee).toContain('https://ncrmro.com/research/spatiotemporal-activity-biometric-profiles');

		const apa = formatApaCitation(samplePaper);
		expect(apa).toContain('Romero, N. (2026, December 15).');
		expect(apa).toContain('(Working Paper RQ-0046). ncrmro.com.');
		expect(apa).toContain('https://ncrmro.com/research/spatiotemporal-activity-biometric-profiles');
	});

	test('summarizes AI assistance and status metadata cleanly', () => {
		expect(statusMeta('working-paper').label).toBe('Working Paper');
		expect(statusMeta('preprint').label).toBe('Preprint');
		expect(statusMeta('concluded').label).toBe('Concluded');
		expect(
			summarizeAiAssistance([
				{ agent: 'Antigravity / T3 Code', model: 'gemini-4-neon', role: 'Prototyping' },
			]),
		).toBe('Antigravity / T3 Code (gemini-4-neon)');
	});

	test('truncates long abstracts on word boundaries', () => {
		const short = abstractExcerpt('Short abstract.');
		expect(short).toBe('Short abstract.');
		const longText = 'word '.repeat(80);
		const excerpt = abstractExcerpt(longText, 120);
		expect(excerpt.length).toBeLessThanOrEqual(121);
		expect(excerpt.endsWith('…')).toBe(true);
	});
});
