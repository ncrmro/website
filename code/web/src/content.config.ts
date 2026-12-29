import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const jobs = defineCollection({
	loader: glob({ base: './src/content/jobs', pattern: '**/*.md' }),
	schema: z.object({
		title: z.string(),
		url: z.url().optional(),
		favicon: z.string().optional(),
		role: z.string(),
		type: z.string().optional(),
		start: z.string(),
		end: z.string().optional(),
		tech: z.string().optional(),
	}),
});

const authorSchema = z.object({
	name: z.string(),
	role: z.string(),
	affiliation: z.string().optional(),
	credit: z.array(z.string()).default([]),
});

const aiAssistanceSchema = z.object({
	agent: z.string(),
	model: z.string(),
	role: z.string(),
	notes: z.string().optional(),
});

const amendmentSchema = z.object({
	date: z.coerce.date(),
	version: z.string().optional(),
	summary: z.string(),
	supersedes: z.string().optional(),
	commit_sha: z.string().regex(/^[a-f0-9]{40}$/i).optional(),
	source_ref: z.string().optional(),
});

const research = defineCollection({
	loader: glob({ base: './src/content/research', pattern: '**/*.md' }),
	schema: z.object({
		title: z.string(),
		description: z.string(),
		abstract: z.string(),
		rq_id: z.string(),
		status: z.enum(['working-paper', 'preprint', 'concluded']),
		publish_date: z.coerce.date(),
		updated_date: z.coerce.date().optional(),
		published: z.boolean().default(true),
		tags: z.array(z.string()).default([]),
		pdf: z.string().optional(),
		lab_url: z.string().optional(),
		ro_bundle: z.string().optional(),
		repo_url: z.url().optional(),
		supersedes: z.string().optional(),
		data_boundary: z
			.enum(['sanitized-external-ok', 'upstream-ok', 'self-hosted-only', 'local-only'])
			.default('sanitized-external-ok'),
		history_mode: z
			.enum(['git+frontmatter', 'frontmatter-only', 'off'])
			.default('git+frontmatter'),
		source_revision: z.string().optional(),
		amendments: z.array(amendmentSchema).default([]),
		authors: z.array(authorSchema).min(1),
		ai_assistance: z.array(aiAssistanceSchema).default([]),
	}),
});

export const collections = { jobs, research };
