// @ts-check

import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cacheCloudflare } from '@astrojs/cloudflare/cache';
import { defineDocumentConfig } from '@quiescent/server/documents';
import configuration from './quiescent.config.json' with { type: 'json' };
defineDocumentConfig(configuration);
import { defineConfig, fontProviders } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';

function resolveBuildCommitSha() {
	const fromEnv =
		process.env.COMMIT_SHA ||
		process.env.GITHUB_SHA ||
		process.env.CF_PAGES_COMMIT_SHA ||
		'';
	if (fromEnv.trim()) return fromEnv.trim();
	try {
		return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
			.toString()
			.trim();
	} catch {
		return 'dev';
	}
}

const buildCommitSha = resolveBuildCommitSha();
const buildReleaseId = (process.env.RELEASE_ID || buildCommitSha || 'dev').trim();
const buildDeployedAt = (process.env.DEPLOYED_AT || new Date().toISOString()).trim();

// https://astro.build/config
export default defineConfig({
	integrations: [react()],
	site: 'https://ncrmro.com',
	output: 'server',
	session: false,
	cache: { provider: cacheCloudflare() },
	image: { endpoint: { route: '/_image', entrypoint: './src/writing/image-endpoint.ts' }, service: { entrypoint: '@astrojs/cloudflare/image-service-workerd' } },
	redirects: {
		'/.well-known/quiescent.json': '/onto.json',
		'/projects/chronograph/demo/': '/lab/trip-fotos/',
		'/lab/photo-trips/': '/lab/trip-fotos/',
		'/posts/the-bottom-turtle-is-a-yubikey/':
			'/posts/bootstrapping-nixos-secrets-before-first-boot/',
		'/posts/sops-secrets-with-a-yubikey/':
			'/posts/bootstrapping-nixos-secrets-before-first-boot/',
		'/posts/budget-aware-agent-orchestration/':
			'/research/budget-aware-agent-orchestration/',
	},

	// Bind every interface, not just loopback — the dev server is reached from
	// other machines by hostname (ncrmro-workstation, ncrmro-laptop-14), and a
	// 127.0.0.1 binding refuses those connections before allowedHosts is ever
	// consulted.
	server: {
		host: '0.0.0.0',
	},

	vite: {
		define: {
			__BUILD_RELEASE_ID__: JSON.stringify(buildReleaseId),
			__BUILD_COMMIT_SHA__: JSON.stringify(buildCommitSha),
			__BUILD_DEPLOYED_AT__: JSON.stringify(buildDeployedAt),
		},
		plugins: [tailwindcss()],
		resolve: { alias: { 'quiescent:runtime': fileURLToPath(new URL('./src/runtime/cloudflare.ts', import.meta.url)) } },
		// Dev server is reached over the tailnet / LAN by machine
		// hostname (e.g. ncrmro-laptop-14); allow any Host header.
		server: {
			allowedHosts: true,
		},
	},

	fonts: [
		{
			provider: fontProviders.local(),
			name: 'Atkinson',
			cssVariable: '--font-atkinson',
			fallbacks: ['sans-serif'],
			options: {
				variants: [
					{
						src: ['./src/assets/fonts/atkinson-regular.woff'],
						weight: 400,
						style: 'normal',
						display: 'swap',
					},
					{
						src: ['./src/assets/fonts/atkinson-bold.woff'],
						weight: 700,
						style: 'normal',
						display: 'swap',
					},
				],
			},
		},
	],

	adapter: cloudflare({ imageService: 'custom' }),
});
