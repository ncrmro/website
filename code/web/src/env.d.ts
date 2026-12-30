type Runtime = import("@astrojs/cloudflare").Runtime<Env>;

declare const __BUILD_RELEASE_ID__: string;
declare const __BUILD_COMMIT_SHA__: string;
declare const __BUILD_DEPLOYED_AT__: string;

declare namespace App {
	interface Locals extends Runtime {
		isAdmin?: boolean;
	}
}
