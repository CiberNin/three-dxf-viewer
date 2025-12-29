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
 * Uses O'Rourke-style algorithm: for each hull edge as potential base,
 * find optimal supporting lines to form a triangle containing all points.
 *
 * @param {Array<{x: number, y: number}>} points - Input points
 * @returns {{
 *   points: Array<{x, y}>,
 *   area: number,
 *   center: {x, y},
 *   centroid: {x, y},
 *   edges: Array<{p1: {x,y}, p2: {x,y}, length: number}>,
 *   longestEdgeIndex: number,
 *   height: number
 * }}
 */
export function computeMinBoundingTriangle( points ) {
	if ( points.length === 0 ) {
		throw new Error( 'computeMinBoundingTriangle: no points provided' );
	}

	const hull = convexHull( points );
	console.log( 'computeMinBoundingTriangle: hull has', hull.length, 'points' );

	if ( hull.length < 3 ) {
		throw new Error( `computeMinBoundingTriangle: hull has only ${hull.length} points, need at least 3` );
	}

	const n = hull.length;
	let minArea = Infinity;
	let bestTriangle = null;

	// For each edge of hull as potential base
	for ( let i = 0; i < n; i++ ) {
		const baseA = hull[ i ];
		const baseB = hull[ ( i + 1 ) % n ];

		// Edge direction and normal
		const edgeDx = baseB.x - baseA.x;
		const edgeDy = baseB.y - baseA.y;
		const edgeLen = Math.sqrt( edgeDx * edgeDx + edgeDy * edgeDy );
		if ( edgeLen < 1e-10 ) continue;

		// Unit tangent and normal (normal points "into" the hull)
		const tx = edgeDx / edgeLen;
		const ty = edgeDy / edgeLen;
		const nx = -ty;
		const ny = tx;

		// Find all vertices that are on the positive side of the base edge
		// (these need to be enclosed by the triangle)
		// Compute signed distances from edge
		const signedDists = hull.map( p => {
			return ( p.x - baseA.x ) * nx + ( p.y - baseA.y ) * ny;
		} );

		// Find max distance (height of triangle from this base)
		const maxDist = Math.max( ...signedDists );
		if ( maxDist < 1e-10 ) continue;

		// Find the antipodal vertex (or vertices) at max distance
		const antipodalIndices = [];
		for ( let j = 0; j < n; j++ ) {
			if ( Math.abs( signedDists[ j ] - maxDist ) < 1e-10 ) {
				antipodalIndices.push( j );
			}
		}

		// For left and right supporting lines:
		// We need lines that pass through baseA (left) and baseB (right)
		// and contain all hull points on the correct side

		// For each hull vertex, compute the angle of the line from baseA to that vertex
		// The left supporting line is the one with minimum "leftward" angle
		// Similarly for right from baseB

		// Transform to local frame where edge is x-axis, normal is y-axis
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

		const localHull = hull.map( toLocal );
		const localBaseB = toLocal( baseB );

		// In local frame:
		// - Base edge goes from (0,0) to (edgeLen, 0)
		// - Hull points are at various (x, y) with y >= 0 for points on positive side
		// - We need left line through (0,0) and right line through (edgeLen, 0)
		// - Both lines must have all hull points on their "inside"

		// We need to find the two supporting lines from the base endpoints that
		// contain all hull points and meet at an apex above the base.
		//
		// Left line through (0,0): For each point (x,y), we need the point to be
		// "to the right of or on" the line. The line y = m*x divides the plane.
		// For the point to be on the right side: the line must pass through or above the point.
		//
		// Right line through (edgeLen, 0): Similarly.
		//
		// Simpler approach: find the two extreme angles from each base endpoint.

		// From left endpoint (0,0), find the point that makes the steepest angle
		// (most counter-clockwise from the positive x-axis, i.e., largest angle)
		let maxAngleLeft = -Math.PI;
		let leftApexCandidate = null;
		for ( let j = 0; j < localHull.length; j++ ) {
			const lp = localHull[ j ];
			// Skip the base endpoints themselves
			if ( Math.abs( lp.x ) < 1e-10 && Math.abs( lp.y ) < 1e-10 ) continue;
			if ( Math.abs( lp.x - edgeLen ) < 1e-10 && Math.abs( lp.y ) < 1e-10 ) continue;

			const angle = Math.atan2( lp.y, lp.x );
			if ( angle > maxAngleLeft ) {
				maxAngleLeft = angle;
				leftApexCandidate = lp;
			}
		}

		// From right endpoint (edgeLen, 0), find the point that makes the steepest angle
		// (most clockwise from the negative x-axis when viewed from right endpoint)
		let minAngleRight = Math.PI;
		let rightApexCandidate = null;
		for ( let j = 0; j < localHull.length; j++ ) {
			const lp = localHull[ j ];
			// Skip the base endpoints themselves
			if ( Math.abs( lp.x ) < 1e-10 && Math.abs( lp.y ) < 1e-10 ) continue;
			if ( Math.abs( lp.x - edgeLen ) < 1e-10 && Math.abs( lp.y ) < 1e-10 ) continue;

			const angle = Math.atan2( lp.y, lp.x - edgeLen );
			if ( angle < minAngleRight ) {
				minAngleRight = angle;
				rightApexCandidate = lp;
			}
		}

		// Need valid candidates above the base (y > 0)
		if ( !leftApexCandidate || !rightApexCandidate ) continue;
		if ( maxAngleLeft <= 0 || minAngleRight >= Math.PI ) continue;

		// Compute slopes for the two lines
		const maxLeftSlope = Math.tan( maxAngleLeft );
		const minRightSlope = Math.tan( minAngleRight );

		// Lines must intersect above the base
		if ( !isFinite( maxLeftSlope ) || !isFinite( minRightSlope ) ) continue;
		if ( maxLeftSlope <= 0 ) continue; // Left line must go up-right
		if ( minRightSlope >= 0 ) continue; // Right line must go up-left (negative slope from right endpoint)

		// Apex is intersection of left and right lines:
		// y = maxLeftSlope * x
		// y = minRightSlope * (x - edgeLen)
		// maxLeftSlope * x = minRightSlope * x - minRightSlope * edgeLen
		// x * (maxLeftSlope - minRightSlope) = -minRightSlope * edgeLen
		// x = -minRightSlope * edgeLen / (maxLeftSlope - minRightSlope)

		const denom = maxLeftSlope - minRightSlope;
		if ( Math.abs( denom ) < 1e-10 ) continue;

		const apexX = -minRightSlope * edgeLen / denom;
		const apexY = maxLeftSlope * apexX;

		if ( apexY < 1e-10 ) continue; // Apex should be above base

		// Triangle vertices in local frame: (0,0), (edgeLen, 0), (apexX, apexY)
		const triArea = edgeLen * apexY / 2;

		if ( triArea < minArea && triArea > 0 ) {
			minArea = triArea;

			// Convert back to world coordinates
			const v0 = toWorld( { x: 0, y: 0 } );
			const v1 = toWorld( { x: edgeLen, y: 0 } );
			const v2 = toWorld( { x: apexX, y: apexY } );

			bestTriangle = {
				vertices: [ v0, v1, v2 ],
				area: triArea,
				baseEdgeIndex: i,
				height: apexY,
				baseLen: edgeLen
			};
		}
	}

	if ( !bestTriangle ) {
		throw new Error( 'computeMinBoundingTriangle: NO VALID TRIANGLE FOUND - algorithm bug' );
	}

	// Build final result
	const v = bestTriangle.vertices;

	// Compute edges with lengths
	const edges = [
		{ p1: v[ 0 ], p2: v[ 1 ], length: dist( v[ 0 ], v[ 1 ] ) },
		{ p1: v[ 1 ], p2: v[ 2 ], length: dist( v[ 1 ], v[ 2 ] ) },
		{ p1: v[ 2 ], p2: v[ 0 ], length: dist( v[ 2 ], v[ 0 ] ) }
	];

	// Find longest edge
	let longestEdgeIndex = 0;
	let longestLen = 0;
	for ( let i = 0; i < 3; i++ ) {
		if ( edges[ i ].length > longestLen ) {
			longestLen = edges[ i ].length;
			longestEdgeIndex = i;
		}
	}

	// Compute height (perpendicular distance from apex to longest edge)
	const longestEdge = edges[ longestEdgeIndex ];
	const apexIdx = ( longestEdgeIndex + 2 ) % 3;
	const apex = v[ apexIdx ];
	const height = pointToLineDistance( apex, longestEdge.p1, longestEdge.p2 );

	// Compute centroid
	const centroid = {
		x: ( v[ 0 ].x + v[ 1 ].x + v[ 2 ].x ) / 3,
		y: ( v[ 0 ].y + v[ 1 ].y + v[ 2 ].y ) / 3
	};

	// Compute center for tessellation: midpoint of height
	// This is the point at h/2 along the perpendicular from base midpoint toward apex
	const baseMid = {
		x: ( longestEdge.p1.x + longestEdge.p2.x ) / 2,
		y: ( longestEdge.p1.y + longestEdge.p2.y ) / 2
	};

	// Direction from baseMid toward apex
	const toApexDx = apex.x - baseMid.x;
	const toApexDy = apex.y - baseMid.y;
	const toApexLen = Math.sqrt( toApexDx * toApexDx + toApexDy * toApexDy );

	let center;
	if ( toApexLen > 1e-10 ) {
		// Center is at h/2 from base along perpendicular toward apex
		const scale = height / 2 / toApexLen;
		center = {
			x: baseMid.x + toApexDx * scale,
			y: baseMid.y + toApexDy * scale
		};
	} else {
		center = baseMid;
	}

	return {
		points: v,
		area: bestTriangle.area,
		center: center,
		centroid: centroid,
		edges: edges,
		longestEdgeIndex: longestEdgeIndex,
		height: height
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
