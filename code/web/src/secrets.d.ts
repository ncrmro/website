interface Env {
 LOCAL_SEED_MODE?: string;
 SERVICE_TOKEN?: string;
 AUTH_SECRET?: string;
 AUTH_GOOGLE_ID?: string;
 AUTH_GOOGLE_SECRET?: string;
 NEWSLETTER_UNSUBSCRIBE_SECRET?: string;
 TURNSTILE_SITE_KEY?: string;
 TURNSTILE_SECRET_KEY?: string;
 POSTHOG_KEY?: string;
 POSTHOG_HOST?: string;
 LAB_BUNDLES?: R2Bucket;
 LAB_BUNDLES_PREFIX?: string;
 LAB_BUNDLES_S3_ENDPOINT?: string;
 LAB_BUNDLES_S3_BUCKET?: string;
 LAB_BUNDLES_S3_REGION?: string;
 LAB_BUNDLES_S3_ACCESS_KEY_ID?: string;
 LAB_BUNDLES_S3_SECRET_ACCESS_KEY?: string;
 LAB_PUBLIC_SLUGS?: string;
}

declare namespace Cloudflare { interface Env extends globalThis.Env {} }
