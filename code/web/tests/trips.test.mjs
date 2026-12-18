import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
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

		assert.equal(section.immichAlbumUrl, undefined);
		assert.equal(section.immichAlbumId, undefined);
		assert.equal(section.immichAlbumName, undefined);
		assert.equal(section.finance, undefined);
		assert.equal(section.financeCount, 1);
		assert.equal(section.photos[0].id, undefined);
		assert.equal(section.photos[0].lat, -3.0758);
		assert.equal(section.photos[0].lon, 37.3533);
		assert.equal(section.photos[1].lat, undefined);
		assert.equal(section.photos[1].lon, undefined);
		assert.equal(section.photos[0].immichUrl, undefined);
		assert.equal(section.photos[0].city, 'Uhuru Peak');
		assert.equal(section.photos[0].hrBpm, 162);
		assert.equal(section.photos[0].thumbFile, '0001.webp');
		assert.equal(section.photos[0].isFavorite, true);
		assert.equal(section.coverThumbFile, '01.webp');

		assert.equal(sanitized.routePoints.length, 1);
		assert.equal(sanitized.routePoints?.[0].city, 'Uhuru Peak');
		assert.equal(sanitized.arrivalWaypoints.length, 1);
		assert.equal(sanitized.arrivalWaypoints?.[0].label, 'JRO Kilimanjaro Airport');

		assert.ok(!serialized.includes('photos.ncrmro.com'));
		assert.ok(!serialized.includes('photo-uuid-secret'));
		assert.ok(!serialized.includes('MIDDLEBELT'));
		assert.ok(!serialized.includes('29.78'));
	});

	test('preserves Immich links, finance, and full coordinates for authenticated admin sessions', () => {
		const adminTrip = sanitizeTripForAudience(sampleTrip, true);
		assert.equal(
			adminTrip.sections[0].immichAlbumUrl,
			'https://photos.ncrmro.com/albums/album-uuid',
		);
		assert.equal(
			adminTrip.sections[0].photos[0].immichUrl,
			'https://photos.ncrmro.com/photos/photo-uuid-secret',
		);
		assert.equal(adminTrip.sections[0].finance.length, 1);
		assert.equal(adminTrip.routePoints.length, 2);
	});

	test('validates Immich URLs against the configured HTTPS origin', () => {
		assert.equal(isSafeImmichUrl('https://photos.ncrmro.com/albums/123'), true);
		assert.equal(isSafeImmichUrl('http://photos.ncrmro.com/albums/123'), false);
		assert.equal(isSafeImmichUrl('https://evil.example/albums/123'), false);
		assert.equal(isSafeImmichUrl('javascript:alert(1)'), false);
		assert.equal(isSafeImmichUrl(undefined), false);
	});

	test('validates slugs and audio filenames against traversal', () => {
		assert.equal(isValidTripSlug('kilimanjaro-2022'), true);
		assert.equal(isValidTripSlug('climb-day-5'), true);
		assert.equal(isValidTripSlug('../etc/passwd'), false);
		assert.equal(isValidTripSlug('UpperCase'), false);

		assert.equal(isValidAudioFilename('2026-12-15T22-17-00-000Z-a1b2c3d4.webm'), true);
		assert.equal(isValidAudioFilename('2026-12-15T22-17-00-000Z.m4a'), true);
		assert.equal(isValidAudioFilename('../secret.webm'), false);
		assert.equal(isValidAudioFilename('take.exe'), false);
	});

	test('builds R2 recording keys and API URLs', () => {
		assert.equal(
			audioRecordingPrefix('kilimanjaro-2022', 'summit-day'),
			'recordings/kilimanjaro-2022/summit-day/',
		);
		assert.equal(
			audioRecordingKey('kilimanjaro-2022', 'summit-day', 'take1.webm'),
			'recordings/kilimanjaro-2022/summit-day/take1.webm',
		);
		assert.equal(
			audioRecordingUrl('kilimanjaro-2022', 'summit-day', 'take1.webm'),
			'/api/trips/kilimanjaro-2022/summit-day/audio/take1.webm',
		);

		assert.equal(isValidMediaFilename('01.webp'), true);
		assert.equal(isValidMediaFilename('12.jpg'), true);
		assert.equal(isValidMediaFilename('0001.mp4'), true);
		assert.equal(isValidMediaFilename('../01.webp'), false);
		assert.equal(isValidMediaFilename('uuid-name.webp'), false);
		assert.equal(
			tripMediaKey('kilimanjaro-2022', 'summit-day', '01.webp'),
			'media/kilimanjaro-2022/summit-day/01.webp',
		);
		assert.equal(
			tripMediaUrl('kilimanjaro-2022', 'summit-day', '01.webp'),
			'/api/trips/kilimanjaro-2022/summit-day/media/01.webp',
		);
	});

	test('formats trip date ranges cleanly and strips redundant section dates', () => {
		assert.equal(formatTripDateRange('2022-06-12', '2022-06-28'), 'Jun 12–28, 2022');
		assert.equal(formatTripDateRange('2022-06-12', '2022-06-28', { includeYear: false }), 'Jun 12–28');
		assert.equal(formatTripDateRange('2017-10-30', '2017-11-30'), 'Oct 30 – Nov 30, 2017');
		assert.equal(formatTripDateRange('2026-10-03', '2026-10-03'), 'Oct 3, 2026');
		assert.equal(
			formatTripDateRange('2026-12-28', '2027-01-03', { includeYear: false }),
			'Dec 28, 2026 – Jan 3, 2027',
		);

		assert.equal(cleanSectionTitle('Minato City (2026-09-24 → 2026-09-27)'), 'Minato City');
		assert.equal(cleanSectionTitle('Nara-shi (2026-09-30)'), 'Nara-shi');
		assert.equal(cleanSectionTitle('Day 1 — Machame Gate (1,800m)'), 'Day 1 — Machame Gate (1,800m)');

		assert.equal(cleanSectionPrompt('What happened in Minato City (2026-09-24 → 2026-09-27)?'), '');
		assert.equal(cleanSectionPrompt('Machame route to Uhuru Peak.'), 'Machame route to Uhuru Peak.');

		assert.equal(
			formatSectionDates({
				dates: '2026-09-24 → 2026-09-27',
				window: { start: '2026-09-24T00:00:00', end: '2026-09-27T23:59:59' },
			}),
			'Sep 24–27, 2026',
		);
	});
});
