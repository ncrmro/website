export type ResearchStatus = 'working-paper' | 'preprint' | 'concluded';

export interface ResearchAuthor {
	name: string;
	role: string;
	affiliation?: string;
	credit?: string[];
}

export interface ResearchAiAssistance {
	agent: string;
	model: string;
	role: string;
	notes?: string;
}

export interface ResearchAmendment {
	date: Date;
	version?: string;
	summary: string;
	supersedes?: string;
	commit_sha?: string;
	source_ref?: string;
}

export interface CitationPaperInput {
	slug: string;
	title: string;
	rq_id: string;
	status: ResearchStatus;
	publish_date: Date;
	updated_date?: Date;
	authors: ResearchAuthor[];
}

export const SITE_ORIGIN = 'https://ncrmro.com';

const STATUS_META: Record<ResearchStatus, { label: string; bibNote: string; badgeClass: string }> = {
	'working-paper': {
		label: 'Working Paper',
		bibNote: 'Working Paper',
		badgeClass:
			'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-200',
	},
	preprint: {
		label: 'Preprint',
		bibNote: 'Preprint',
		badgeClass:
			'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-700/70 dark:bg-sky-950/50 dark:text-sky-200',
	},
	concluded: {
		label: 'Concluded',
		bibNote: 'Research Report',
		badgeClass:
			'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700/70 dark:bg-emerald-950/50 dark:text-emerald-200',
	},
};

export function statusMeta(status: ResearchStatus) {
	return STATUS_META[status];
}

export function canonicalPaperUrl(slug: string): string {
	return `${SITE_ORIGIN}/research/${encodeURIComponent(slug)}`;
}

export function abstractExcerpt(abstract: string, maxLength = 240): string {
	const normalized = abstract.replace(/\s+/g, ' ').trim();
	if (normalized.length <= maxLength) return normalized;
	const sliced = normalized.slice(0, maxLength);
	const boundary = sliced.lastIndexOf(' ');
	return `${(boundary > 80 ? sliced.slice(0, boundary) : sliced).trim()}…`;
}

export function summarizeAiAssistance(entries: ResearchAiAssistance[]): string {
	if (!entries.length) return '';
	return entries
		.map((entry) => (entry.model ? `${entry.agent} (${entry.model})` : entry.agent))
		.join(', ');
}

function splitName(fullName: string): { first: string; last: string } {
	const parts = fullName.trim().split(/\s+/);
	if (parts.length <= 1) return { first: '', last: parts[0] ?? 'Unknown' };
	return {
		first: parts.slice(0, -1).join(' '),
		last: parts[parts.length - 1],
	};
}

function formatBibtexAuthor(name: string): string {
	const { first, last } = splitName(name);
	return first ? `${last}, ${first}` : last;
}

function formatInitials(first: string): string {
	return first
		.split(/\s+/)
		.map((part) => `${part[0]?.toUpperCase() ?? ''}.`)
		.join(' ');
}

function formatIeeeAuthor(name: string): string {
	const { first, last } = splitName(name);
	return first ? `${formatInitials(first)} ${last}` : last;
}

function formatApaAuthor(name: string): string {
	const { first, last } = splitName(name);
	return first ? `${last}, ${formatInitials(first)}` : last;
}

function makeCiteKey(paper: CitationPaperInput): string {
	const primaryLast = splitName(paper.authors[0]?.name ?? 'romero')
		.last.toLowerCase()
		.replace(/[^a-z0-9]/g, '');
	const year = paper.publish_date.getUTCFullYear();
	const slugToken =
		paper.slug
			.toLowerCase()
			.split(/[^a-z0-9]+/)
			.find((token) => token.length > 2) ?? 'paper';
	return `${primaryLast}${year}${slugToken}`;
}

const BIBTEX_MONTHS = [
	'jan',
	'feb',
	'mar',
	'apr',
	'may',
	'jun',
	'jul',
	'aug',
	'sep',
	'oct',
	'nov',
	'dec',
];

const SHORT_MONTHS = [
	'Jan.',
	'Feb.',
	'Mar.',
	'Apr.',
	'May',
	'Jun.',
	'Jul.',
	'Aug.',
	'Sep.',
	'Oct.',
	'Nov.',
	'Dec.',
];

const LONG_MONTHS = [
	'January',
	'February',
	'March',
	'April',
	'May',
	'June',
	'July',
	'August',
	'September',
	'October',
	'November',
	'December',
];

export function latestAmendmentDate(
	publishDate: Date,
	updatedDate?: Date,
	amendments: ResearchAmendment[] = [],
): Date | undefined {
	let latest: Date | undefined = updatedDate;
	for (const entry of amendments) {
		if (!latest || entry.date.valueOf() > latest.valueOf()) {
			latest = entry.date;
		}
	}
	if (latest && latest.valueOf() > publishDate.valueOf()) {
		return latest;
	}
	return undefined;
}

export function formatBibtex(paper: CitationPaperInput): string {
	const key = makeCiteKey(paper);
	const authors = paper.authors.map((a) => formatBibtexAuthor(a.name)).join(' and ');
	const year = paper.publish_date.getUTCFullYear();
	const month = BIBTEX_MONTHS[paper.publish_date.getUTCMonth()];
	const url = canonicalPaperUrl(paper.slug);
	const amended =
		paper.updated_date && paper.updated_date.valueOf() > paper.publish_date.valueOf()
			? `, amended ${SHORT_MONTHS[paper.updated_date.getUTCMonth()]} ${paper.updated_date.getUTCFullYear()}`
			: '';
	const note = `${STATUS_META[paper.status].bibNote}, ${paper.rq_id}${amended}`;
	return [
		`@techreport{${key},`,
		`  author      = {${authors}},`,
		`  title       = {{${paper.title}}},`,
		`  institution = {ncrmro.com},`,
		`  number      = {${paper.rq_id}},`,
		`  year        = {${year}},`,
		`  month       = ${month},`,
		`  url         = {${url}},`,
		`  note        = {${note}}`,
		`}`,
	].join('\n');
}

export function formatIeeeCitation(paper: CitationPaperInput): string {
	const formatted = paper.authors.map((a) => formatIeeeAuthor(a.name));
	const authorStr =
		formatted.length <= 1
			? formatted[0] ?? ''
			: `${formatted.slice(0, -1).join(', ')} and ${formatted[formatted.length - 1]}`;
	const month = SHORT_MONTHS[paper.publish_date.getUTCMonth()];
	const year = paper.publish_date.getUTCFullYear();
	const amended =
		paper.updated_date && paper.updated_date.valueOf() > paper.publish_date.valueOf()
			? ` (amended ${SHORT_MONTHS[paper.updated_date.getUTCMonth()]} ${paper.updated_date.getUTCFullYear()})`
			: '';
	const url = canonicalPaperUrl(paper.slug);
	return `${authorStr}, "${paper.title}," ${STATUS_META[paper.status].bibNote}, ${paper.rq_id}, ncrmro.com, ${month} ${year}${amended}. [Online]. Available: ${url}`;
}

export function formatApaCitation(paper: CitationPaperInput): string {
	const formatted = paper.authors.map((a) => formatApaAuthor(a.name));
	const authorStr =
		formatted.length <= 1
			? formatted[0] ?? ''
			: `${formatted.slice(0, -1).join(', ')}, & ${formatted[formatted.length - 1]}`;
	const year = paper.publish_date.getUTCFullYear();
	const month = LONG_MONTHS[paper.publish_date.getUTCMonth()];
	const day = paper.publish_date.getUTCDate();
	const amended =
		paper.updated_date && paper.updated_date.valueOf() > paper.publish_date.valueOf()
			? `, amended ${LONG_MONTHS[paper.updated_date.getUTCMonth()]} ${paper.updated_date.getUTCDate()}, ${paper.updated_date.getUTCFullYear()}`
			: '';
	const url = canonicalPaperUrl(paper.slug);
	return `${authorStr} (${year}, ${month} ${day}). ${paper.title} (${STATUS_META[paper.status].bibNote} ${paper.rq_id}${amended}). ncrmro.com. ${url}`;
}
