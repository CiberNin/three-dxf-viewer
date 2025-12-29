/**
 * Polygon offset utility using js-clipper.
 * Handles kerf compensation for laser cutting:
 * - Outer boundaries: inset (shrink)
 * - Holes: outset (expand)
 * - Automatically handles when expanded holes meet shrunk outer (creates concavities)
 */

import ClipperLib from 'js-clipper';

// Scale factor for Clipper (uses integers internally)
const SCALE = 100000;

/**
 * Convert points array to Clipper path format.
 * @param {Array<{x: number, y: number}>} points
 * @returns {Array<{X: number, Y: number}>}
 */
function toClipperPath( points ) {
	return points.map( p => ( {
		X: Math.round( p.x * SCALE ),
		Y: Math.round( p.y * SCALE )
	} ) );
}

/**
 * Convert Clipper path back to points array.
 * @param {Array<{X: number, Y: number}>} path
 * @returns {Array<{x: number, y: number}>}
 */
function fromClipperPath( path ) {
	return path.map( p => ( {
		x: p.X / SCALE,
		y: p.Y / SCALE
	} ) );
}

/**
 * Ensure path is in correct orientation.
 * Clipper expects: outer paths CCW (positive area), holes CW (negative area)
 * @param {Array<{X: number, Y: number}>} path
 * @param {boolean} isHole
 * @returns {Array<{X: number, Y: number}>}
 */
function ensureOrientation( path, isHole ) {
	const area = ClipperLib.Clipper.Area( path );
	// Positive area = CCW, Negative area = CW
	// Outer should be CCW (positive), holes should be CW (negative)
	if ( isHole && area > 0 ) {
		return path.slice().reverse();
	} else if ( !isHole && area < 0 ) {
		return path.slice().reverse();
	}
	return path;
}

/**
 * Offset a single path.
 * @param {Array<{X: number, Y: number}>} path - Clipper format path
 * @param {number} delta - Offset amount in scaled units (positive = expand, negative = shrink)
 * @returns {Array<Array<{X: number, Y: number}>>} - Array of resulting paths
 */
function offsetPath( path, delta ) {
	const co = new ClipperLib.ClipperOffset();
	const solution = new ClipperLib.Paths();

	// Round join for smooth curves, round end type for closed polygons
	co.AddPath( path, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon );
	co.Execute( solution, delta );

	return solution;
}

/**
 * Offset contours uniformly.
 * Positive offset = outward (outer expands, holes shrink inward toward center)
 * Negative offset = inward (outer shrinks, holes expand outward from center)
 *
 * For kerf compensation on laser cutters:
 * - Negative offset shrinks the cut path (material removed by laser)
 *
 * @param {Object} outer - Outer contour {points: [{x, y}], type: string}
 * @param {Array<Object>} holes - Hole contours [{points: [{x, y}], type: string}]
 * @param {number} offsetAmount - Offset amount in DXF units (positive = outward, negative = inward)
 * @returns {Object} - {outer: [{x, y}], holes: [[{x, y}]]} or null if invalid
 */
export function offsetContours( outer, holes, offsetAmount ) {
	if ( !outer || !outer.points || outer.points.length < 3 ) {
		return null;
	}

	const scaledOffset = offsetAmount * SCALE;

	// Convert outer to Clipper format and ensure CCW orientation
	let outerPath = toClipperPath( outer.points );
	outerPath = ensureOrientation( outerPath, false );

	// Offset outer boundary (positive = expand outward, negative = shrink inward)
	const outerResult = offsetPath( outerPath, scaledOffset );

	if ( outerResult.length === 0 ) {
		// Offset completely consumed the shape
		return null;
	}

	// Process holes - offset in opposite direction to maintain proper hole behavior
	// When outer expands (positive), holes should shrink (negative offset for hole path)
	// When outer shrinks (negative), holes should expand (positive offset for hole path)
	// Note: For holes (CW orientation), Clipper's offset direction is inverted,
	// so we use the same scaledOffset to get opposite behavior
	const offsetHoles = [];
	for ( const hole of ( holes || [] ) ) {
		if ( !hole.points || hole.points.length < 3 ) continue;

		let holePath = toClipperPath( hole.points );
		holePath = ensureOrientation( holePath, true );

		// For CW paths, we need to invert the offset direction to shrink the hole
		// (expand the void = shrink the material? No.)
		// Positive offset expands outer (adds material).
		// Positive offset on hole should shrink hole (add material).
		// Clipper treats positive delta as "expand polygon".
		// Expanding a hole polygon makes the void bigger -> removes material.
		// So we must use NEGATIVE delta to shrink the hole polygon (add material).
		const holeResult = offsetPath( holePath, -scaledOffset );
		for ( const offsetHole of holeResult ) {
			offsetHoles.push( offsetHole );
		}
	}

	// Use Clipper to subtract offset holes from offset outer
	// This handles the case where holes expand to meet the outer boundary
	const clipper = new ClipperLib.Clipper();
	const finalSolution = new ClipperLib.Paths();

	// Add offset outer as subject
	clipper.AddPaths( outerResult, ClipperLib.PolyType.ptSubject, true );

	// Add offset holes as clip (to subtract)
	if ( offsetHoles.length > 0 ) {
		clipper.AddPaths( offsetHoles, ClipperLib.PolyType.ptClip, true );
	}

	// Difference operation: outer - holes
	clipper.Execute(
		ClipperLib.ClipType.ctDifference,
		finalSolution,
		ClipperLib.PolyFillType.pftNonZero,
		ClipperLib.PolyFillType.pftNonZero
	);

	if ( finalSolution.length === 0 ) {
		return null;
	}

	// Separate outer and holes based on orientation
	// After difference, CCW paths are outer, CW paths are holes
	const resultOuters = [];
	const resultHoles = [];

	for ( const path of finalSolution ) {
		const area = ClipperLib.Clipper.Area( path );
		const points = fromClipperPath( path );

		if ( area > 0 ) {
			// CCW = outer contour
			resultOuters.push( points );
		} else {
			// CW = hole
			resultHoles.push( points );
		}
	}

	// For now, return the largest outer contour (by area) as the main outer
	// and all holes. This handles simple cases; complex multi-region results
	// would need more sophisticated handling.
	let mainOuter = resultOuters[ 0 ];
	if ( resultOuters.length > 1 ) {
		// Find largest by point count (approximate for area)
		mainOuter = resultOuters.reduce( ( a, b ) =>
			a.length > b.length ? a : b
		);
	}

	return {
		outer: mainOuter || [],
		holes: resultHoles
	};
}

/**
 * Offset contours and return all paths as a flat array for rendering/export.
 * Each path has an isHole property.
 *
 * @param {Object} outer - Outer contour {points: [{x, y}]}
 * @param {Array<Object>} holes - Hole contours [{points: [{x, y}]}]
 * @param {number} offsetAmount - Offset amount in DXF units
 * @returns {Array<{points: [{x, y}], isHole: boolean}>}
 */
export function offsetContoursFlat( outer, holes, offsetAmount ) {
	const result = offsetContours( outer, holes, offsetAmount );
	if ( !result ) return [];

	const paths = [];

	if ( result.outer && result.outer.length > 0 ) {
		paths.push( { points: result.outer, isHole: false } );
	}

	for ( const hole of result.holes ) {
		if ( hole.length > 0 ) {
			paths.push( { points: hole, isHole: true } );
		}
	}

	return paths;
}
