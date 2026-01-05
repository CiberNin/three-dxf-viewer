import { EventEmitter } from '../tools/eventEmitter.js';
import {
	Shape,
	ExtrudeGeometry,
	Mesh,
	MeshStandardMaterial,
	DoubleSide,
	Vector2,
	Vector3,
	Box3,
	ArcCurve,
	EllipseCurve,
	BufferAttribute,
	Group
} from 'three';
import * as createArcFromPolyline from 'dxf/lib/util/createArcForLWPolyline';

/**
 * Error types for extrusion validation
 */
export const ExtrusionError = {
	NO_CLOSED_SHAPES: 'No closed shapes found. DXF must contain closed polylines, circles, or ellipses.',
	MULTIPLE_OUTER_BOUNDARIES: 'Multiple separate shapes detected. DXF must contain only one outer boundary.',
	HOLE_OUTSIDE_BOUNDARY: 'Inner shape detected outside the main boundary.',
	OVERLAPPING_HOLES: 'Holes overlap with each other.',
	EMPTY_DXF: 'DXF file contains no extrudable entities.'
};

/**
 * @class DXFExtruder
 * @extends EventEmitter
 * @classdesc Utility for extruding 2D DXF profiles into 3D geometry.
 * Validates that DXF contains a single extrudable shape with optional holes.
 */
export class DXFExtruder extends EventEmitter {

	constructor() {
		super();
	}

	/**
	 * Calculate number of segments for arc based on angular step.
	 * Uses fixed angle per segment (e.g., 5°) for consistent visual quality.
	 * @param arcSpan {number} Arc span in radians
	 * @param minSegments {number} Minimum segments (default 8)
	 * @param maxSegments {number} Maximum segments (default 128)
	 * @return {number} Number of segments
	 */
	_getArcSegments( arcSpan, minSegments = 8, maxSegments = 128 ) {
		const degreesPerSegment = 5; // Fixed angular step
		const radiansPerSegment = degreesPerSegment * Math.PI / 180;
		const segments = Math.ceil( Math.abs( arcSpan ) / radiansPerSegment );
		return Math.max( minSegments, Math.min( maxSegments, segments ) );
	}

	/**
	 * Validates a DXF for extrusion compatibility.
	 * @param {Object} dxfData - Parsed DXF data from DXFViewer.lastDXF
	 * @returns {Object} { isValid: boolean, error?: string, contours?: Array }
	 */
	validate( dxfData ) {
		if ( !dxfData || !dxfData.entities ) {
			return { isValid: false, error: ExtrusionError.EMPTY_DXF };
		}

		// Extract all closed contours
		const contours = this._extractClosedContours( dxfData );

		if ( contours.length === 0 ) {
			return { isValid: false, error: ExtrusionError.NO_CLOSED_SHAPES };
		}

		// Calculate bounding boxes and areas for each contour
		contours.forEach( c => {
			c.box = this._calculateBoundingBox( c.points );
			c.area = this._calculateArea( c.box );
		} );

		// Sort by area descending - largest is outer boundary
		contours.sort( ( a, b ) => b.area - a.area );
		const outerBoundary = contours[0];
		const potentialHoles = contours.slice( 1 );

		// Check that all other contours are inside the outer boundary (they are holes)
		for ( const contour of potentialHoles ) {
			if ( !this._isContainedIn( contour, outerBoundary ) ) {
				return { isValid: false, error: ExtrusionError.MULTIPLE_OUTER_BOUNDARIES };
			}
		}

		// Check holes don't overlap
		for ( let i = 0; i < potentialHoles.length; i++ ) {
			for ( let j = i + 1; j < potentialHoles.length; j++ ) {
				if ( this._boxesOverlap( potentialHoles[i].box, potentialHoles[j].box ) ) {
					// Boxes overlap - do a more precise check
					if ( this._contoursOverlap( potentialHoles[i], potentialHoles[j] ) ) {
						return { isValid: false, error: ExtrusionError.OVERLAPPING_HOLES };
					}
				}
			}
		}

		return {
			isValid: true,
			contours,
			outer: outerBoundary,
			holes: potentialHoles
		};
	}

	/**
	 * Validates a DXF for multi-part extrusion.
	 * Groups contours into parts where each part has an outer boundary and its holes.
	 * @param {Object} dxfData - Parsed DXF data from DXFViewer.lastDXF
	 * @returns {Object} { isValid: boolean, error?: string, parts: [{outer, holes}] }
	 */
	validateMultiple( dxfData ) {
		if ( !dxfData || !dxfData.entities ) {
			return { isValid: false, error: ExtrusionError.EMPTY_DXF, parts: [] };
		}

		// Extract all closed contours
		const contours = this._extractClosedContours( dxfData );

		if ( contours.length === 0 ) {
			return { isValid: false, error: ExtrusionError.NO_CLOSED_SHAPES, parts: [] };
		}

		// Calculate bounding boxes and areas for each contour
		contours.forEach( c => {
			c.box = this._calculateBoundingBox( c.points );
			c.area = this._calculateArea( c.box );
		} );

		// Sort by area descending
		contours.sort( ( a, b ) => b.area - a.area );

		// Group contours into parts: find outer boundaries and their holes
		const parts = [];
		const assigned = new Set();

		for ( let i = 0; i < contours.length; i++ ) {
			if ( assigned.has( i ) ) continue;

			const outer = contours[ i ];
			const holes = [];

			// Find all smaller contours contained within this one
			for ( let j = i + 1; j < contours.length; j++ ) {
				if ( assigned.has( j ) ) continue;

				if ( this._isContainedIn( contours[ j ], outer ) ) {
					// Check it's not contained in any of the holes we've found
					let inHole = false;
					for ( const hole of holes ) {
						if ( this._isContainedIn( contours[ j ], hole ) ) {
							inHole = true;
							break;
						}
					}
					if ( !inHole ) {
						holes.push( contours[ j ] );
						assigned.add( j );
					}
				}
			}

			parts.push( { outer, holes } );
			assigned.add( i );
		}

		return {
			isValid: true,
			parts,
			contours
		};
	}

	/**
	 * Extracts closed shape data from DXF entities.
	 * @param {Object} dxfData - Parsed DXF data
	 * @returns {Object} { outer: {points}, holes: [{points}] }
	 */
	extractShape( dxfData ) {
		const validation = this.validate( dxfData );
		if ( !validation.isValid ) {
			throw new Error( validation.error );
		}

		return {
			outer: validation.outer,
			holes: validation.holes
		};
	}

	/**
	 * Creates extruded 3D geometry from shape data.
	 * @param {Object} shapeData - Output from extractShape()
	 * @param {number} thickness - Extrusion depth
	 * @param {Object} options - Optional settings
	 * @param {number} options.smoothAngle - Angle threshold in degrees for smooth shading (0-90)
	 * @returns {THREE.Mesh} Extruded mesh
	 */
	extrude( shapeData, thickness, options = {} ) {
		const { outer, holes } = shapeData;

		// Create Three.js Shape from outer boundary
		const shape = new Shape();
		const outerPoints2D = outer.points.map( p => new Vector2( p.x, p.y ) );
		shape.setFromPoints( outerPoints2D );

		// Add holes
		for ( const hole of holes ) {
			const holePath = new Shape();
			const holePoints2D = hole.points.map( p => new Vector2( p.x, p.y ) );
			holePath.setFromPoints( holePoints2D );
			shape.holes.push( holePath );
		}

		// Extrusion settings
		const extrudeSettings = {
			depth: thickness,
			bevelEnabled: options.bevel ?? false,
			bevelThickness: options.bevelThickness ?? 0,
			bevelSize: options.bevelSize ?? 0,
			bevelSegments: options.bevelSegments ?? 1,
			steps: options.steps ?? 1
		};

		// Create geometry
		const geometry = new ExtrudeGeometry( shape, extrudeSettings );

		// Apply smooth normals if angle threshold is specified
		if ( options.smoothAngle !== undefined && options.smoothAngle > 0 ) {
			this._computeSmoothNormals( geometry, options.smoothAngle );
		}

		// Center on Z-axis if requested
		if ( options.centerZ ) {
			geometry.translate( 0, 0, -thickness / 2 );
		}

		// Create mesh with material
		const material = options.material ?? new MeshStandardMaterial( {
			color: 0x808080,
			metalness: 0.3,
			roughness: 0.7,
			side: DoubleSide
		} );

		const mesh = new Mesh( geometry, material );
		mesh.name = 'ExtrudedDXF';

		return mesh;
	}

	/**
	 * Creates extruded 3D geometry from multiple parts.
	 * @param {Array<{outer, holes}>} parts - Array of parts from validateMultiple()
	 * @param {number} thickness - Extrusion depth
	 * @param {Object} options - Optional settings (same as extrude)
	 * @returns {THREE.Group} Group containing all extruded meshes
	 */
	extrudeMultiple( parts, thickness, options = {} ) {
		const group = new Group();
		group.name = 'ExtrudedDXFParts';

		// Create shared material if not provided
		const sharedMaterial = options.material ?? new MeshStandardMaterial( {
			color: 0x808080,
			metalness: 0.3,
			roughness: 0.7,
			side: DoubleSide
		} );

		for ( let i = 0; i < parts.length; i++ ) {
			const part = parts[ i ];
			const mesh = this.extrude( part, thickness, {
				...options,
				material: sharedMaterial
			} );
			mesh.name = `ExtrudedPart_${i}`;
			group.add( mesh );
		}

		return group;
	}

	/**
	 * Compute smooth normals for geometry based on angle threshold.
	 * Vertices whose face normals differ by less than the threshold angle
	 * will share averaged normals for smooth shading.
	 * @param {BufferGeometry} geometry - The geometry to process
	 * @param {number} angleThreshold - Angle in degrees (0-90)
	 */
	_computeSmoothNormals( geometry, angleThreshold ) {
		const thresholdAngleRad = ( angleThreshold * Math.PI ) / 180;
		const cosThreshold = Math.cos( thresholdAngleRad );

		const positionAttr = geometry.attributes.position;
		const indexAttr = geometry.index;

		if ( !positionAttr ) return;

		const vertices = [];
		const faceNormals = [];

		// Build vertex list
		for ( let i = 0; i < positionAttr.count; i++ ) {
			vertices.push( new Vector3(
				positionAttr.getX( i ),
				positionAttr.getY( i ),
				positionAttr.getZ( i )
			) );
		}

		// Compute face normals
		const indices = indexAttr ? indexAttr.array : null;
		const numFaces = indices ? indices.length / 3 : positionAttr.count / 3;

		for ( let i = 0; i < numFaces; i++ ) {
			const i0 = indices ? indices[ i * 3 ] : i * 3;
			const i1 = indices ? indices[ i * 3 + 1 ] : i * 3 + 1;
			const i2 = indices ? indices[ i * 3 + 2 ] : i * 3 + 2;

			const v0 = vertices[ i0 ];
			const v1 = vertices[ i1 ];
			const v2 = vertices[ i2 ];

			const edge1 = new Vector3().subVectors( v1, v0 );
			const edge2 = new Vector3().subVectors( v2, v0 );
			const normal = new Vector3().crossVectors( edge1, edge2 ).normalize();

			faceNormals.push( { normal, vertices: [ i0, i1, i2 ] } );
		}

		// Create a map of vertex positions to their face indices
		const positionKey = ( v ) => `${v.x.toFixed( 6 )},${v.y.toFixed( 6 )},${v.z.toFixed( 6 )}`;
		const vertexToFaces = new Map();

		for ( let fi = 0; fi < faceNormals.length; fi++ ) {
			for ( const vi of faceNormals[ fi ].vertices ) {
				const key = positionKey( vertices[ vi ] );
				if ( !vertexToFaces.has( key ) ) {
					vertexToFaces.set( key, [] );
				}
				vertexToFaces.get( key ).push( { faceIndex: fi, vertexIndex: vi } );
			}
		}

		// Compute smooth normals per vertex
		const normals = new Float32Array( positionAttr.count * 3 );

		for ( let vi = 0; vi < vertices.length; vi++ ) {
			const v = vertices[ vi ];
			const key = positionKey( v );
			const faceRefs = vertexToFaces.get( key ) || [];

			// Find which face this vertex belongs to
			let thisVertexFaceIndex = -1;
			for ( const ref of faceRefs ) {
				if ( ref.vertexIndex === vi ) {
					thisVertexFaceIndex = ref.faceIndex;
					break;
				}
			}

			if ( thisVertexFaceIndex === -1 ) {
				// Fallback to first face
				thisVertexFaceIndex = faceRefs.length > 0 ? faceRefs[ 0 ].faceIndex : 0;
			}

			const thisNormal = faceNormals[ thisVertexFaceIndex ]?.normal || new Vector3( 0, 1, 0 );
			const avgNormal = thisNormal.clone();
			let count = 1;

			// Average with adjacent faces that are within threshold
			for ( const ref of faceRefs ) {
				if ( ref.faceIndex === thisVertexFaceIndex ) continue;

				const otherNormal = faceNormals[ ref.faceIndex ].normal;
				const dot = thisNormal.dot( otherNormal );

				if ( dot >= cosThreshold ) {
					avgNormal.add( otherNormal );
					count++;
				}
			}

			avgNormal.divideScalar( count ).normalize();

			normals[ vi * 3 ] = avgNormal.x;
			normals[ vi * 3 + 1 ] = avgNormal.y;
			normals[ vi * 3 + 2 ] = avgNormal.z;
		}

		geometry.setAttribute( 'normal', new BufferAttribute( normals, 3 ) );
	}

	/**
	 * Convenience method: validate + extract + extrude in one call.
	 * @param {Object} dxfData - Parsed DXF data
	 * @param {number} thickness - Extrusion depth
	 * @param {Object} options - Optional settings
	 * @returns {THREE.Mesh}
	 */
	extrudeFromDXF( dxfData, thickness, options = {} ) {
		this.trigger( 'progress', 'Validating DXF...' );
		const validation = this.validate( dxfData );

		if ( !validation.isValid ) {
			this.trigger( 'error', validation.error );
			throw new Error( validation.error );
		}

		this.trigger( 'progress', 'Extracting shapes...' );
		const shapeData = {
			outer: validation.outer,
			holes: validation.holes
		};

		this.trigger( 'progress', 'Creating 3D geometry...' );
		return this.extrude( shapeData, thickness, options );
	}

	// ============== Private Methods ==============

	/**
	 * Extracts all closed contours from DXF entities.
	 * Supports: CIRCLE, ELLIPSE (closed), LWPOLYLINE (closed), POLYLINE (closed)
	 */
	_extractClosedContours( dxfData ) {
		const contours = [];
		const entities = dxfData.entities;

		for ( const entity of entities ) {
			let points = null;

			switch ( entity.type ) {
			case 'CIRCLE':
				points = this._getCirclePoints( entity );
				break;

			case 'ELLIPSE':
				// Check if ellipse is closed (full rotation)
				if ( this._isEllipseClosed( entity ) ) {
					points = this._getEllipsePoints( entity );
				}
				break;

			case 'LWPOLYLINE':
			case 'POLYLINE':
				if ( entity.closed ) {
					points = this._getPolylinePoints( entity );
				}
				break;
			}

			if ( points && points.length >= 3 ) {
				contours.push( {
					type: entity.type,
					entity: entity,
					points: points
				} );
			}
		}

		return contours;
	}

	/**
	 * Gets points for a circle entity.
	 */
	_getCirclePoints( entity ) {
		const center = entity.center || { x: entity.x || 0, y: entity.y || 0, z: entity.z || 0 };
		const radius = entity.r;

		const curve = new ArcCurve(
			0, 0,
			radius,
			0,
			Math.PI * 2
		);

		const segments = this._getArcSegments( Math.PI * 2 );
		const curvePoints = curve.getPoints( segments );

		// Translate to center position
		return curvePoints.map( p => ( {
			x: p.x + center.x,
			y: p.y + center.y,
			z: center.z || 0
		} ) );
	}

	/**
	 * Checks if an ellipse is closed (full rotation).
	 */
	_isEllipseClosed( entity ) {
		const startAngle = entity.startAngle || 0;
		const endAngle = entity.endAngle || Math.PI * 2;
		const angleDiff = Math.abs( endAngle - startAngle );

		// Consider closed if angle difference is approximately 2*PI
		return angleDiff >= Math.PI * 1.99;
	}

	/**
	 * Gets points for an ellipse entity.
	 */
	_getEllipsePoints( entity ) {
		const center = entity.center || { x: entity.x || 0, y: entity.y || 0, z: entity.z || 0 };

		const xrad = Math.sqrt( Math.pow( entity.majorX || 0, 2 ) + Math.pow( entity.majorY || 0, 2 ) );
		const yrad = xrad * ( entity.axisRatio || 1 );
		const rotation = Math.atan2( entity.majorY || 0, entity.majorX || 1 );

		const curve = new EllipseCurve(
			center.x, center.y,
			xrad, yrad,
			0, Math.PI * 2,
			false,
			rotation
		);

		const segments = this._getArcSegments( Math.PI * 2 );
		const curvePoints = curve.getPoints( segments );

		return curvePoints.map( p => ( {
			x: p.x,
			y: p.y,
			z: center.z || 0
		} ) );
	}

	/**
	 * Gets points for a polyline entity, handling bulge (arc) segments.
	 */
	_getPolylinePoints( entity ) {
		const vertices = entity.vertices;
		if ( !vertices || vertices.length < 2 ) return [];

		const points = [];

		for ( let i = 0; i < vertices.length; i++ ) {
			const fromv = vertices[i];
			const tov = vertices[( i + 1 ) % vertices.length]; // Wrap around for closed
			const bulge = fromv.bulge;

			points.push( { x: fromv.x, y: fromv.y, z: fromv.z || 0 } );

			if ( bulge ) {
				// Generate arc points for bulge segment
				try {
					const arcPoints = createArcFromPolyline.default(
						[ fromv.x, fromv.y, fromv.z || 0 ],
						[ tov.x, tov.y, tov.z || 0 ],
						bulge
					);
					for ( const arc of arcPoints ) {
						points.push( {
							x: arc[0],
							y: arc[1],
							z: arc.length > 2 ? arc[2] : 0
						} );
					}
				} catch ( e ) {
					// Skip arc if generation fails
					this.trigger( 'log', `Warning: Could not generate arc for bulge: ${e.message}` );
				}
			}
		}

		return points;
	}

	/**
	 * Calculates bounding box for a set of points.
	 */
	_calculateBoundingBox( points ) {
		const min = new Vector3( Infinity, Infinity, Infinity );
		const max = new Vector3( -Infinity, -Infinity, -Infinity );

		for ( const p of points ) {
			min.x = Math.min( min.x, p.x );
			min.y = Math.min( min.y, p.y );
			min.z = Math.min( min.z, p.z || 0 );
			max.x = Math.max( max.x, p.x );
			max.y = Math.max( max.y, p.y );
			max.z = Math.max( max.z, p.z || 0 );
		}

		return new Box3( min, max );
	}

	/**
	 * Calculates area from a bounding box.
	 */
	_calculateArea( box ) {
		return ( box.max.x - box.min.x ) * ( box.max.y - box.min.y );
	}

	/**
	 * Checks if inner contour is contained within outer contour.
	 * Uses point-in-polygon test on centroid.
	 */
	_isContainedIn( inner, outer ) {
		// Calculate centroid of inner contour
		const centroid = this._calculateCentroid( inner.points );

		// Check if centroid is inside outer contour
		return this._pointInPolygon( centroid, outer.points );
	}

	/**
	 * Calculates centroid of a set of points.
	 */
	_calculateCentroid( points ) {
		let sumX = 0, sumY = 0;
		for ( const p of points ) {
			sumX += p.x;
			sumY += p.y;
		}
		return {
			x: sumX / points.length,
			y: sumY / points.length
		};
	}

	/**
	 * Point-in-polygon test using even-odd rule.
	 * Adapted from hatchCalculator.js
	 */
	_pointInPolygon( point, polygon ) {
		let inside = false;
		const n = polygon.length;

		for ( let i = 0, j = n - 1; i < n; j = i++ ) {
			const xi = polygon[i].x, yi = polygon[i].y;
			const xj = polygon[j].x, yj = polygon[j].y;

			const intersect = ( ( yi > point.y ) !== ( yj > point.y ) ) &&
				( point.x < ( xj - xi ) * ( point.y - yi ) / ( yj - yi + 1e-30 ) + xi );

			if ( intersect ) inside = !inside;
		}

		return inside;
	}

	/**
	 * Checks if two bounding boxes overlap.
	 */
	_boxesOverlap( box1, box2 ) {
		return !(
			box1.max.x < box2.min.x ||
			box1.min.x > box2.max.x ||
			box1.max.y < box2.min.y ||
			box1.min.y > box2.max.y
		);
	}

	/**
	 * Checks if two contours overlap (more precise than box check).
	 * Returns true if any point of one is inside the other.
	 */
	_contoursOverlap( contour1, contour2 ) {
		// Check if any point of contour1 is inside contour2
		for ( const p of contour1.points ) {
			if ( this._pointInPolygon( p, contour2.points ) ) {
				return true;
			}
		}

		// Check if any point of contour2 is inside contour1
		for ( const p of contour2.points ) {
			if ( this._pointInPolygon( p, contour1.points ) ) {
				return true;
			}
		}

		return false;
	}
}
