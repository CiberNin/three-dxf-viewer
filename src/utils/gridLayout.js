/**
 * Grid layout calculator for part arrangement.
 * Computes positions, rotations, and enforces minimum spacing.
 */

import { getImposterBounds } from './boundingImposter.js';

/**
 * Golden section search for unimodal function minimization.
 * @param {Function} objective - Function to minimize (takes angle in radians)
 * @param {number} a - Lower bound
 * @param {number} b - Upper bound
 * @param {number} [tolerance=0.001] - Convergence tolerance in radians (~0.06 degrees)
 * @returns {number} Angle that minimizes the objective
 */
function goldenSectionSearch( objective, a, b, tolerance = 0.001 ) {
	const phi = ( 1 + Math.sqrt( 5 ) ) / 2;

	let c = b - ( b - a ) / phi;
	let d = a + ( b - a ) / phi;

	while ( Math.abs( b - a ) > tolerance ) {
		if ( objective( c ) < objective( d ) ) {
			b = d;
		} else {
			a = c;
		}
		c = b - ( b - a ) / phi;
		d = a + ( b - a ) / phi;
	}

	return ( a + b ) / 2;
}

/**
 * Compute minimum horizontal spacing to separate two polygons with a minimum normal distance.
 * Assumes convex polygons in CCW order.
 * 
 * @param {Array<{x, y}>} fixedPoly - Left polygon (fixed at 0,0)
 * @param {Array<{x, y}>} slidingPoly - Right polygon (sliding at S,0)
 * @param {number} minSpacing - Required normal distance
 * @returns {number} Minimum shift S
 */
function computeSeparation( fixedPoly, slidingPoly, minSpacing ) {
	let maxS = -Infinity;

	// 1. Edges of FixedPoly (Right-facing) vs Vertices of SlidingPoly
	const nFixed = fixedPoly.length;
	for ( let i = 0; i < nFixed; i++ ) {
		const p1 = fixedPoly[ i ];
		const p2 = fixedPoly[ ( i + 1 ) % nFixed ];

		const dx = p2.x - p1.x;
		const dy = p2.y - p1.y;
		const len = Math.sqrt( dx * dx + dy * dy );
		if ( len < 1e-9 ) continue;

		// Normal (CCW: dy, -dx)
		const nx = dy / len;
		const ny = -dx / len;

		// Check if normal points roughly Right (nx > 0)
		if ( nx > 1e-9 ) {
			for ( const v of slidingPoly ) {
				// Distance from v' = v + (S,0) to edge line
				// S * nx >= minSpacing - ((v - p1) . n)
				const distV = ( v.x - p1.x ) * nx + ( v.y - p1.y ) * ny;
				const reqS = ( minSpacing - distV ) / nx;
				if ( isFinite( reqS ) ) {
					maxS = Math.max( maxS, reqS );
				}
			}
		}
	}

	// 2. Edges of SlidingPoly (Left-facing) vs Vertices of FixedPoly
	const nSliding = slidingPoly.length;
	for ( let i = 0; i < nSliding; i++ ) {
		const p1 = slidingPoly[ i ];
		const p2 = slidingPoly[ ( i + 1 ) % nSliding ];

		const dx = p2.x - p1.x;
		const dy = p2.y - p1.y;
		const len = Math.sqrt( dx * dx + dy * dy );
		if ( len < 1e-9 ) continue;

		const nx = dy / len;
		const ny = -dx / len;

		// Check if normal points roughly Left (nx < 0)
		if ( nx < -1e-9 ) {
			for ( const v of fixedPoly ) {
				// Distance from v to edge line of slidingPoly' (shifted by S)
				// S * (-nx) >= minSpacing - ((v - p1) . n)
				const distV = ( v.x - p1.x ) * nx + ( v.y - p1.y ) * ny;
				const reqS = ( minSpacing - distV ) / ( -nx );
				if ( isFinite( reqS ) ) {
					maxS = Math.max( maxS, reqS );
				}
			}
		}
	}

	return isFinite( maxS ) ? maxS : 0;
}

/**
 * Compute grid positions for a 3x3 layout.
 *
 * @param {Object} options
 * @param {number} options.mainOffset - Spacing along main axis (mm)
 * @param {number} options.crossOffset - Spacing along cross axis (mm)
 * @param {number} options.masonryOffset - Stagger for alternating rows (mm)
 * @param {number} options.rotation - Base rotation in degrees
 * @param {boolean} options.flipAdjacent - 180° rotation for adjacent items in row
 * @param {string} options.direction - 'horizontal' or 'vertical'
 * @param {number} options.minSpacing - Minimum spacing between parts (mm)
 * @param {Object} options.imposter - Imposter object with points and center
 * @param {number} [options.rows=3] - Number of rows
 * @param {number} [options.cols=3] - Number of columns
 *
 * @returns {{
 *   positions: Array<{x: number, y: number, rotation: number, row: number, col: number}>,
 *   clampedMainOffset: number,
 *   clampedCrossOffset: number,
 *   imposterBounds: {width: number, height: number}
 * }}
 */
export function computeGridPositions( options ) {
	const {
		mainOffset = 0,
		crossOffset = 0,
		masonryOffset = 0,
		rotation = 0,
		flipAdjacent = false,
		direction = 'horizontal',
		minSpacing = 0,
		imposter = null,
		rows = 3,
		cols = 3
	} = options;

	// Convert rotation to radians
	const baseRotationRad = ( rotation * Math.PI ) / 180;

	// Get imposter bounds at base rotation
	const imposterBounds = imposter
		? getImposterBounds( imposter, baseRotationRad )
		: { width: 0, height: 0 };

	// Determine main and cross dimensions based on direction
	let mainDim, crossDim;
	if ( direction === 'horizontal' ) {
		mainDim = imposterBounds.width;
		crossDim = imposterBounds.height;
	} else {
		mainDim = imposterBounds.height;
		crossDim = imposterBounds.width;
	}

	// No clamping - trust the input values
	const clampedMainOffset = mainOffset;
	const clampedCrossOffset = crossOffset;

	// Build position array
	const positions = [];

	// Center the grid around origin (center cell at 0,0)
	const centerRow = Math.floor( rows / 2 );
	const centerCol = Math.floor( cols / 2 );

	for ( let row = 0; row < rows; row++ ) {
		for ( let col = 0; col < cols; col++ ) {
			// Compute position relative to center
			const rowOffset = row - centerRow;
			const colOffset = col - centerCol;

			let x, y;
			if ( direction === 'horizontal' ) {
				// Horizontal: main axis is X (columns spread horizontally)
				// Rows stack vertically (cross axis Y)
				// Masonry offsets alternate rows along main axis (X)
				// Apply offset to even rows (0, 2) so center row (1) is aligned
				const masonry = ( row % 2 === 0 ) ? masonryOffset : 0;
				x = colOffset * clampedMainOffset + masonry;
				y = rowOffset * clampedCrossOffset;
			} else {
				// Vertical: main axis is Y (rows spread vertically)
				// Columns stack horizontally (cross axis X)
				// Masonry offsets alternate columns along main axis (Y)
				// Apply offset to even columns (0, 2) so center column (1) is aligned
				const masonry = ( col % 2 === 0 ) ? masonryOffset : 0;
				x = colOffset * clampedCrossOffset;
				y = rowOffset * clampedMainOffset + masonry;
			}

			// Compute rotation for this cell
			// Flip adjacent alternates along the MAIN axis:
			// - Horizontal: main axis is columns (X), so flip even columns
			// - Vertical: main axis is rows (Y), so flip even rows
			let cellRotation = baseRotationRad;
			if ( flipAdjacent ) {
				const flipIndex = direction === 'horizontal' ? col : row;
				if ( flipIndex % 2 === 0 ) {
					cellRotation += Math.PI; // 180 degrees for even indices along main axis
				}
			}

			positions.push( {
				x,
				y,
				rotation: cellRotation,
				row,
				col
			} );
		}
	}

	return {
		positions,
		clampedMainOffset,
		clampedCrossOffset,
		imposterBounds
	};
}

/**
 * Transform a set of points by position and rotation.
 * Points are centered, rotated, then translated to grid position.
 * The center is added back so that grid position (0,0) with rotation 0 preserves original points.
 * Grid translation is applied relative to center, not to the rotated position.
 *
 * @param {Array<{x: number, y: number}>} points
 * @param {number} translateX - Grid offset X (0 for center cell)
 * @param {number} translateY - Grid offset Y (0 for center cell)
 * @param {number} rotation - Radians
 * @param {{x: number, y: number}} center - Rotation center (part centroid)
 * @returns {Array<{x: number, y: number}>}
 */
export function transformPoints( points, translateX, translateY, rotation, center = { x: 0, y: 0 } ) {
	const cos = Math.cos( rotation );
	const sin = Math.sin( rotation );

	return points.map( p => {
		// Translate to origin (relative to center)
		const dx = p.x - center.x;
		const dy = p.y - center.y;

		// Rotate around origin
		const rx = dx * cos - dy * sin;
		const ry = dx * sin + dy * cos;

		// Translate back to center position, then apply grid offset
		// Grid offset is applied to center position, so all cells align by their centers
		return {
			x: rx + center.x + translateX,
			y: ry + center.y + translateY
		};
	} );
}

/**
 * Generate all grid instances of a contour set.
 * @param {Object} options
 * @param {Array<{points: Array<{x, y}>, isHole?: boolean, layer?: string}>} options.contours - Original contours
 * @param {Array<{x, y, rotation}>} options.positions - Grid positions
 * @param {{x: number, y: number}} options.center - Part center for rotation
 * @returns {Array<{points: Array<{x, y}>, isHole?: boolean, gridIndex: number, layer?: string}>}
 */
export function generateGridContours( options ) {
	const { contours, positions, center = { x: 0, y: 0 } } = options;

	const result = [];

	for ( let i = 0; i < positions.length; i++ ) {
		const pos = positions[ i ];

		for ( const contour of contours ) {
			const transformed = transformPoints(
				contour.points,
				pos.x,
				pos.y,
				pos.rotation,
				center
			);

			result.push( {
				points: transformed,
				isHole: contour.isHole || false,
				gridIndex: i,
				layer: contour.layer
			} );
		}
	}

	return result;
}

/**
 * Generate imposter shapes for each grid position.
 * @param {Object} options
 * @param {Object} options.imposter - Imposter with points and center
 * @param {Array<{x, y, rotation}>} options.positions - Grid positions
 * @param {{x: number, y: number}} [options.center] - Override rotation center (defaults to imposter.center)
 * @returns {Array<{points: Array<{x, y}>, gridIndex: number}>}
 */
export function generateGridImposters( options ) {
	const { imposter, positions, center: centerOverride } = options;

	if ( !imposter || !imposter.points ) return [];

	const result = [];
	// Use provided center override, or fall back to imposter's center
	const center = centerOverride || imposter.center || { x: 0, y: 0 };

	for ( let i = 0; i < positions.length; i++ ) {
		const pos = positions[ i ];

		const transformed = transformPoints(
			imposter.points,
			pos.x,
			pos.y,
			pos.rotation,
			center
		);

		result.push( {
			points: transformed,
			gridIndex: i
		} );
	}

	return result;
}

/**
 * Optimize circle imposter - hexagonal close packing.
 * Fully analytic solution.
 */
function optimizeCircle( imposter, minSpacing, direction ) {
	const radius = imposter.radius;
	const diameter = 2 * radius;
	const mainOffset = diameter + minSpacing;

	// Hexagonal packing: rows offset by half, cross spacing is sqrt(3)/2
	return {
		rotation: 0,
		mainOffset: mainOffset,
		crossOffset: mainOffset * Math.sqrt( 3 ) / 2,
		masonryOffset: mainOffset / 2,
		flipAdjacent: false
	};
}

/**
 * Optimize box imposter - use 0 degree rotation.
 * Box imposters are already minimum bounding boxes; rotating 90° just swaps dimensions
 * with identical total area. Default to 0° for stability.
 */
function optimizeBox( imposter, minSpacing, direction ) {
	// Box imposter at 0 degrees is already optimal
	const bounds = getImposterBounds( imposter, 0 );

	// Assign main/cross based on direction
	let mainDim, crossDim;
	if ( direction === 'horizontal' ) {
		mainDim = bounds.width;
		crossDim = bounds.height;
	} else {
		mainDim = bounds.height;
		crossDim = bounds.width;
	}

	return {
		rotation: 0,
		mainOffset: mainDim + minSpacing,
		crossOffset: crossDim + minSpacing,
		masonryOffset: 0,
		flipAdjacent: false
	};
}

/**
 * Optimize hex imposter - golden section search over 60 degree period.
 */
function optimizeHex( imposter, minSpacing, direction ) {
	// 1. Find rotation for "Pointy Top" orientation (Height > Width).
	// This ensures vertical side edges for horizontal stacking.
	// We assume input is a regular hexagon. Iterate edges to find alignment to vertical.
	
	let bestRotation = 0;
	let maxAspectRatio = -Infinity; // We want max H/W (Pointy Top)
	
	const n = imposter.points.length;
	// Test aligning each edge to vertical
	for ( let i = 0; i < n; i++ ) {
		const p1 = imposter.points[ i ];
		const p2 = imposter.points[ ( i + 1 ) % n ];
		const dx = p2.x - p1.x;
		const dy = p2.y - p1.y;
		const angle = Math.atan2( dy, dx );
		
		// Target angle for edge is 90 degrees (vertical)
		const rot = Math.PI / 2 - angle;
		
		const bounds = getImposterBounds( imposter, rot );
		const aspect = bounds.height / bounds.width;
		
		if ( aspect > maxAspectRatio ) {
			maxAspectRatio = aspect;
			bestRotation = rot;
		}
	}

	let mainOffset, crossOffset, masonryOffset;
	let finalRotation = bestRotation;

	if ( direction === 'horizontal' ) {
		// Honeycomb: Pointy Top hexes (vertical edges on sides).
		// Rows stack horizontally.
		// Row 0: [Hex] [Hex] ... (Horizontal spacing = Width)
		// Row 1: Shifted by Width/2.
		// Vertical spacing = 0.75 * Height (nesting).
		const bounds = getImposterBounds( imposter, finalRotation );

		mainOffset = bounds.width + minSpacing;
		crossOffset = bounds.height * 0.75 + minSpacing;
		masonryOffset = mainOffset / 2;
	} else {
		// Vertical direction: Flat Top hexes (horizontal edges on top/bottom).
		// Rotate 30° (π/6) from Pointy Top to get Flat Top orientation.
		// This swaps width/height roles for proper vertical honeycomb.
		finalRotation = bestRotation + Math.PI / 6;
		const bounds = getImposterBounds( imposter, finalRotation );

		// Cols stack vertically along Y (main axis).
		// Rows offset horizontally by crossOffset.
		// Masonry shifts alternate columns by half the main spacing.
		mainOffset = bounds.height + minSpacing; // Spacing along Y (Main)
		crossOffset = bounds.width * 0.75 + minSpacing; // Spacing along X (Cross)
		masonryOffset = mainOffset / 2;
	}

	return {
		rotation: finalRotation * 180 / Math.PI,
		mainOffset: mainOffset,
		crossOffset: crossOffset,
		masonryOffset: masonryOffset,
		flipAdjacent: false
	};
}

/**
 * Perpendicular distance from point to line.
 */
function pointToLineDistance( p, lineA, lineB ) {
	const dx = lineB.x - lineA.x;
	const dy = lineB.y - lineA.y;
	const lenSq = dx * dx + dy * dy;
	if ( lenSq < 1e-20 ) {
		return Math.sqrt( ( p.x - lineA.x ) ** 2 + ( p.y - lineA.y ) ** 2 );
	}
	const t = ( ( p.x - lineA.x ) * dx + ( p.y - lineA.y ) * dy ) / lenSq;
	const projX = lineA.x + t * dx;
	const projY = lineA.y + t * dy;
	return Math.sqrt( ( p.x - projX ) ** 2 + ( p.y - projY ) ** 2 );
}

/**
 * Optimize triangle imposter for tessellating strips.
 * Triangles tessellate with flip-adjacent: △ ▽ △ ▽
 * Center-to-center spacing is half the base width.
 */
function optimizeTriangle( imposter, minSpacing, direction ) {
	// Triangle imposter has pre-computed: longestEdgeIndex, edges[], height
	if ( !imposter.edges ) {
		throw new Error( "Imposter missing 'edges' property. Ensure computeMinBoundingTriangle returns edges." );
	}
	if ( imposter.longestEdgeIndex === undefined ) {
		throw new Error( "Imposter missing 'longestEdgeIndex' property." );
	}
	if ( imposter.height === undefined ) {
		throw new Error( "Imposter missing 'height' property." );
	}

	const longestEdge = imposter.edges[ imposter.longestEdgeIndex ];
	if ( !longestEdge ) {
		throw new Error( `Invalid longestEdgeIndex ${imposter.longestEdgeIndex} for edges length ${imposter.edges.length}` );
	}

	const baseLen = longestEdge.length;
	const height = imposter.height;

	// Calculate apex projection 'p' and center projection 'cx' relative to base
	// Vertices of base are p1 and p2. Apex is the 3rd point.
	const p1 = longestEdge.p1;
	const p2 = longestEdge.p2;
	
	// Find p3 (apex)
	let p3 = null;
	for ( const p of imposter.points ) {
		if ( p !== p1 && p !== p2 ) {
			p3 = p;
			break;
		}
	}
	
	// Unit vector of base
	const dx = p2.x - p1.x;
	const dy = p2.y - p1.y;
	const lenSq = dx * dx + dy * dy;
	
	// Project (p3 - p1) onto base to get 'p'
	// t = (p3-p1) . (p2-p1) / |p2-p1|
	// But we work in local scalar coords on the line.
	// p_proj = dot(p3-p1, base_dir)
	const p_val = ( ( p3.x - p1.x ) * dx + ( p3.y - p1.y ) * dy ) / Math.sqrt( lenSq );
	
	// Project (center - p1) onto base to get 'cx'
	const center = imposter.center;
	const cx = ( ( center.x - p1.x ) * dx + ( center.y - p1.y ) * dy ) / Math.sqrt( lenSq );
	
	// Optimal spacing formula for flip-adjacent parallel edges
	// S >= max( b + p - 2cx, 2cx - p ) + spacing
	const term1 = baseLen + p_val - 2 * cx;
	const term2 = 2 * cx - p_val;
	const optimalSpacing = Math.max( term1, term2 ) + minSpacing;

	// Compute rotation to align longest edge (base) with main axis
	const edgeAngle = Math.atan2( dy, dx );
	// For horizontal: want base at 0°, for vertical: want base at 90°
	const targetAngle = direction === 'horizontal' ? 0 : Math.PI / 2;
	const rotation = ( targetAngle - edgeAngle ) * 180 / Math.PI;

	return {
		rotation: rotation,
		mainOffset: optimalSpacing,
		crossOffset: height + minSpacing,
		masonryOffset: 0,
		flipAdjacent: true
	};
}

/**
 * Optimize trapezoid imposter - use 0 degree rotation.
 * Trapezoid imposters are already aligned to the part.
 * Enable flipAdjacent unless trapezoid is degenerate (rectangle).
 *
 * When flip-adjacent is enabled, trapezoids interlock:
 * - Normal trapezoid: wide bottom, narrow top
 * - Flipped trapezoid: narrow bottom (was top), wide top (was bottom)
 * - Placed side by side, the slanted edges nest together
 *
 * The optimal spacing between centerlines is the average of the parallel edges:
 * mainOffset = (bottomWidth + topWidth) / 2 + minSpacing
 */
function optimizeTrapezoid( imposter, minSpacing, direction ) {
	const pts = imposter.points;

	// For vertical direction, rotate 90° so parallel edges stack vertically
	const baseRotation = direction === 'vertical' ? 90 : 0;
	const baseRotationRad = baseRotation * Math.PI / 180;

	const bounds = getImposterBounds( imposter, baseRotationRad );

	// After rotation, bounds gives us the new width/height.
	// For horizontal: main axis is X, so mainDim = width
	// For vertical: main axis is Y, so mainDim = height
	let mainDim, crossDim;
	if ( direction === 'horizontal' ) {
		mainDim = bounds.width;
		crossDim = bounds.height;
	} else {
		// Vertical: main axis is Y
		// After 90° rotation, the original width is now height
		mainDim = bounds.height;
		crossDim = bounds.width;
	}

	// Analyze trapezoid geometry (at original orientation)
	let isRectangle = false;

	if ( pts && pts.length === 4 ) {
		// Trapezoid vertices: 0=bottom-left, 1=bottom-right, 2=top-right, 3=top-left
		// Parallel edges are 0-1 (bottom) and 3-2 (top)

		const bottomWidth = Math.abs( pts[ 1 ].x - pts[ 0 ].x );
		const topWidth = Math.abs( pts[ 2 ].x - pts[ 3 ].x );

		// Rectangle if parallel edges are equal length
		const tolerance = 1e-6;
		isRectangle = Math.abs( bottomWidth - topWidth ) < tolerance;
	}

	if ( isRectangle ) {
		// No flip benefit for rectangles
		return {
			rotation: baseRotation,
			mainOffset: mainDim + minSpacing,
			crossOffset: crossDim + minSpacing,
			masonryOffset: 0,
			flipAdjacent: false
		};
	}

	// Use generic separation solver for optimal nesting of flipped trapezoids
	const center = imposter.center || { x: 0, y: 0 };

	// Apply base rotation to points (this matches what will be rendered)
	const cos = Math.cos( baseRotationRad );
	const sin = Math.sin( baseRotationRad );
	const rotatedPoints = pts.map( p => {
		const dx = p.x - center.x;
		const dy = p.y - center.y;
		return {
			x: dx * cos - dy * sin,
			y: dx * sin + dy * cos
		};
	} );

	// computeSeparation slides along X axis to find separation (assumes CCW winding)
	// For horizontal: main axis is X, use rotated points directly
	// For vertical: main axis is Y, swap x/y so computeSeparation computes Y separation
	//               Swapping x/y reverses winding, so also reverse point order to restore CCW
	const inputPoints = direction === 'vertical'
		? rotatedPoints.map( p => ( { x: p.y, y: p.x } ) ).reverse()
		: rotatedPoints;

	// Flip 180° = negate both x and y (IDENTICAL logic for both directions)
	const slidingPoints = inputPoints.map( p => ( { x: -p.x, y: -p.y } ) );
	let optimalSpacing = computeSeparation( inputPoints, slidingPoints, minSpacing );

	// Ensure valid spacing (fallback to bounding box dimension if calculation fails)
	if ( !isFinite( optimalSpacing ) || optimalSpacing < minSpacing ) {
		optimalSpacing = mainDim + minSpacing;
	}

	return {
		rotation: baseRotation,
		mainOffset: optimalSpacing,
		crossOffset: crossDim + minSpacing,
		masonryOffset: 0,
		flipAdjacent: true
	};
}

/**
 * Optimize grid spacing parameters for minimum total area.
 * @param {Object} imposter - Imposter from computeBoundingImposter
 * @param {number} minSpacing - Minimum gap between parts (mm)
 * @param {string} direction - 'horizontal' or 'vertical'
 * @param {string} imposterType - 'box', 'circle', 'tri', 'trapezoid', 'hex'
 * @returns {{rotation: number, mainOffset: number, crossOffset: number, masonryOffset: number, flipAdjacent: boolean}}
 */
export function optimizeGridSpacing( imposter, minSpacing, direction, imposterType ) {
	if ( !imposter ) {
		return {
			rotation: 0,
			mainOffset: minSpacing,
			crossOffset: minSpacing,
			masonryOffset: 0,
			flipAdjacent: false
		};
	}

	switch ( imposterType ) {
		case 'circle':
			return optimizeCircle( imposter, minSpacing, direction );
		case 'box':
			return optimizeBox( imposter, minSpacing, direction );
		case 'hex':
			return optimizeHex( imposter, minSpacing, direction );
		case 'trapezoid':
			return optimizeTrapezoid( imposter, minSpacing, direction );
		case 'triangle':
			return optimizeTriangle( imposter, minSpacing, direction );
		default:
			return optimizeBox( imposter, minSpacing, direction );
	}
}
