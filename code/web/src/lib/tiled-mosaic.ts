/**
 * WordPress Jetpack-style Rectangular Tiled Mosaic layout engine.
 *
 * Partitions an ordered list of media items into flush, edge-to-edge horizontal
 * rows without reordering items (strict chronological order preserved).
 *
 * - Each row consists of 1..N columns that share the same row height and fill
 *   100% of the row width proportionally via `weight` (CSS flex-grow).
 * - A column holds either a single full-height tile (hero/tall) or 2 stacked
 *   tiles, creating the classic Jetpack rectangular mosaic rhythm with zero
 *   orphan holes.
 * - Items marked `priority: 'hero'` (e.g., ♥ Liked photos) automatically receive
 *   a full-height hero column (`weight >= 1.85`).
 */

export interface MosaicInput {
	priority?: 'hero' | 'normal';
	width?: number | null;
	height?: number | null;
}

function itemAspect(item: MosaicInput): number | null {
	if (
		typeof item.width === 'number' &&
		typeof item.height === 'number' &&
		item.width > 0 &&
		item.height > 0
	) {
		return Math.max(0.52, Math.min(2.25, item.width / item.height));
	}
	return null;
}

/**
 * Compute true Jetpack Rectangular column flex weight from the photos' real
 * aspect ratios (harmonic sum when 2 photos are stacked vertically).
 * Falls back cleanly to `fallback` when dimensions are absent.
 */
function refineRowWeights<T extends MosaicInput>(row: MosaicRow<T>): MosaicRow<T> {
	let hasAnyDims = false;
	for (const col of row.columns) {
		for (const item of col.items) {
			if (itemAspect(item) !== null) {
				hasAnyDims = true;
				break;
			}
		}
		if (hasAnyDims) break;
	}
	if (!hasAnyDims) return row;

	let hasTallPortrait = false;
	const columns = row.columns.map((col) => {
		const ratios = col.items.map((it) => itemAspect(it) ?? 1.25);
		if (col.items.length === 1 && ratios[0] < 0.88) {
			hasTallPortrait = true;
		}
		// Exact Jetpack harmonic formula: for N stacked items sharing a column width W
		// and total row height H, W/H = 1 / sum(1 / aspect_i)
		const invSum = ratios.reduce((acc, r) => acc + 1 / r, 0);
		let naturalWeight = invSum > 0 ? 1 / invSum : col.weight;
		if (col.isHero) naturalWeight *= 1.28;
		return {
			...col,
			weight: Number(Math.max(0.42, Math.min(2.6, naturalWeight)).toFixed(3)),
		};
	});

	return {
		heightTier:
			row.heightTier === 'compact'
				? 'compact'
				: row.heightTier === 'tall' || hasTallPortrait
					? 'tall'
					: 'standard',
		columns,
	};
}

export interface MosaicColumn<T extends MosaicInput> {
	/** Relative flex-grow width weight within the row */
	weight: number;
	/** True when this column holds a single hero/promoted item */
	isHero: boolean;
	/** 1 full-height item or 2 vertically stacked items, in original order */
	items: T[];
}

export interface MosaicRow<T extends MosaicInput> {
	/** Suggested row height tier */
	heightTier: 'compact' | 'standard' | 'tall';
	columns: MosaicColumn<T>[];
}

export interface MosaicOptions {
	/**
	 * 'gallery' (default): multi-row full-width mosaic (3-5 items/row).
	 * 'card': compact single-row mosaic (up to 5 items) for trip/chapter cards.
	 */
	mode?: 'gallery' | 'card';
}

function buildCardRow<T extends MosaicInput>(items: T[]): MosaicRow<T> {
	const slice = items.slice(0, 5);
	const n = slice.length;
	if (n === 1) {
		return {
			heightTier: 'compact',
			columns: [{ weight: 1, isHero: true, items: [slice[0]] }],
		};
	}
	if (n === 2) {
		return {
			heightTier: 'compact',
			columns: [
				{ weight: 1.35, isHero: true, items: [slice[0]] },
				{ weight: 1, isHero: false, items: [slice[1]] },
			],
		};
	}
	if (n === 3) {
		return {
			heightTier: 'compact',
			columns: [
				{ weight: 1.75, isHero: true, items: [slice[0]] },
				{ weight: 1, isHero: false, items: [slice[1], slice[2]] },
			],
		};
	}
	if (n === 4) {
		return {
			heightTier: 'compact',
			columns: [
				{ weight: 1.7, isHero: true, items: [slice[0]] },
				{ weight: 1, isHero: false, items: [slice[1], slice[2]] },
				{ weight: 1.05, isHero: false, items: [slice[3]] },
			],
		};
	}
	// 5 items: Jetpack signature [Hero (1.8)] + [2 stacked (1.0)] + [2 stacked (1.0)]
	return {
		heightTier: 'compact',
		columns: [
			{ weight: 1.85, isHero: true, items: [slice[0]] },
			{ weight: 1, isHero: false, items: [slice[1], slice[2]] },
			{ weight: 1, isHero: false, items: [slice[3], slice[4]] },
		],
	};
}

export function layoutTiledMosaic<T extends MosaicInput>(
	items: T[],
	options: MosaicOptions = {},
): MosaicRow<T>[] {
	if (!items.length) return [];
	if (options.mode === 'card') {
		return [buildCardRow(items)];
	}

	const rows: MosaicRow<T>[] = [];
	let i = 0;
	let rowIdx = 0;

	while (i < items.length) {
		const remaining = items.length - i;

		// Tail handling: 1 or 2 leftover items fill the row cleanly with zero gaps
		if (remaining === 1) {
			rows.push({
				heightTier: items[i].priority === 'hero' ? 'tall' : 'standard',
				columns: [{ weight: 1, isHero: items[i].priority === 'hero', items: [items[i]] }],
			});
			break;
		}
		if (remaining === 2) {
			const aHero = items[i].priority === 'hero';
			const bHero = items[i + 1].priority === 'hero';
			rows.push({
				heightTier: aHero || bHero ? 'tall' : 'standard',
				columns: [
					{ weight: aHero && !bHero ? 1.55 : 1, isHero: aHero, items: [items[i]] },
					{ weight: bHero && !aHero ? 1.55 : 1, isHero: bHero, items: [items[i + 1]] },
				],
			});
			break;
		}

		// Look ahead up to 5 items to see if any item is a ♥ Liked hero
		const windowSize = Math.min(remaining, 5);
		let firstHeroOffset = -1;
		for (let k = 0; k < windowSize; k++) {
			if (items[i + k].priority === 'hero') {
				firstHeroOffset = k;
				break;
			}
		}

		// Hero-aware Jetpack rows (keeps exact chronological order!)
		if (firstHeroOffset === 0) {
			// Hero is first in this row
			if (remaining >= 5 && items[i + 1].priority !== 'hero' && items[i + 2].priority !== 'hero' && items[i + 3].priority !== 'hero' && items[i + 4].priority !== 'hero') {
				// [Hero (2.0)] + [2 stacked (1.0)] + [2 stacked (1.0)]
				rows.push({
					heightTier: 'tall',
					columns: [
						{ weight: 2.0, isHero: true, items: [items[i]] },
						{ weight: 1.0, isHero: false, items: [items[i + 1], items[i + 2]] },
						{ weight: 1.0, isHero: false, items: [items[i + 3], items[i + 4]] },
					],
				});
				i += 5;
			} else if (remaining >= 3 && items[i + 1].priority !== 'hero' && items[i + 2].priority !== 'hero') {
				// [Hero (2.0)] + [2 stacked (1.0)]
				rows.push({
					heightTier: 'tall',
					columns: [
						{ weight: 2.0, isHero: true, items: [items[i]] },
						{ weight: 1.0, isHero: false, items: [items[i + 1], items[i + 2]] },
					],
				});
				i += 3;
			} else {
				// Two consecutive heroes side by side
				rows.push({
					heightTier: 'tall',
					columns: [
						{ weight: 1.2, isHero: true, items: [items[i]] },
						{ weight: 1.2, isHero: items[i + 1].priority === 'hero', items: [items[i + 1]] },
					],
				});
				i += 2;
			}
			rowIdx++;
			continue;
		}

		if (firstHeroOffset === 1) {
			// 1 normal photo, then Hero! Put [Tall Normal (1.0)] + [Hero (1.9)] (+ [2 stacked (1.0)] if available)
			if (remaining >= 4 && items[i + 2].priority !== 'hero' && items[i + 3].priority !== 'hero') {
				rows.push({
					heightTier: 'tall',
					columns: [
						{ weight: 1.05, isHero: false, items: [items[i]] },
						{ weight: 1.9, isHero: true, items: [items[i + 1]] },
						{ weight: 1.0, isHero: false, items: [items[i + 2], items[i + 3]] },
					],
				});
				i += 4;
			} else {
				rows.push({
					heightTier: 'tall',
					columns: [
						{ weight: 1.0, isHero: false, items: [items[i]] },
						{ weight: 1.8, isHero: true, items: [items[i + 1]] },
					],
				});
				i += 2;
			}
			rowIdx++;
			continue;
		}

		if (firstHeroOffset === 2) {
			// 2 normal photos stacked on left, then Hero on right!
			rows.push({
				heightTier: 'tall',
				columns: [
					{ weight: 1.0, isHero: false, items: [items[i], items[i + 1]] },
					{ weight: 2.0, isHero: true, items: [items[i + 2]] },
				],
			});
			i += 3;
			rowIdx++;
			continue;
		}

		// Standard alternating Jetpack Rectangular Mosaic rows (even when 0 photos are liked!)
		const pattern = rowIdx % 4;
		if (pattern === 0 && remaining >= 5) {
			// [Large Left (1.8)] + [2 stacked (1.0)] + [2 stacked (1.0)]
			rows.push({
				heightTier: 'standard',
				columns: [
					{ weight: 1.85, isHero: false, items: [items[i]] },
					{ weight: 1.0, isHero: false, items: [items[i + 1], items[i + 2]] },
					{ weight: 1.0, isHero: false, items: [items[i + 3], items[i + 4]] },
				],
			});
			i += 5;
		} else if (pattern === 1 && remaining >= 4) {
			// [2 stacked (1.0)] + [Large Center (1.75)] + [Tall Right (1.1)]
			rows.push({
				heightTier: 'standard',
				columns: [
					{ weight: 1.0, isHero: false, items: [items[i], items[i + 1]] },
					{ weight: 1.75, isHero: false, items: [items[i + 2]] },
					{ weight: 1.1, isHero: false, items: [items[i + 3]] },
				],
			});
			i += 4;
		} else if (pattern === 2 && remaining >= 5) {
			// [2 stacked (1.0)] + [2 stacked (1.0)] + [Large Right (1.85)]
			rows.push({
				heightTier: 'standard',
				columns: [
					{ weight: 1.0, isHero: false, items: [items[i], items[i + 1]] },
					{ weight: 1.0, isHero: false, items: [items[i + 2], items[i + 3]] },
					{ weight: 1.85, isHero: false, items: [items[i + 4]] },
				],
			});
			i += 5;
		} else if (remaining >= 3) {
			// Clean 3-across or [Large + 2 stacked]
			if (rowIdx % 2 === 0) {
				rows.push({
					heightTier: 'standard',
					columns: [
						{ weight: 1.75, isHero: false, items: [items[i]] },
						{ weight: 1.0, isHero: false, items: [items[i + 1], items[i + 2]] },
					],
				});
			} else {
				rows.push({
					heightTier: 'standard',
					columns: [
						{ weight: 1, isHero: false, items: [items[i]] },
						{ weight: 1, isHero: false, items: [items[i + 1]] },
						{ weight: 1, isHero: false, items: [items[i + 2]] },
					],
				});
			}
			i += 3;
		}

		rowIdx++;
	}

	return rows.map(refineRowWeights);
}
