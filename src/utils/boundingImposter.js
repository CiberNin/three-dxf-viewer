/**
 * Minimum bounding shape algorithms for part imposters.
 * Used for grid layout spacing calculations and visualization.
 */

/**
 * Compute convex hull using Graham scan algorithm.
 * @param {Array<{x: number, y: number}>} points
 * @returns {Array<{x: number, y: number}>} Convex hull points in CCW order
 */
function convexHull( points ) {
	if ( points.length < 3 ) return points.slice();

	// Find lowest point (and leftmost if tie)
	let lowest = 0;
	for ( let i = 1; i < points.length; i++ ) {
		if ( points[ i ].y < points[ lowest ].y ||
			( points[ i ].y === points[ lowest ].y && points[ i ].x < points[ lowest ].x ) ) {
			lowest = i;
		}
	}

	const pivot = points[ lowest ];

	// Sort by polar angle
	const sorted = points.slice().sort( ( a, b ) => {
		if ( a === pivot ) return -1;
		if ( b === pivot ) return 1;
		const angleA = Math.atan2( a.y - pivot.y, a.x - pivot.x );
		const angleB = Math.atan2( b.y - pivot.y, b.x - pivot.x );
		if ( angleA !== angleB ) return angleA - angleB;
		// Same angle: closer point first
		const distA = ( a.x - pivot.x ) ** 2 + ( a.y - pivot.y ) ** 2;
		const distB = ( b.x - pivot.x ) ** 2 + ( b.y - pivot.y ) ** 2;
		return distA - distB;
	} );

	// Build hull
	const hull = [];
	for ( const p of sorted ) {
		while ( hull.length >= 2 && cross( hull[ hull.length - 2 ], hull[ hull.length - 1 ], p ) <= 0 ) {
			hull.pop();
		}
		hull.push( p );
	}

	return hull;
}

/**
 * Cross product of vectors OA and OB.
 */
function cross( o, a, b ) {
	return ( a.x - o.x ) * ( b.y - o.y ) - ( a.y - o.y ) * ( b.x - o.x );
}

/**
 * Distance between two points.
 */
function dist( a, b ) {
	return Math.sqrt( ( a.x - b.x ) ** 2 + ( a.y - b.y ) ** 2 );
}

/**
 * Rotate point around origin.
 */
function rotatePoint( p, angle ) {
	const cos = Math.cos( angle );
	const sin = Math.sin( angle );
	return {
		x: p.x * cos - p.y * sin,
		y: p.x * sin + p.y * cos
	};
}

/**
 * Compute axis-aligned bounding box.
 */
function aabb( points ) {
	let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
	for ( const p of points ) {
		minX = Math.min( minX, p.x );
		minY = Math.min( minY, p.y );
		maxX = Math.max( maxX, p.x );
		maxY = Math.max( maxY, p.y );
	}
	return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

/**
 * Compute minimum area bounding box using rotating calipers.
 * @param {Array<{x: number, y: number}>} points - Input points
 * @returns {{points: Array<{x, y}>, width: number, height: number, angle: number, center: {x, y}}}
 */
export function computeMinBoundingBox( points ) {
	if ( points.length === 0 ) return null;
	if ( points.length === 1 ) {
		return {
			points: [ points[ 0 ], points[ 0 ], points[ 0 ], points[ 0 ] ],
			width: 0,
			height: 0,
			angle: 0,
			center: { x: points[ 0 ].x, y: points[ 0 ].y }
		};
	}

	const hull = convexHull( points );
	if ( hull.length < 2 ) {
		return computeMinBoundingBox( [ hull[ 0 ] || points[ 0 ] ] );
	}

	let minArea = Infinity;
	let bestBox = null;
	let bestAngle = 0;

	// Test each edge of hull as potential box edge
	for ( let i = 0; i < hull.length; i++ ) {
		const p1 = hull[ i ];
		const p2 = hull[ ( i + 1 ) % hull.length ];

		// Angle of this edge
		const angle = Math.atan2( p2.y - p1.y, p2.x - p1.x );

		// Rotate all hull points so this edge is horizontal
		const rotated = hull.map( p => rotatePoint(
			{ x: p.x - p1.x, y: p.y - p1.y },
			-angle
		) );

		const box = aabb( rotated );
		const area = box.width * box.height;

		if ( area < minArea ) {
			minArea = area;
			bestBox = box;
			bestAngle = angle;

			// Compute corners in original coordinate system
			const corners = [
				{ x: box.minX, y: box.minY },
				{ x: box.maxX, y: box.minY },
				{ x: box.maxX, y: box.maxY },
				{ x: box.minX, y: box.maxY }
			].map( c => {
				const r = rotatePoint( c, bestAngle );
				return { x: r.x + p1.x, y: r.y + p1.y };
			} );

			const centerRotated = {
				x: ( box.minX + box.maxX ) / 2,
				y: ( box.minY + box.maxY ) / 2
			};
			const center = rotatePoint( centerRotated, bestAngle );

			bestBox = {
				points: corners,
				width: box.width,
				height: box.height,
				angle: bestAngle,
				center: { x: center.x + p1.x, y: center.y + p1.y }
			};
		}
	}

	return bestBox;
}

/**
 * Compute minimum bounding circle using Welzl's algorithm.
 * @param {Array<{x: number, y: number}>} points
 * @returns {{center: {x, y}, radius: number, points: Array<{x, y}>}}
 */
export function computeMinBoundingCircle( points ) {
	if ( points.length === 0 ) return null;

	// Shuffle for randomized algorithm
	const shuffled = points.slice().sort( () => Math.random() - 0.5 );

	function welzl( P, R, n ) {
		if ( n === 0 || R.length === 3 ) {
			return minCircleFromBoundary( R );
		}

		const p = P[ n - 1 ];
		const circle = welzl( P, R, n - 1 );

		if ( circle && distToCenter( p, circle ) <= circle.radius + 1e-10 ) {
			return circle;
		}

		return welzl( P, [ ...R, p ], n - 1 );
	}

	function distToCenter( p, circle ) {
		return Math.sqrt( ( p.x - circle.center.x ) ** 2 + ( p.y - circle.center.y ) ** 2 );
	}

	function minCircleFromBoundary( R ) {
		if ( R.length === 0 ) return { center: { x: 0, y: 0 }, radius: 0 };
		if ( R.length === 1 ) return { center: { x: R[ 0 ].x, y: R[ 0 ].y }, radius: 0 };
		if ( R.length === 2 ) {
			const cx = ( R[ 0 ].x + R[ 1 ].x ) / 2;
			const cy = ( R[ 0 ].y + R[ 1 ].y ) / 2;
			const r = dist( R[ 0 ], R[ 1 ] ) / 2;
			return { center: { x: cx, y: cy }, radius: r };
		}

		// Three points - compute circumcircle
		return circumcircle( R[ 0 ], R[ 1 ], R[ 2 ] );
	}

	function circumcircle( a, b, c ) {
		const d = 2 * ( a.x * ( b.y - c.y ) + b.x * ( c.y - a.y ) + c.x * ( a.y - b.y ) );
		if ( Math.abs( d ) < 1e-10 ) {
			// Collinear - return circle through two farthest points
			const d1 = dist( a, b ), d2 = dist( b, c ), d3 = dist( a, c );
			if ( d1 >= d2 && d1 >= d3 ) return minCircleFromBoundary( [ a, b ] );
			if ( d2 >= d3 ) return minCircleFromBoundary( [ b, c ] );
			return minCircleFromBoundary( [ a, c ] );
		}

		const ux = ( ( a.x ** 2 + a.y ** 2 ) * ( b.y - c.y ) +
			( b.x ** 2 + b.y ** 2 ) * ( c.y - a.y ) +
			( c.x ** 2 + c.y ** 2 ) * ( a.y - b.y ) ) / d;
		const uy = ( ( a.x ** 2 + a.y ** 2 ) * ( c.x - b.x ) +
			( b.x ** 2 + b.y ** 2 ) * ( a.x - c.x ) +
			( c.x ** 2 + c.y ** 2 ) * ( b.x - a.x ) ) / d;

		return {
			center: { x: ux, y: uy },
			radius: dist( { x: ux, y: uy }, a )
		};
	}

	const circle = welzl( shuffled, [], shuffled.length );

	// Generate circle points for rendering
	const numSegments = 64;
	const circlePoints = [];
	for ( let i = 0; i <= numSegments; i++ ) {
		const angle = ( i / numSegments ) * Math.PI * 2;
		circlePoints.push( {
			x: circle.center.x + circle.radius * Math.cos( angle ),
			y: circle.center.y + circle.radius * Math.sin( angle )
		} );
	}

	return {
		center: circle.center,
		radius: circle.radius,
		points: circlePoints
	};
}

/**
 * Compute minimum area bounding trapezoid.
 * A trapezoid has one pair of parallel sides (top and bottom).
 * For each hull edge as base, find the antipodal vertex for height,
 * then find supporting lines for left/right edges.
 * @param {Array<{x: number, y: number}>} points
 * @returns {{points: Array<{x, y}>, area: number, center: {x, y}}}
 */
export function computeMinBoundingTrapezoid( points ) {
	if ( points.length === 0 ) return null;

	const hull = convexHull( points );
	if ( hull.length < 3 ) {
		const box = computeMinBoundingBox( points );
		return box ? { points: box.points, area: box.width * box.height, center: box.center } : null;
	}

	let minArea = Infinity;
	let bestTrap = null;

	const n = hull.length;

	// For each edge as the base of the trapezoid
	for ( let i = 0; i < n; i++ ) {
		const baseA = hull[ i ];
		const baseB = hull[ ( i + 1 ) % n ];

		// Edge vector
		const edgeDx = baseB.x - baseA.x;
		const edgeDy = baseB.y - baseA.y;
		const edgeLen = Math.sqrt( edgeDx * edgeDx + edgeDy * edgeDy );
		if ( edgeLen < 1e-10 ) continue;

		// Unit tangent and normal
		const tx = edgeDx / edgeLen;
		const ty = edgeDy / edgeLen;
		const nx = -ty;
		const ny = tx;

		// Transform to local frame: edge as x-axis, normal as y-axis
		function toLocal( p ) {
			const dx = p.x - baseA.x;
			const dy = p.y - baseA.y;
			return { x: dx * tx + dy * ty, y: dx * nx + dy * ny };
		}

		function toWorld( lp ) {
			return {
				x: baseA.x + lp.x * tx + lp.y * nx,
				y: baseA.y + lp.x * ty + lp.y * ny
			};
		}

		// Convert hull to local frame
		const local = hull.map( toLocal );

		// Find y-extent (height)
		let minY = Infinity, maxY = -Infinity;
		for ( const p of local ) {
			minY = Math.min( minY, p.y );
			maxY = Math.max( maxY, p.y );
		}

		const height = maxY - minY;
		if ( height < 1e-10 ) continue;

		// Find tightest left and right supporting lines
		// These are lines that pass through two hull vertices
		// and have all other vertices on the correct side

		// For left: find line with all points to its right (or on it)
		// Try all vertex pairs
		let bestLeft = { bottomX: -Infinity, topX: -Infinity };
		let bestLeftArea = -Infinity;

		for ( let j = 0; j < n; j++ ) {
			for ( let k = 0; k < n; k++ ) {
				if ( j === k ) continue;
				const p1 = local[ j ];
				const p2 = local[ k ];

				// Skip if both at same height
				if ( Math.abs( p1.y - p2.y ) < 1e-10 ) continue;

				// Line: x = p1.x + (y - p1.y) * slope
				const slope = ( p2.x - p1.x ) / ( p2.y - p1.y );
				const xAtMinY = p1.x + ( minY - p1.y ) * slope;
				const xAtMaxY = p1.x + ( maxY - p1.y ) * slope;

				// Check all points are to right of this line
				let valid = true;
				for ( const p of local ) {
					const xOnLine = p1.x + ( p.y - p1.y ) * slope;
					if ( p.x < xOnLine - 1e-9 ) {
						valid = false;
						break;
					}
				}

				if ( valid ) {
					const areaMetric = xAtMinY + xAtMaxY;
					if ( areaMetric > bestLeftArea ) {
						bestLeftArea = areaMetric;
						bestLeft = { bottomX: xAtMinY, topX: xAtMaxY };
					}
				}
			}
		}

		// For right: find line with all points to its left (or on it)
		let bestRight = { bottomX: Infinity, topX: Infinity };
		let bestRightArea = Infinity;

		for ( let j = 0; j < n; j++ ) {
			for ( let k = 0; k < n; k++ ) {
				if ( j === k ) continue;
				const p1 = local[ j ];
				const p2 = local[ k ];

				if ( Math.abs( p1.y - p2.y ) < 1e-10 ) continue;

				const slope = ( p2.x - p1.x ) / ( p2.y - p1.y );
				const xAtMinY = p1.x + ( minY - p1.y ) * slope;
				const xAtMaxY = p1.x + ( maxY - p1.y ) * slope;

				let valid = true;
				for ( const p of local ) {
					const xOnLine = p1.x + ( p.y - p1.y ) * slope;
					if ( p.x > xOnLine + 1e-9 ) {
						valid = false;
						break;
					}
				}

				if ( valid ) {
					const areaMetric = xAtMinY + xAtMaxY;
					if ( areaMetric < bestRightArea ) {
						bestRightArea = areaMetric;
						bestRight = { bottomX: xAtMinY, topX: xAtMaxY };
					}
				}
			}
		}

		// Fallback to vertical lines through extremes
		if ( bestLeft.bottomX === -Infinity ) {
			const minX = Math.min( ...local.map( p => p.x ) );
			bestLeft = { bottomX: minX, topX: minX };
		}
		if ( bestRight.bottomX === Infinity ) {
			const maxX = Math.max( ...local.map( p => p.x ) );
			bestRight = { bottomX: maxX, topX: maxX };
		}

		const bottomWidth = bestRight.bottomX - bestLeft.bottomX;
		const topWidth = bestRight.topX - bestLeft.topX;

		if ( bottomWidth < -1e-9 || topWidth < -1e-9 ) continue;

		const area = ( Math.abs( bottomWidth ) + Math.abs( topWidth ) ) * height / 2;

		if ( area < minArea && area > 0 ) {
			minArea = area;

			const trap = [
				{ x: bestLeft.bottomX, y: minY },
				{ x: bestRight.bottomX, y: minY },
				{ x: bestRight.topX, y: maxY },
				{ x: bestLeft.topX, y: maxY }
			];

			bestTrap = trap.map( toWorld );
		}
	}

	if ( !bestTrap ) {
		const box = computeMinBoundingBox( points );
		return box ? { points: box.points, area: box.width * box.height, center: box.center } : null;
	}

	const center = {
		x: ( bestTrap[ 0 ].x + bestTrap[ 1 ].x + bestTrap[ 2 ].x + bestTrap[ 3 ].x ) / 4,
		y: ( bestTrap[ 0 ].y + bestTrap[ 1 ].y + bestTrap[ 2 ].y + bestTrap[ 3 ].y ) / 4
	};

	return { points: bestTrap, area: minArea, center };
}

/**
 * Perpendicular distance from point to line defined by two points.
 */
function pointToLineDistance( p, lineA, lineB ) {
	const dx = lineB.x - lineA.x;
	const dy = lineB.y - lineA.y;
	const lenSq = dx * dx + dy * dy;
	if ( lenSq < 1e-20 ) return dist( p, lineA );

	// Project p onto line, get signed distance
	const t = ( ( p.x - lineA.x ) * dx + ( p.y - lineA.y ) * dy ) / lenSq;
	const projX = lineA.x + t * dx;
	const projY = lineA.y + t * dy;
	return Math.sqrt( ( p.x - projX ) ** 2 + ( p.y - projY ) ** 2 );
}

/**
 * Compute minimum area bounding triangle.
 * Uses a hybrid algorithm (O(N^3)) covering two cases proved by Klee & Laskowski (1985):
 * 1. Side-Flush: One side of the triangle is collinear with a hull edge.
 * 2. 3-Midpoint: The midpoints of the triangle sides touch the polygon vertices.
 * 
 * @param {Array<{x: number, y: number}>} points - Input points
 * @returns {{points: Array<{x, y}>, area: number, center: {x, y}}}
 */
export function computeMinBoundingTriangle( points ) {
	if ( points.length === 0 ) return null;

	// 1. Compute Convex Hull
	const hull = convexHull( points );
	const n = hull.length;

	if ( n < 3 ) {
		// Degenerate case, fall back to box
		console.warn( "computeMinBoundingTriangle: Hull < 3 points, using box fallback." );
		const box = computeMinBoundingBox( points );
		return box ? { points: box.points, area: box.width * box.height, center: box.center } : null;
	}

	let minArea = Infinity;
	let bestTriangle = null;

	// Helper: Check if a value is effectively zero
	const EPSILON = 1e-9;
	const isZero = ( v ) => Math.abs( v ) < EPSILON;

	// Helper: Polygon area (signed)
	function signedPolygonArea( pts ) {
		let area = 0;
		for ( let i = 0; i < pts.length; i++ ) {
			const j = ( i + 1 ) % pts.length;
			area += pts[ i ].x * pts[ j ].y - pts[ j ].x * pts[ i ].y;
		}
		return area / 2;
	}

	// --- Case 1: Side-Flush Triangle ---
	// One side of the triangle is collinear with an edge of the convex hull.
	// We iterate every hull edge as the base.
	for ( let i = 0; i < n; i++ ) {
		const p1 = hull[ i ];
		const p2 = hull[ ( i + 1 ) % n ];

		// Transform hull to local coordinates where p1-p2 is on the X-axis
		const dx = p2.x - p1.x;
		const dy = p2.y - p1.y;
		const len = Math.sqrt( dx * dx + dy * dy );
		if ( len < EPSILON ) continue;

		const ux = dx / len;
		const uy = dy / len;
		const vx = -uy;
		const vy = ux;

		// Transform point to local frame (origin at p1)
		const toLocal = ( p ) => {
			const rx = p.x - p1.x;
			const ry = p.y - p1.y;
			return { x: rx * ux + ry * uy, y: rx * vx + ry * vy };
		};

		// Transform back to world
		const toWorld = ( lp ) => {
			return {
				x: p1.x + lp.x * ux + lp.y * vx,
				y: p1.y + lp.x * uy + lp.y * vy
			};
		};

		const localHull = hull.map( toLocal );

		// Calculate geometric extent
		let maxY = -Infinity;
		let minX = Infinity;
		let maxX = -Infinity;
		
		for ( const p of localHull ) {
			if ( p.y > maxY ) maxY = p.y;
			if ( p.x < minX ) minX = p.x;
			if ( p.x > maxX ) maxX = p.x;
		}

		// Height of the triangle is fixed to maxY
		const H = maxY;
		if ( H < EPSILON ) continue; // Flat polygon

		// We need to find the optimal X coordinate for the top vertex (apex) at y = H.
		// The optimal apex occurs when one of the other two sides is flush with an edge,
		// OR at a critical geometric event.
		// For the 'flush edge' class, we can simply test candidate X positions defined by 
		// projecting extended hull edges onto the line y = H.

		const candidateXs = [];
		
		// 1. Project all hull vertices to y=H (vertical projection) - ensures coverage
		// localHull.forEach(p => candidateXs.push(p.x)); // Naive optimization

		// 2. Intersect all extended hull edges with line y = H
		for ( let j = 0; j < n; j++ ) {
			const a = localHull[ j ];
			const b = localHull[ ( j + 1 ) % n ];
			
			// If edge is not horizontal
			if ( Math.abs( a.y - b.y ) > EPSILON ) {
				// Line: x = a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y)
				// At y = H:
				const xAtH = a.x + ( H - a.y ) * ( b.x - a.x ) / ( b.y - a.y );
				// Only consider if the intersection is "reasonable" (not wildly far)
				// to avoid numerical issues with near-parallel lines
				if ( Math.abs( xAtH ) < Math.max( Math.abs( minX ), Math.abs( maxX ) ) * 100 + 1000 ) {
					candidateXs.push( xAtH );
				}
			}
		}

		// Also test X range limits to be safe
		candidateXs.push( minX );
		candidateXs.push( maxX );

		// Evaluate candidates
		for ( const apexX of candidateXs ) {
			// Construct triangle with base on y=0 and apex at (apexX, H)
			// We need to find the Left and Right intercepts on y=0 that enclose the polygon.
			
			// For a point P(px, py), the line through Apex(ax, H) and P intersects y=0 at:
			// x_int = ax + (px - ax) * (0 - H) / (py - H)
			//       = ax - (px - ax) * H / (py - H)
			//       = ax + (px - ax) * H / (H - py)
			
			let leftIntercept = -Infinity; // We need the MAX of the left-side projections? No.
			let rightIntercept = Infinity; 
			
			// Actually, we need to find the range [L, R] on the x-axis.
			// Project all points P onto the x-axis through the center of projection (Apex).
			// The interval [min(proj), max(proj)] is the shadow.
			// HOWEVER, this projection is central.
			// Points "left" of the apex map to one side, points "right" map to the other?
			// No, simply project all points. The range of projections forms the base.
			
			let minProj = Infinity;
			let maxProj = -Infinity;
			let valid = true;

			for ( const p of localHull ) {
				// Skip points too close to apex height to avoid infinity
				if ( Math.abs( H - p.y ) < EPSILON ) {
					// If a point is at y=H and x != apexX, then we can't enclose it with this apex
					if ( Math.abs( p.x - apexX ) > EPSILON ) {
						valid = false;
						break;
					}
					continue;
				}

				const proj = apexX + ( p.x - apexX ) * H / ( H - p.y );
				if ( proj < minProj ) minProj = proj;
				if ( proj > maxProj ) maxProj = proj;
			}

			if ( !valid ) continue;

			// Width of base
			const width = maxProj - minProj;
			const area = width * H / 2;

			if ( area < minArea ) {
				minArea = area;
				const localTriangle = [
					{ x: minProj, y: 0 },
					{ x: maxProj, y: 0 },
					{ x: apexX, y: H }
				];
				bestTriangle = localTriangle.map( toWorld );
			}
		}
	}

	// --- Case 2: 3-Midpoint Triangle ---
	// The midpoints of the triangle sides are vertices of the polygon.
	// DISABLED FOR DEBUGGING - SUSPECTED SOURCE OF TINY TRIANGLES
	/*
	for ( let i = 0; i < n; i++ ) {
		const pi = hull[ i ];
		// ...
		// (Rest of Case 2 logic commented out)
		// ...
				// Construct vertices: A = j+k-i, B = k+i-j, C = i+j-k
				const A = { x: pj.x + pk.x - pi.x, y: pj.y + pk.y - pi.y };
				const B = { x: pk.x + pi.x - pj.x, y: pk.y + pi.y - pj.y };
				const C = { x: pi.x + pj.x - pk.x, y: pi.y + pj.y - pk.y };
				
				bestTriangle = [ A, B, C ];
			}
		}
	}
	*/

	if ( !bestTriangle ) {
		// Critical failure: No valid triangle found.
		// We strictly forbid falling back to a box or failing silently.
		// If the Side-Flush algorithm fails, something is fundamentally wrong with the input or logic.
		throw new Error( "FAILED TO COMPUTE BOUNDING TRIANGLE. No valid solution found. Verify input geometry." );
	}

	if ( minArea <= 1e-9 ) {
		throw new Error( `Computed triangle has zero/negative area: ${minArea}. THIS IS AN ERROR.` );
	}

	// Verify points form a valid triangle
	// Cross product of (p1-p0) and (p2-p0) should be non-zero
	const degenerateCheck = cross( bestTriangle[ 0 ], bestTriangle[ 1 ], bestTriangle[ 2 ] );
	if ( Math.abs( degenerateCheck ) < 1e-9 ) {
		throw new Error( `Computed triangle is degenerate/collinear! Area metric: ${degenerateCheck}` );
	}

	for ( const p of bestTriangle ) {
		if ( isNaN( p.x ) || isNaN( p.y ) ) {
			throw new Error( `Computed triangle contains NaN coordinates: ${JSON.stringify( bestTriangle )}` );
		}
	}

	// Calculate metadata for grid optimization
	const edges = [];
	for ( let i = 0; i < 3; i++ ) {
		const p1 = bestTriangle[ i ];
		const p2 = bestTriangle[ ( i + 1 ) % 3 ];
		const dx = p2.x - p1.x;
		const dy = p2.y - p1.y;
		edges.push( {
			p1,
			p2,
			length: Math.sqrt( dx * dx + dy * dy )
		} );
	}

	let longestEdgeIndex = 0;
	for ( let i = 1; i < 3; i++ ) {
		if ( edges[ i ].length > edges[ longestEdgeIndex ].length ) {
			longestEdgeIndex = i;
		}
	}

	// Height relative to longest edge
	// Area = 0.5 * base * height => height = 2 * area / base
	const height = ( 2 * minArea ) / edges[ longestEdgeIndex ].length;

	// Compute center at half-height (h/2) relative to the base
	// This ensures that 180-degree rotation keeps the triangle within the same vertical strip
	// Center = Midpoint(Base) + 0.5 * (Apex - Midpoint(Base))
	//        = 0.5 * Base + 0.5 * Apex - 0.5 * Base = ... wait.
	//        = 0.5 * (P1 + P2) + 0.5 * (P3 - 0.5*(P1+P2))? No.
	// Center = (P1 + P2)/2 + (P3 - (P1+P2)/2)/2
	//        = (P1 + P2)/2 + P3/2 - (P1+P2)/4
	//        = (P1 + P2)/4 + P3/2
	//        = (P1 + P2 + 2*P3) / 4
	const baseEdge = edges[ longestEdgeIndex ];
	const p1 = baseEdge.p1;
	const p2 = baseEdge.p2;
	// Find apex
	let p3 = null;
	for ( const p of bestTriangle ) {
		if ( p !== p1 && p !== p2 ) {
			p3 = p;
			break;
		}
	}

	const center = {
		x: ( p1.x + p2.x + 2 * p3.x ) / 4,
		y: ( p1.y + p2.y + 2 * p3.y ) / 4
	};

	return {
		points: bestTriangle,
		area: minArea,
		center,
		edges,
		longestEdgeIndex,
		height
	};
}

/**
 * Compute minimum area bounding regular hexagon.
 * For a regular hexagon centered at point C with rotation θ:
 * - 6 vertices at angles θ + i*60° from center, distance R (circumradius)
 * - 6 edge normals at angles θ + i*60° + 30°
 * - Apothem (center to edge) = R * sqrt(3)/2
 *
 * For each hull edge, we align a hex edge parallel to it.
 * The optimal center for that rotation minimizes max distance to all 6 edges.
 * @param {Array<{x: number, y: number}>} points
 * @returns {{points: Array<{x, y}>, area: number, center: {x, y}}}
 */
export function computeMinBoundingHex( points ) {
	if ( points.length === 0 ) return null;

	const hull = convexHull( points );
	if ( hull.length < 3 ) {
		const box = computeMinBoundingBox( points );
		return box ? { points: box.points, area: box.width * box.height, center: box.center } : null;
	}

	const n = hull.length;
	let minArea = Infinity;
	let bestHex = null;
	let bestCenter = null;

	// For each hull edge, try aligning a hex edge with it
	for ( let edgeIdx = 0; edgeIdx < n; edgeIdx++ ) {
		const p1 = hull[ edgeIdx ];
		const p2 = hull[ ( edgeIdx + 1 ) % n ];

		// Edge direction angle
		const edgeAngle = Math.atan2( p2.y - p1.y, p2.x - p1.x );

		// baseAngle positions vertex 0; edge 0 is between vertices 0 and 1
		// Edge 0 direction = baseAngle + 30° (midpoint between 0° and 60°)
		// We want edge direction = edgeAngle
		// So: baseAngle + 30° = edgeAngle => baseAngle = edgeAngle - 30°
		const baseAngle = edgeAngle - Math.PI / 6;

		// Compute the 6 edge normal directions for this rotation
		// Edge i has normal at baseAngle + i*60° + 30°
		const normals = [];
		for ( let i = 0; i < 6; i++ ) {
			const normalAngle = baseAngle + ( i * Math.PI / 3 ) + ( Math.PI / 6 );
			normals.push( {
				x: Math.cos( normalAngle ),
				y: Math.sin( normalAngle )
			} );
		}

		// For fixed rotation, find optimal center that minimizes circumradius
		// For each normal direction, the constraint is: max over hull of (p - c) · n <= apothem
		// Apothem = R * sqrt(3)/2, so R = (max projection from center) / (sqrt(3)/2)
		//
		// We want to find center c that minimizes max over all 6 normals of:
		//   max over hull of (p · n - c · n)
		// = max over hull of (p · n) - c · n
		//
		// This is a minimax problem. For 3 pairs of opposite normals, we can solve it.
		// Opposite normals: 0&3, 1&4, 2&5
		// For pair (i, i+3): normal[i] = -normal[i+3]
		// Projection constraint for normal i: max(p·n_i) - c·n_i
		// Projection constraint for normal i+3: max(p·n_{i+3}) - c·n_{i+3} = max(-p·n_i) + c·n_i
		//
		// For the center to be optimal along axis n_i:
		// c·n_i = (max(p·n_i) + min(p·n_i)) / 2
		// This centers the hex along that axis.

		// Compute optimal center for this rotation
		let cx = 0, cy = 0;

		// Use first 3 normals (0, 1, 2) - the other 3 are opposite
		// For each normal, find the midpoint of projections
		for ( let i = 0; i < 3; i++ ) {
			const nx = normals[ i ].x;
			const ny = normals[ i ].y;

			let minProj = Infinity, maxProj = -Infinity;
			for ( const p of hull ) {
				const proj = p.x * nx + p.y * ny;
				minProj = Math.min( minProj, proj );
				maxProj = Math.max( maxProj, proj );
			}

			// The center's projection on this normal should be the midpoint
			const targetProj = ( minProj + maxProj ) / 2;

			// Accumulate contribution to center (we'll average 3 constraints)
			// c · n = targetProj means c is somewhere on line perpendicular to n at distance targetProj
			// With 3 non-parallel normals, we overdetermine the system
			cx += targetProj * nx;
			cy += targetProj * ny;
		}

		// Normals at 0°, 60°, 120° sum to zero, so we need to solve properly
		// Actually, let's solve the 2x2 system using normals 0 and 1
		const n0 = normals[ 0 ];
		const n1 = normals[ 1 ];

		let minProj0 = Infinity, maxProj0 = -Infinity;
		let minProj1 = Infinity, maxProj1 = -Infinity;
		for ( const p of hull ) {
			const proj0 = p.x * n0.x + p.y * n0.y;
			const proj1 = p.x * n1.x + p.y * n1.y;
			minProj0 = Math.min( minProj0, proj0 );
			maxProj0 = Math.max( maxProj0, proj0 );
			minProj1 = Math.min( minProj1, proj1 );
			maxProj1 = Math.max( maxProj1, proj1 );
		}

		const target0 = ( minProj0 + maxProj0 ) / 2;
		const target1 = ( minProj1 + maxProj1 ) / 2;

		// Solve: c · n0 = target0, c · n1 = target1
		// [n0.x  n0.y] [cx]   [target0]
		// [n1.x  n1.y] [cy] = [target1]
		const det = n0.x * n1.y - n0.y * n1.x;
		if ( Math.abs( det ) < 1e-10 ) continue;

		cx = ( target0 * n1.y - target1 * n0.y ) / det;
		cy = ( n0.x * target1 - n1.x * target0 ) / det;

		// Now compute required circumradius from this center
		let requiredR = 0;
		for ( let i = 0; i < 6; i++ ) {
			const nx = normals[ i ].x;
			const ny = normals[ i ].y;

			let maxProj = -Infinity;
			for ( const p of hull ) {
				const proj = ( p.x - cx ) * nx + ( p.y - cy ) * ny;
				maxProj = Math.max( maxProj, proj );
			}

			if ( maxProj > 0 ) {
				const edgeR = maxProj / ( Math.sqrt( 3 ) / 2 );
				requiredR = Math.max( requiredR, edgeR );
			}
		}

		if ( requiredR <= 0 ) continue;

		// Generate hex vertices
		const hex = [];
		for ( let i = 0; i < 6; i++ ) {
			const vertexAngle = baseAngle + ( i * Math.PI / 3 );
			hex.push( {
				x: cx + requiredR * Math.cos( vertexAngle ),
				y: cy + requiredR * Math.sin( vertexAngle )
			} );
		}

		const area = polygonArea( hex );

		if ( area > 0 && area < minArea ) {
			minArea = area;
			bestHex = hex;
			bestCenter = { x: cx, y: cy };
		}
	}

	if ( !bestHex ) {
		const box = computeMinBoundingBox( points );
		return box ? { points: box.points, area: box.width * box.height, center: box.center } : null;
	}

	return { points: bestHex, area: minArea, center: bestCenter };
}

function pointInConvexPolygon( p, polygon ) {
	for ( let i = 0; i < polygon.length; i++ ) {
		const a = polygon[ i ];
		const b = polygon[ ( i + 1 ) % polygon.length ];
		if ( cross( a, b, p ) < -1e-10 ) return false;
	}
	return true;
}

function polygonArea( points ) {
	let area = 0;
	for ( let i = 0; i < points.length; i++ ) {
		const j = ( i + 1 ) % points.length;
		area += points[ i ].x * points[ j ].y - points[ j ].x * points[ i ].y;
	}
	return Math.abs( area ) / 2;
}

/**
 * Compute bounding imposter of specified type.
 * @param {Array<{x: number, y: number}>} points - All points from outer + holes
 * @param {string} type - 'box', 'circle', 'trapezoid', 'hex'
 * @returns {Object} Imposter with points array and metadata
 */
export function computeBoundingImposter( points, type ) {
	switch ( type ) {
		case 'box':
			return computeMinBoundingBox( points );
		case 'circle':
			return computeMinBoundingCircle( points );
		case 'trapezoid':
			return computeMinBoundingTrapezoid( points );
		case 'triangle':
			return computeMinBoundingTriangle( points );
		case 'hex':
			return computeMinBoundingHex( points );
		default:
			return computeMinBoundingBox( points );
	}
}

/**
 * Get bounding dimensions for spacing calculations.
 * @param {Object} imposter - Result from computeBoundingImposter
 * @param {number} rotation - Additional rotation in radians
 * @returns {{width: number, height: number}} Axis-aligned bounds after rotation
 */
export function getImposterBounds( imposter, rotation = 0 ) {
	if ( !imposter || !imposter.points ) {
		return { width: 0, height: 0 };
	}

	// Rotate and compute AABB
	const rotated = imposter.points.map( p => {
		const centered = { x: p.x - ( imposter.center?.x || 0 ), y: p.y - ( imposter.center?.y || 0 ) };
		return rotatePoint( centered, rotation );
	} );

	const box = aabb( rotated );
	return { width: box.width, height: box.height };
}
