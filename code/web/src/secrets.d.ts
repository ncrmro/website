interface Env {
 LOCAL_SEED_MODE?: string;
 SERVICE_TOKEN?: string;
 AUTH_SECRET?: string;
 AUTH_GOOGLE_ID?: string;
 AUTH_GOOGLE_SECRET?: string;
 NEWSLETTER_UNSUBSCRIBE_SECRET?: string;
 POSTHOG_KEY?: string;
 POSTHOG_HOST?: string;
}

declare namespace Cloudflare { interface Env extends globalThis.Env {} }
