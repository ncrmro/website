import { describe, expect, test } from 'bun:test';
import { layoutTiledMosaic } from '../src/lib/tiled-mosaic.ts';

describe('Jetpack-style tiled mosaic layout engine', () => {
	test('preserves exact chronological order across all items and rows', () => {
		const items = Array.from({ length: 23 }, (_, idx) => ({
			id: idx,
			priority: idx === 0 || idx === 7 || idx === 14 ? 'hero' : 'normal',
		}));

		const rows = layoutTiledMosaic(items, { mode: 'gallery' });
		const flattened = rows.flatMap((row) => row.columns.flatMap((col) => col.items.map((x) => x.id)));

		expect(flattened).toEqual(items.map((x) => x.id));
		expect(rows.length).toBeGreaterThan(3);
	});

	test('gives hero (liked) items a full-height single-item column', () => {
		const items = [
			{ id: 0, priority: 'normal' },
			{ id: 1, priority: 'normal' },
			{ id: 2, priority: 'hero' },
			{ id: 3, priority: 'normal' },
			{ id: 4, priority: 'normal' },
		];

		const rows = layoutTiledMosaic(items, { mode: 'gallery' });
		const heroCols = rows.flatMap((r) => r.columns).filter((c) => c.items.some((x) => x.id === 2));

		expect(heroCols).toHaveLength(1);
		expect(heroCols[0].isHero).toBe(true);
		expect(heroCols[0].items).toHaveLength(1);
		expect(heroCols[0].weight).toBeGreaterThanOrEqual(1.8);
	});

	test('packs card mode into a single flush row for 1..5 images', () => {
		for (const count of [1, 2, 3, 4, 5, 8]) {
			const items = Array.from({ length: count }, (_, id) => ({ id }));
			const rows = layoutTiledMosaic(items, { mode: 'card' });
			expect(rows).toHaveLength(1);
			const placed = rows[0].columns.flatMap((c) => c.items);
			expect(placed).toHaveLength(Math.min(count, 5));
			expect(placed.map((x) => x.id)).toEqual(Array.from({ length: Math.min(count, 5) }, (_, i) => i));
		}
	});
});
