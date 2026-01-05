/**
 * CSG Operations - Boolean and offset operations on geometry
 *
 * Uses flatten-js for analytic arc-preserving operations.
 * Supports both filled shapes (polygons) and unfilled (line collections).
 */

import * as Flatten from '@flatten-js/core';
import offset from '@flatten-js/polygon-offset';

const { Polygon, Segment, Arc, Point, BooleanOperations } = Flatten;

/**
 * CSG operation types
 */
export const CsgOp = {
	UNION: 'union',
	SUBTRACT: 'subtract',
	INTERSECT: 'intersect',
	XOR: 'xor'
};

/**
 * Convert a GeometryModel shape to a flatten-js Polygon
 * @param {Object} shape - GeometryModel shape
 * @param {Object} [options]
 * @param {number} [options.arcSegments=8] - Segments per quadrant for ellipse/spline approximation
 * @returns {Flatten.Polygon|null}
 */
export function shapeToFlattenPolygon( shape, options = {} ) {
	const { arcSegments = 8 } = options;

	switch ( shape.type ) {
		case 'polyline':
			if ( !shape.closed || shape.points.length < 3 ) return null;
			return polylineToPolygon( shape.points );

		case 'polygon':
			return polygonShapeToPolygon( shape );

		case 'circle':
			return circleToPolygon( shape );

		case 'arc':
			// Single arc is not a closed shape
			return null;

		case 'ellipse':
			return ellipseToPolygon( shape, arcSegments );

		case 'spline':
			// Splines need tessellation first
			return null;

		default:
			return null;
	}
}

/**
 * Convert polyline points to flatten-js Polygon
 */
function polylineToPolygon( points ) {
	if ( points.length < 3 ) return null;

	const segments = [];
	for ( let i = 0; i < points.length - 1; i++ ) {
		const p1 = new Point( points[ i ].x, points[ i ].y );
		const p2 = new Point( points[ i + 1 ].x, points[ i + 1 ].y );
		// Skip zero-length segments
		if ( p1.distanceTo( p2 )[ 0 ] > 1e-10 ) {
			segments.push( new Segment( p1, p2 ) );
		}
	}

	// Close if needed
	const first = points[ 0 ];
	const last = points[ points.length - 1 ];
	if ( Math.abs( first.x - last.x ) > 1e-10 || Math.abs( first.y - last.y ) > 1e-10 ) {
		const p1 = new Point( last.x, last.y );
		const p2 = new Point( first.x, first.y );
		if ( p1.distanceTo( p2 )[ 0 ] > 1e-10 ) {
			segments.push( new Segment( p1, p2 ) );
		}
	}

	if ( segments.length < 3 ) return null;

	try {
		return new Polygon( segments );
	} catch ( e ) {
		console.warn( 'Failed to create polygon from polyline:', e );
		return null;
	}
}

/**
 * Convert polygon shape (with potential holes) to flatten-js Polygon
 */
function polygonShapeToPolygon( shape ) {
	const polygon = new Polygon();

	// Add outer boundary
	const outerEdges = pointsToEdges( shape.points );
	if ( outerEdges.length >= 3 ) {
		polygon.addFace( outerEdges );
	}

	// Add holes
	if ( shape.holes ) {
		for ( const hole of shape.holes ) {
			const holeEdges = pointsToEdges( hole.points );
			if ( holeEdges.length >= 3 ) {
				polygon.addFace( holeEdges );
			}
		}
	}

	return polygon.faces.size > 0 ? polygon : null;
}

/**
 * Convert points array to flatten-js edge array (Segments)
 */
function pointsToEdges( points ) {
	if ( !points || points.length < 3 ) return [];

	const edges = [];
	for ( let i = 0; i < points.length; i++ ) {
		const p1 = points[ i ];
		const p2 = points[ ( i + 1 ) % points.length ];
		const pt1 = new Point( p1.x, p1.y );
		const pt2 = new Point( p2.x, p2.y );
		if ( pt1.distanceTo( pt2 )[ 0 ] > 1e-10 ) {
			edges.push( new Segment( pt1, pt2 ) );
		}
	}

	return edges;
}

/**
 * Convert circle to flatten-js Polygon (two arcs forming full circle)
 */
function circleToPolygon( shape ) {
	const cx = shape.center.x;
	const cy = shape.center.y;
	const r = shape.radius;

	// Create circle as two semicircular arcs
	const p1 = new Point( cx + r, cy );
	const p2 = new Point( cx - r, cy );
	const center = new Point( cx, cy );

	const arc1 = new Arc( center, r, 0, Math.PI, Flatten.CCW );
	const arc2 = new Arc( center, r, Math.PI, Math.PI * 2, Flatten.CCW );

	try {
		return new Polygon( [ arc1, arc2 ] );
	} catch ( e ) {
		console.warn( 'Failed to create circle polygon:', e );
		return null;
	}
}

/**
 * Convert ellipse to flatten-js Polygon using arc approximation
 * Ellipses are approximated by multiple circular arcs
 */
function ellipseToPolygon( shape, segmentsPerQuadrant = 8 ) {
	const { center, radiusX, radiusY, rotation, startAngle, endAngle } = shape;
	const segments = segmentsPerQuadrant * 4;

	// Check if it's a full ellipse
	const isFullEllipse = Math.abs( ( endAngle - startAngle ) - Math.PI * 2 ) < 0.01;

	// Generate points on ellipse
	const points = [];
	const angleRange = isFullEllipse ? Math.PI * 2 : ( endAngle - startAngle );
	const numPoints = isFullEllipse ? segments : Math.max( 8, Math.ceil( segments * angleRange / ( Math.PI * 2 ) ) );

	const cosR = Math.cos( rotation );
	const sinR = Math.sin( rotation );

	for ( let i = 0; i <= numPoints; i++ ) {
		const t = i / numPoints;
		const angle = startAngle + t * angleRange;
		const x = Math.cos( angle ) * radiusX;
		const y = Math.sin( angle ) * radiusY;

		// Apply rotation
		const rx = x * cosR - y * sinR + center.x;
		const ry = x * sinR + y * cosR + center.y;
		points.push( { x: rx, y: ry } );
	}

	// For full ellipse, don't duplicate last point
	if ( isFullEllipse && points.length > 1 ) {
		points.pop();
	}

	// Convert to polygon using arc approximation
	// For better quality, we fit circular arcs to the ellipse points
	return approximateWithArcs( points, true );
}

/**
 * Approximate a sequence of points with circular arcs and line segments
 * This is useful for converting ellipses and splines to flatten-js format
 */
function approximateWithArcs( points, closed = false ) {
	if ( points.length < 3 ) return null;

	// For now, use line segments (proper arc fitting is complex)
	// TODO: Implement Biarc fitting for better arc approximation
	const edges = [];

	const n = closed ? points.length : points.length - 1;
	for ( let i = 0; i < n; i++ ) {
		const p1 = points[ i ];
		const p2 = points[ ( i + 1 ) % points.length ];
		const pt1 = new Point( p1.x, p1.y );
		const pt2 = new Point( p2.x, p2.y );
		if ( pt1.distanceTo( pt2 )[ 0 ] > 1e-10 ) {
			edges.push( new Segment( pt1, pt2 ) );
		}
	}

	if ( edges.length < 3 ) return null;

	try {
		return new Polygon( edges );
	} catch ( e ) {
		console.warn( 'Failed to create polygon from approximated points:', e );
		return null;
	}
}

/**
 * Convert a flatten-js Polygon back to GeometryModel shapes
 * @param {Flatten.Polygon} polygon
 * @returns {Array<Object>} Array of GeometryModel shapes
 */
export function flattenPolygonToShapes( polygon ) {
	const shapes = [];

	for ( const face of polygon.faces ) {
		const shape = faceToShape( face );
		if ( shape ) {
			shapes.push( shape );
		}
	}

	return shapes;
}

/**
 * Convert a flatten-js Face to a GeometryModel shape
 */
function faceToShape( face ) {
	const edges = [ ...face.edges ];
	if ( edges.length === 0 ) return null;

	// Check if face contains any arcs
	const hasArcs = edges.some( e => e.shape instanceof Arc );

	if ( hasArcs ) {
		// Return as mixed polyline with arc segments encoded
		// For now, tessellate arcs to points
		const points = [];
		for ( const edge of edges ) {
			if ( edge.shape instanceof Segment ) {
				points.push( { x: edge.shape.start.x, y: edge.shape.start.y } );
			} else if ( edge.shape instanceof Arc ) {
				// Tessellate arc
				const arcPoints = tessellateArc( edge.shape );
				// Skip last point as it will be the start of next edge
				for ( let i = 0; i < arcPoints.length - 1; i++ ) {
					points.push( arcPoints[ i ] );
				}
			}
		}

		return {
			type: 'polyline',
			points,
			closed: true
		};
	} else {
		// All segments - simple polyline
		const points = edges.map( e => ( {
			x: e.shape.start.x,
			y: e.shape.start.y
		} ) );

		return {
			type: 'polyline',
			points,
			closed: true
		};
	}
}

/**
 * Tessellate a flatten-js Arc to points
 */
function tessellateArc( arc, segmentsPerRadian = 10 ) {
	const arcLength = Math.abs( arc.sweep );
	const numSegments = Math.max( 4, Math.ceil( arcLength * segmentsPerRadian ) );
	const points = [];

	for ( let i = 0; i <= numSegments; i++ ) {
		const t = i / numSegments;
		const angle = arc.startAngle + t * arc.sweep;
		points.push( {
			x: arc.center.x + Math.cos( angle ) * arc.r,
			y: arc.center.y + Math.sin( angle ) * arc.r
		} );
	}

	return points;
}

/**
 * Perform a boolean operation between two geometry collections
 *
 * @param {string} operation - CsgOp.UNION, CsgOp.SUBTRACT, CsgOp.INTERSECT, or CsgOp.XOR
 * @param {Array<Object>} shapesA - First collection of GeometryModel shapes
 * @param {boolean} filledA - Whether shapesA should be treated as filled polygons
 * @param {Array<Object>} shapesB - Second collection of GeometryModel shapes
 * @param {boolean} filledB - Whether shapesB should be treated as filled polygons
 * @param {Object} [options]
 * @returns {Array<Object>} Resulting GeometryModel shapes
 */
export function booleanOperation( operation, shapesA, filledA, shapesB, filledB, options = {} ) {
	// Convert shapes to flatten-js polygons
	const polygonA = shapesToUnionPolygon( shapesA, filledA, options );
	const polygonB = shapesToUnionPolygon( shapesB, filledB, options );

	if ( !polygonA || polygonA.faces.size === 0 ) {
		// No valid A geometry
		if ( operation === CsgOp.SUBTRACT ) {
			return []; // Nothing to subtract from
		}
		return flattenPolygonToShapes( polygonB );
	}

	if ( !polygonB || polygonB.faces.size === 0 ) {
		// No valid B geometry
		if ( operation === CsgOp.INTERSECT ) {
			return []; // Intersect with nothing = nothing
		}
		return flattenPolygonToShapes( polygonA );
	}

	let result;
	try {
		switch ( operation ) {
			case CsgOp.UNION:
				result = BooleanOperations.unify( polygonA, polygonB );
				break;
			case CsgOp.SUBTRACT:
				result = BooleanOperations.subtract( polygonA, polygonB );
				break;
			case CsgOp.INTERSECT:
				result = BooleanOperations.intersect( polygonA, polygonB );
				break;
			case CsgOp.XOR:
				// XOR = (A union B) - (A intersect B)
				const union = BooleanOperations.unify( polygonA, polygonB );
				const intersect = BooleanOperations.intersect( polygonA, polygonB );
				result = BooleanOperations.subtract( union, intersect );
				break;
			default:
				throw new Error( `Unknown operation: ${operation}` );
		}
	} catch ( e ) {
		console.error( 'Boolean operation failed:', e );
		return [];
	}

	return flattenPolygonToShapes( result );
}

/**
 * Convert an array of shapes to a single unified polygon
 */
function shapesToUnionPolygon( shapes, filled, options ) {
	if ( !shapes || shapes.length === 0 ) return null;

	// First, convert all shapes to polygons
	const polygons = [];
	for ( const shape of shapes ) {
		let polygon = null;

		if ( filled ) {
			// Convert to polygon
			polygon = shapeToFlattenPolygon( shape, options );
		} else {
			// For unfilled shapes, we need to handle differently
			// Lines/arcs become zero-width - not directly usable for booleans
			// We could stroke them (offset by a tiny amount) but that changes semantics
			// For now, if shape is closed, treat as filled anyway
			if ( shape.type === 'polyline' && shape.closed ) {
				polygon = shapeToFlattenPolygon( shape, options );
			} else if ( shape.type === 'circle' ) {
				polygon = shapeToFlattenPolygon( shape, options );
			}
			// Open shapes are skipped for boolean operations
		}

		if ( polygon && polygon.faces.size > 0 ) {
			polygons.push( polygon );
		}
	}

	if ( polygons.length === 0 ) return null;
	if ( polygons.length === 1 ) return polygons[ 0 ];

	// Union all polygons together
	let result = polygons[ 0 ];
	for ( let i = 1; i < polygons.length; i++ ) {
		try {
			result = BooleanOperations.unify( result, polygons[ i ] );
		} catch ( e ) {
			// If union fails, try adding the polygon's faces directly
			// This can happen with degenerate or self-intersecting geometry
			console.warn( `Failed to unify polygon ${i}:`, e.message );
			// Skip this polygon but continue with others
		}
	}

	return result;
}

/**
 * Offset a collection of shapes (Minkowski sum with circle)
 *
 * @param {Array<Object>} shapes - GeometryModel shapes to offset
 * @param {number} amount - Offset amount (positive = expand, negative = shrink)
 * @param {Object} [options]
 * @returns {Array<Object>} Resulting GeometryModel shapes
 */
export function offsetShapes( shapes, amount, options = {} ) {
	if ( !shapes || shapes.length === 0 || amount === 0 ) {
		return shapes;
	}

	// First unify all shapes into one polygon
	const polygon = shapesToUnionPolygon( shapes, true, options );
	if ( !polygon || polygon.faces.size === 0 ) {
		return [];
	}

	try {
		const result = offset( polygon, amount );
		return flattenPolygonToShapes( result );
	} catch ( e ) {
		console.error( 'Offset operation failed:', e );
		return [];
	}
}

/**
 * Convenience function: Subtract shapes B from shapes A
 */
export function subtract( shapesA, shapesB, options = {} ) {
	return booleanOperation( CsgOp.SUBTRACT, shapesA, true, shapesB, true, options );
}

/**
 * Convenience function: Union shapes A and B
 */
export function union( shapesA, shapesB, options = {} ) {
	return booleanOperation( CsgOp.UNION, shapesA, true, shapesB, true, options );
}

/**
 * Convenience function: Intersect shapes A and B
 */
export function intersect( shapesA, shapesB, options = {} ) {
	return booleanOperation( CsgOp.INTERSECT, shapesA, true, shapesB, true, options );
}

/**
 * Convert GeometryModel to a flatten-js Polygon (for direct use)
 * Useful when you want to do multiple operations efficiently
 *
 * @param {import('./GeometryModel.js').GeometryModel} model
 * @param {string[]} [layerNames] - Layers to include
 * @param {Object} [options]
 * @returns {Flatten.Polygon}
 */
export function modelToFlattenPolygon( model, layerNames, options = {} ) {
	const shapes = model.getShapes( layerNames );
	return shapesToUnionPolygon( shapes, true, options );
}

/**
 * Clip lines against filled shapes - returns line segments that fall outside the shapes
 *
 * Use case: Relief cut lines need to be clipped where they pass through parts
 *
 * @param {Array<{start: {x,y}, end: {x,y}}>} lines - Array of line segments
 * @param {Array<Object>} filledShapes - GeometryModel shapes to clip against (treated as filled)
 * @param {Object} [options]
 * @returns {Array<{start: {x,y}, end: {x,y}}>} Clipped line segments
 */
export function clipLinesAgainstShapes( lines, filledShapes, options = {} ) {
	if ( !lines || lines.length === 0 ) return [];
	if ( !filledShapes || filledShapes.length === 0 ) return lines;

	// Convert each shape to a polygon individually
	const polygons = [];
	for ( const shape of filledShapes ) {
		const polygon = shapeToFlattenPolygon( shape, options );
		if ( polygon && polygon.faces.size > 0 ) {
			polygons.push( polygon );
		}
	}

	if ( polygons.length === 0 ) return lines;

	// Start with original lines, clip against each polygon sequentially
	let currentLines = lines.map( line => ( {
		start: { x: line.start.x, y: line.start.y },
		end: { x: line.end.x, y: line.end.y }
	} ) );

	for ( const polygon of polygons ) {
		const nextLines = [];

		for ( const line of currentLines ) {
			const segment = new Segment(
				new Point( line.start.x, line.start.y ),
				new Point( line.end.x, line.end.y )
			);

			// Clip this segment against this polygon
			const clippedSegments = clipSegmentAgainstPolygon( segment, polygon );
			for ( const seg of clippedSegments ) {
				nextLines.push( {
					start: { x: seg.start.x, y: seg.start.y },
					end: { x: seg.end.x, y: seg.end.y }
				} );
			}
		}

		currentLines = nextLines;
	}

	return currentLines;
}

/**
 * Clip a single segment against a polygon, returning parts outside the polygon
 */
function clipSegmentAgainstPolygon( segment, polygon ) {
	// Find all intersection points
	const intersections = [];

	for ( const face of polygon.faces ) {
		for ( const edge of face.edges ) {
			const pts = segment.intersect( edge.shape );
			for ( const pt of pts ) {
				// Calculate parameter t along segment (0 = start, 1 = end)
				const dx = segment.end.x - segment.start.x;
				const dy = segment.end.y - segment.start.y;
				let t;
				if ( Math.abs( dx ) > Math.abs( dy ) ) {
					t = ( pt.x - segment.start.x ) / dx;
				} else {
					t = ( pt.y - segment.start.y ) / dy;
				}
				if ( t > 1e-10 && t < 1 - 1e-10 ) {
					intersections.push( { t, pt } );
				}
			}
		}
	}

	// Sort intersections by parameter
	intersections.sort( ( a, b ) => a.t - b.t );

	// Check if start point is inside polygon
	const startInside = isPointInPolygon( segment.start, polygon );
	const endInside = isPointInPolygon( segment.end, polygon );

	if ( intersections.length === 0 ) {
		// No intersections - entire segment is either inside or outside
		if ( startInside ) {
			return []; // Entirely inside, clipped away
		} else {
			return [ segment ]; // Entirely outside, keep it
		}
	}

	// Build result segments from alternating inside/outside regions
	const result = [];
	let currentStart = segment.start;
	let currentInside = startInside;

	for ( const intersection of intersections ) {
		if ( !currentInside ) {
			// We were outside, now entering - emit segment from currentStart to intersection
			const seg = new Segment( currentStart, intersection.pt );
			if ( seg.length > 1e-10 ) {
				result.push( seg );
			}
		}
		currentStart = intersection.pt;
		currentInside = !currentInside;
	}

	// Handle final segment
	if ( !currentInside ) {
		const seg = new Segment( currentStart, segment.end );
		if ( seg.length > 1e-10 ) {
			result.push( seg );
		}
	}

	return result;
}

/**
 * Check if a point is inside a polygon
 */
function isPointInPolygon( point, polygon ) {
	// Use flatten-js contains method
	return polygon.contains( point );
}

/**
 * Convert an array of line segments to polyline shapes for the model
 * Groups connected segments into continuous polylines
 *
 * @param {Array<{start: {x,y}, end: {x,y}}>} lines
 * @param {number} [tolerance=1e-6] - Distance tolerance for connecting segments
 * @returns {Array<Object>} GeometryModel polyline shapes
 */
export function linesToPolylineShapes( lines, tolerance = 1e-6 ) {
	if ( !lines || lines.length === 0 ) return [];

	// For simplicity, convert each line to a 2-point polyline
	// TODO: Could merge connected segments into longer polylines
	return lines.map( line => ( {
		type: 'polyline',
		points: [
			{ x: line.start.x, y: line.start.y, z: 0 },
			{ x: line.end.x, y: line.end.y, z: 0 }
		],
		closed: false
	} ) );
}

/**
 * Stroke lines with a given width, converting them to filled shapes
 * Useful when you need to treat lines as filled geometry for booleans
 *
 * @param {Array<{start: {x,y}, end: {x,y}}>} lines
 * @param {number} width - Stroke width
 * @returns {Array<Object>} GeometryModel polygon shapes
 */
export function strokeLines( lines, width ) {
	if ( !lines || lines.length === 0 || width <= 0 ) return [];

	const halfWidth = width / 2;
	const shapes = [];

	for ( const line of lines ) {
		const dx = line.end.x - line.start.x;
		const dy = line.end.y - line.start.y;
		const len = Math.sqrt( dx * dx + dy * dy );
		if ( len < 1e-10 ) continue;

		// Normal vector
		const nx = -dy / len * halfWidth;
		const ny = dx / len * halfWidth;

		// Create rectangle around line
		shapes.push( {
			type: 'polygon',
			points: [
				{ x: line.start.x + nx, y: line.start.y + ny },
				{ x: line.end.x + nx, y: line.end.y + ny },
				{ x: line.end.x - nx, y: line.end.y - ny },
				{ x: line.start.x - nx, y: line.start.y - ny }
			]
		} );
	}

	return shapes;
}
