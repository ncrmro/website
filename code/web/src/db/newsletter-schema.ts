// Canonical shared Cloudflare D1 Drizzle schema for `newsletter_subscribers`.
// Source of truth: ncrmro/foundry/templates/newsletter/newsletter-schema.ts
// Aligned with ncrmro/data-lake/docs/crm-standard.md (zero-PII D1 aggregate contract).
import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const NEWSLETTER_SCHEMA_VERSION = "foundry.newsletter-d1.v1" as const;

export const newsletterSubscribers = sqliteTable(
	"newsletter_subscribers",
	{
		id: text("id").primaryKey(),
		email: text("email").notNull().unique(),
		segment: text("segment").notNull().default("newsletter"),
		surface: text("surface").notNull().default("site"),
		utmSource: text("utm_source"),
		utmMedium: text("utm_medium"),
		utmCampaign: text("utm_campaign"),
		utmContent: text("utm_content"),
		releaseId: text("release_id"),
		consent: integer("consent").notNull().default(1),
		unsubscribedAt: text("unsubscribed_at"),
		createdAt: text("created_at")
			.notNull()
			.default(sql`(strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`),
		updatedAt: text("updated_at")
			.notNull()
			.default(sql`(strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`),
	},
	(table) => ({
		createdAtIdx: index("idx_newsletter_subscribers_created_at").on(table.createdAt),
		segmentSurfaceIdx: index("idx_newsletter_subscribers_segment_surface").on(
			table.segment,
			table.surface,
		),
		utmCampaignIdx: index("idx_newsletter_subscribers_utm_campaign").on(
			table.utmCampaign,
		),
	}),
);

export type NewsletterSubscriber = typeof newsletterSubscribers.$inferSelect;
export type NewNewsletterSubscriber = typeof newsletterSubscribers.$inferInsert;
