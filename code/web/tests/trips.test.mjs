import { describe, expect, test } from 'bun:test';
import {
	audioRecordingKey,
	audioRecordingPrefix,
	audioRecordingUrl,
	cleanSectionPrompt,
	cleanSectionTitle,
	formatSectionDates,
	formatTripDateRange,
	isSafeImmichUrl,
	isValidAudioFilename,
	isValidMediaFilename,
	isValidTripSlug,
	sanitizeTripForAudience,
	tripMediaKey,
	tripMediaUrl,
} from '../src/lib/trips-types.ts';

const sampleTrip = {
	slug: 'kilimanjaro-2022',
	title: 'Mount Kilimanjaro & Tanzania',
	region: 'Africa',
	summary: 'Machame route to Uhuru Peak.',
	startDate: '2022-06-12',
	endDate: '2022-06-28',
	dayCount: 17,
	photoCount: 719,
	countries: ['Tanzania'],
	cities: ['Arusha', 'Moshi'],
	routePoints: [
		{ day: '2022-06-12', lat: 29.7871, lon: -95.4079, city: 'Houston' },
		{ day: '2022-06-22', lat: -3.0758, lon: 37.3533, city: 'Uhuru Peak' },
	],
	arrivalWaypoints: [
		{ label: 'Home departure', lat: 29.7874, lon: -95.4079 },
		{ label: 'JRO Kilimanjaro Airport', lat: -3.4294, lon: 37.0745 },
	],
	sections: [
		{
			id: 'summit-day',
			slug: 'summit-day',
			title: 'Summit Day',
			dates: 'Jun 22',
			coverThumbFile: '01.webp',
			immichAlbumId: 'album-uuid',
			immichAlbumName: 'Courage Rising — Summit Day',
			immichAlbumUrl: 'https://photos.ncrmro.com/albums/album-uuid',
			finance: [
				{
					id: 'tx-123',
					date: '2022-06-12',
					account: 'Chase (checking)',
					merchant: 'DTW FORBES 9000 MIDDLEBELT RD DETROIT',
					amount: '$4.99',
				},
			],
			photoCount: 1,
			photos: [
				{
					id: 'photo-uuid-secret',
					date: '2022-06-22',
					time: '10:44',
					city: 'Uhuru Peak',
					lat: -3.07583,
					lon: 37.35333,
					camera: 'iPhone 13 Pro',
					hrBpm: 162,
					thumbFile: '0001.webp',
					isFavorite: true,
					immichUrl: 'https://photos.ncrmro.com/photos/photo-uuid-secret',
				},
				{
					id: 'home-photo-uuid',
					date: '2022-06-12',
					time: '06:00',
					city: 'Houston',
					lat: 29.7871,
					lon: -95.4079,
					thumbFile: '0002.webp',
				},
			],
		},
	],
};

describe('trips privacy guard and helpers', () => {
	test('allowlist strips Immich, finance, photo IDs/GPS, and home coordinates for public visitors', () => {
		const sanitized = sanitizeTripForAudience(sampleTrip, false);
		const section = sanitized.sections[0];
		const serialized = JSON.stringify(sanitized);

		expect(section.immichAlbumUrl).toBeUndefined();
		expect(section.immichAlbumId).toBeUndefined();
		expect(section.immichAlbumName).toBeUndefined();
		expect(section.finance).toBeUndefined();
		expect(section.financeCount).toBe(1);
		expect(section.photos[0].id).toBeUndefined();
		expect(section.photos[0].lat).toBe(-3.0758);
		expect(section.photos[0].lon).toBe(37.3533);
		expect(section.photos[1].lat).toBeUndefined();
		expect(section.photos[1].lon).toBeUndefined();
		expect(section.photos[0].immichUrl).toBeUndefined();
		expect(section.photos[0].city).toBe('Uhuru Peak');
		expect(section.photos[0].hrBpm).toBe(162);
		expect(section.photos[0].thumbFile).toBe('0001.webp');
		expect(section.photos[0].isFavorite).toBe(true);
		expect(section.coverThumbFile).toBe('01.webp');

		expect(sanitized.routePoints).toHaveLength(1);
		expect(sanitized.routePoints?.[0].city).toBe('Uhuru Peak');
		expect(sanitized.arrivalWaypoints).toHaveLength(1);
		expect(sanitized.arrivalWaypoints?.[0].label).toBe('JRO Kilimanjaro Airport');

		expect(serialized).not.toContain('photos.ncrmro.com');
		expect(serialized).not.toContain('photo-uuid-secret');
		expect(serialized).not.toContain('MIDDLEBELT');
		expect(serialized).not.toContain('29.78');
	});

	test('preserves Immich links, finance, and full coordinates for authenticated admin sessions', () => {
		const adminTrip = sanitizeTripForAudience(sampleTrip, true);
		expect(adminTrip.sections[0].immichAlbumUrl).toBe(
			'https://photos.ncrmro.com/albums/album-uuid',
		);
		expect(adminTrip.sections[0].photos[0].immichUrl).toBe(
			'https://photos.ncrmro.com/photos/photo-uuid-secret',
		);
		expect(adminTrip.sections[0].finance).toHaveLength(1);
		expect(adminTrip.routePoints).toHaveLength(2);
	});

	test('validates Immich URLs against the configured HTTPS origin', () => {
		expect(isSafeImmichUrl('https://photos.ncrmro.com/albums/123')).toBe(true);
		expect(isSafeImmichUrl('http://photos.ncrmro.com/albums/123')).toBe(false);
		expect(isSafeImmichUrl('https://evil.example/albums/123')).toBe(false);
		expect(isSafeImmichUrl('javascript:alert(1)')).toBe(false);
		expect(isSafeImmichUrl(undefined)).toBe(false);
	});

	test('validates slugs and audio filenames against traversal', () => {
		expect(isValidTripSlug('kilimanjaro-2022')).toBe(true);
		expect(isValidTripSlug('climb-day-5')).toBe(true);
		expect(isValidTripSlug('../etc/passwd')).toBe(false);
		expect(isValidTripSlug('UpperCase')).toBe(false);

		expect(isValidAudioFilename('2026-12-15T22-17-00-000Z-a1b2c3d4.webm')).toBe(true);
		expect(isValidAudioFilename('2026-12-15T22-17-00-000Z.m4a')).toBe(true);
		expect(isValidAudioFilename('../secret.webm')).toBe(false);
		expect(isValidAudioFilename('take.exe')).toBe(false);
	});

	test('builds R2 recording keys and API URLs', () => {
		expect(audioRecordingPrefix('kilimanjaro-2022', 'summit-day')).toBe(
			'recordings/kilimanjaro-2022/summit-day/',
		);
		expect(audioRecordingKey('kilimanjaro-2022', 'summit-day', 'take1.webm')).toBe(
			'recordings/kilimanjaro-2022/summit-day/take1.webm',
		);
		expect(audioRecordingUrl('kilimanjaro-2022', 'summit-day', 'take1.webm')).toBe(
			'/api/trips/kilimanjaro-2022/summit-day/audio/take1.webm',
		);

		expect(isValidMediaFilename('01.webp')).toBe(true);
		expect(isValidMediaFilename('12.jpg')).toBe(true);
		expect(isValidMediaFilename('0001.mp4')).toBe(true);
		expect(isValidMediaFilename('../01.webp')).toBe(false);
		expect(isValidMediaFilename('uuid-name.webp')).toBe(false);
		expect(tripMediaKey('kilimanjaro-2022', 'summit-day', '01.webp')).toBe(
			'media/kilimanjaro-2022/summit-day/01.webp',
		);
		expect(tripMediaUrl('kilimanjaro-2022', 'summit-day', '01.webp')).toBe(
			'/api/trips/kilimanjaro-2022/summit-day/media/01.webp',
		);
	});

	test('formats trip date ranges cleanly and strips redundant section dates', () => {
		expect(formatTripDateRange('2022-06-12', '2022-06-28')).toBe('Jun 12–28, 2022');
		expect(formatTripDateRange('2022-06-12', '2022-06-28', { includeYear: false })).toBe('Jun 12–28');
		expect(formatTripDateRange('2017-10-30', '2017-11-30')).toBe('Oct 30 – Nov 30, 2017');
		expect(formatTripDateRange('2026-10-03', '2026-10-03')).toBe('Oct 3, 2026');
		expect(formatTripDateRange('2026-12-28', '2027-01-03', { includeYear: false })).toBe(
			'Dec 28, 2026 – Jan 3, 2027',
		);

		expect(cleanSectionTitle('Minato City (2026-09-24 → 2026-09-27)')).toBe('Minato City');
		expect(cleanSectionTitle('Nara-shi (2026-09-30)')).toBe('Nara-shi');
		expect(cleanSectionTitle('Day 1 — Machame Gate (1,800m)')).toBe('Day 1 — Machame Gate (1,800m)');

		expect(cleanSectionPrompt('What happened in Minato City (2026-09-24 → 2026-09-27)?')).toBe('');
		expect(cleanSectionPrompt('Machame route to Uhuru Peak.')).toBe('Machame route to Uhuru Peak.');

		expect(
			formatSectionDates({
				dates: '2026-09-24 → 2026-09-27',
				window: { start: '2026-09-24T00:00:00', end: '2026-09-27T23:59:59' },
			}),
		).toBe('Sep 24–27, 2026');
	});
});
