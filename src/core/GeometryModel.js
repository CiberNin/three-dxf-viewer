/**
 * GeometryModel - Single source of truth for all geometry data.
 *
 * All rendering, exporting, and CSG operations flow through this model.
 * Format-agnostic: doesn't care if geometry came from DXF, SVG, or procedural generation.
 */

/**
 * @typedef {Object} Point
 * @property {number} x
 * @property {number} y
 * @property {number} [z=0]
 */

/**
 * @typedef {Object} ShapePolyline
 * @property {'polyline'} type
 * @property {Point[]} points
 * @property {boolean} closed
 */

/**
 * @typedef {Object} ShapeCircle
 * @property {'circle'} type
 * @property {Point} center
 * @property {number} radius
 */

/**
 * @typedef {Object} ShapeArc
 * @property {'arc'} type
 * @property {Point} center
 * @property {number} radius
 * @property {number} startAngle - radians
 * @property {number} endAngle - radians
 */

/**
 * @typedef {Object} ShapeEllipse
 * @property {'ellipse'} type
 * @property {Point} center
 * @property {number} radiusX
 * @property {number} radiusY
 * @property {number} rotation - radians
 * @property {number} startAngle - radians
 * @property {number} endAngle - radians
 */

/**
 * @typedef {Object} ShapeSpline
 * @property {'spline'} type
 * @property {Point[]} controlPoints
 * @property {number} degree
 * @property {number[]} knots
 * @property {number[]} [weights]
 */

/**
 * @typedef {Object} ShapePolygon
 * @property {'polygon'} type
 * @property {Point[]} points - outer boundary
 * @property {Array<{points: Point[]}>} [holes] - inner holes
 */

/**
 * @typedef {ShapePolyline|ShapeCircle|ShapeArc|ShapeEllipse|ShapeSpline|ShapePolygon} Shape
 */

/**
 * @typedef {Object} LayerMetadata
 * @property {string} name
 * @property {string} color - hex color
 * @property {boolean} visible
 * @property {boolean} [frozen]
 * @property {boolean} [locked]
 * @property {string} [lineType]
 */

/**
 * @typedef {Object} Layer
 * @property {LayerMetadata} metadata
 * @property {Shape[]} shapes
 */

export class GeometryModel {
	constructor() {
		/** @type {Map<string, Layer>} */
		this.layers = new Map();

		/** @type {string} */
		this.units = 'mm';

		/** @type {number} - scale factor from original units to mm */
		this.unitScale = 1;
	}

	/**
	 * Clear all data
	 */
	clear() {
		this.layers.clear();
		this.units = 'mm';
		this.unitScale = 1;
	}

	/**
	 * Ensure a layer exists, creating it if necessary
	 * @param {string} name
	 * @param {Partial<LayerMetadata>} [metadata]
	 * @returns {Layer}
	 */
	ensureLayer( name, metadata = {} ) {
		if ( !this.layers.has( name ) ) {
			this.layers.set( name, {
				metadata: {
					name,
					color: metadata.color || '#ffffff',
					visible: metadata.visible !== false,
					frozen: metadata.frozen || false,
					locked: metadata.locked || false,
					lineType: metadata.lineType || 'CONTINUOUS'
				},
				shapes: []
			} );
		} else if ( Object.keys( metadata ).length > 0 ) {
			// Update metadata if provided
			const layer = this.layers.get( name );
			Object.assign( layer.metadata, metadata );
		}
		return this.layers.get( name );
	}

	/**
	 * Add a shape to a layer
	 * @param {string} layerName
	 * @param {Shape} shape
	 */
	addShape( layerName, shape ) {
		const layer = this.ensureLayer( layerName );
		layer.shapes.push( shape );
	}

	/**
	 * Get all shapes from specified layers
	 * @param {string[]} [layerNames] - if not provided, returns all layers
	 * @returns {Shape[]}
	 */
	getShapes( layerNames ) {
		const shapes = [];
		const names = layerNames || Array.from( this.layers.keys() );

		for ( const name of names ) {
			const layer = this.layers.get( name );
			if ( layer && layer.metadata.visible ) {
				shapes.push( ...layer.shapes );
			}
		}

		return shapes;
	}

	/**
	 * Get shapes organized by layer
	 * @param {string[]} [layerNames]
	 * @returns {Map<string, Shape[]>}
	 */
	getShapesByLayer( layerNames ) {
		const result = new Map();
		const names = layerNames || Array.from( this.layers.keys() );

		for ( const name of names ) {
			const layer = this.layers.get( name );
			if ( layer ) {
				result.set( name, [ ...layer.shapes ] );
			}
		}

		return result;
	}

	/**
	 * Get layer names
	 * @returns {string[]}
	 */
	getLayerNames() {
		return Array.from( this.layers.keys() );
	}

	/**
	 * Get layer metadata
	 * @param {string} name
	 * @returns {LayerMetadata|null}
	 */
	getLayerMetadata( name ) {
		const layer = this.layers.get( name );
		return layer ? { ...layer.metadata } : null;
	}

	/**
	 * Set layer visibility
	 * @param {string} name
	 * @param {boolean} visible
	 */
	setLayerVisible( name, visible ) {
		const layer = this.layers.get( name );
		if ( layer ) {
			layer.metadata.visible = visible;
		}
	}

	/**
	 * Clone the model
	 * @returns {GeometryModel}
	 */
	clone() {
		const copy = new GeometryModel();
		copy.units = this.units;
		copy.unitScale = this.unitScale;

		for ( const [ name, layer ] of this.layers ) {
			copy.layers.set( name, {
				metadata: { ...layer.metadata },
				shapes: layer.shapes.map( s => this._cloneShape( s ) )
			} );
		}

		return copy;
	}

	/**
	 * Deep clone a shape
	 * @param {Shape} shape
	 * @returns {Shape}
	 */
	_cloneShape( shape ) {
		switch ( shape.type ) {
			case 'polyline':
			case 'polygon':
				return {
					...shape,
					points: shape.points.map( p => ( { ...p } ) ),
					holes: shape.holes?.map( h => ( { points: h.points.map( p => ( { ...p } ) ) } ) )
				};
			case 'circle':
			case 'arc':
			case 'ellipse':
				return {
					...shape,
					center: { ...shape.center }
				};
			case 'spline':
				return {
					...shape,
					controlPoints: shape.controlPoints.map( p => ( { ...p } ) ),
					knots: [ ...shape.knots ],
					weights: shape.weights ? [ ...shape.weights ] : undefined
				};
			default:
				return { ...shape };
		}
	}

	/**
	 * Convert a shape to a polyline (tessellate curves)
	 * @param {Shape} shape
	 * @param {Object} [options]
	 * @param {number} [options.arcSegments=72] - segments for full circle
	 * @param {number} [options.splineSegments=25] - segments per spline segment
	 * @returns {ShapePolyline}
	 */
	static tessellate( shape, options = {} ) {
		const { arcSegments = 72, splineSegments = 25 } = options;

		switch ( shape.type ) {
			case 'polyline':
				return shape;

			case 'polygon':
				return {
					type: 'polyline',
					points: [ ...shape.points ],
					closed: true
				};

			case 'circle':
				return {
					type: 'polyline',
					points: GeometryModel._circleToPoints( shape.center, shape.radius, arcSegments ),
					closed: true
				};

			case 'arc':
				return {
					type: 'polyline',
					points: GeometryModel._arcToPoints(
						shape.center,
						shape.radius,
						shape.startAngle,
						shape.endAngle,
						arcSegments
					),
					closed: false
				};

			case 'ellipse':
				return {
					type: 'polyline',
					points: GeometryModel._ellipseToPoints(
						shape.center,
						shape.radiusX,
						shape.radiusY,
						shape.rotation,
						shape.startAngle,
						shape.endAngle,
						arcSegments
					),
					closed: Math.abs( shape.endAngle - shape.startAngle - Math.PI * 2 ) < 0.001
				};

			case 'spline':
				return {
					type: 'polyline',
					points: GeometryModel._splineToPoints( shape, splineSegments ),
					closed: false
				};

			default:
				throw new Error( `Unknown shape type: ${shape.type}` );
		}
	}

	static _circleToPoints( center, radius, segments ) {
		const points = [];
		for ( let i = 0; i <= segments; i++ ) {
			const angle = ( i / segments ) * Math.PI * 2;
			points.push( {
				x: center.x + Math.cos( angle ) * radius,
				y: center.y + Math.sin( angle ) * radius,
				z: center.z || 0
			} );
		}
		return points;
	}

	static _arcToPoints( center, radius, startAngle, endAngle, fullCircleSegments ) {
		const arcSpan = endAngle - startAngle;
		const segments = Math.max( 8, Math.ceil( Math.abs( arcSpan ) / ( Math.PI * 2 ) * fullCircleSegments ) );
		const points = [];

		for ( let i = 0; i <= segments; i++ ) {
			const angle = startAngle + ( i / segments ) * arcSpan;
			points.push( {
				x: center.x + Math.cos( angle ) * radius,
				y: center.y + Math.sin( angle ) * radius,
				z: center.z || 0
			} );
		}
		return points;
	}

	static _ellipseToPoints( center, radiusX, radiusY, rotation, startAngle, endAngle, fullCircleSegments ) {
		const arcSpan = endAngle - startAngle;
		const segments = Math.max( 8, Math.ceil( Math.abs( arcSpan ) / ( Math.PI * 2 ) * fullCircleSegments ) );
		const points = [];
		const cos = Math.cos( rotation );
		const sin = Math.sin( rotation );

		for ( let i = 0; i <= segments; i++ ) {
			const angle = startAngle + ( i / segments ) * arcSpan;
			const x = Math.cos( angle ) * radiusX;
			const y = Math.sin( angle ) * radiusY;
			points.push( {
				x: center.x + x * cos - y * sin,
				y: center.y + x * sin + y * cos,
				z: center.z || 0
			} );
		}
		return points;
	}

	static _splineToPoints( shape, interpolationsPerSegment ) {
		// B-spline evaluation
		const { controlPoints, degree, knots, weights } = shape;
		const points = [];

		const controlPointsArray = controlPoints.map( p => [ p.x, p.y ] );
		const domain = [ knots[ degree ], knots[ knots.length - 1 - degree ] ];

		// Find unique knot segments
		const segmentTs = [ knots[ degree ] ];
		for ( let k = degree + 1; k < knots.length - degree; ++k ) {
			if ( segmentTs[ segmentTs.length - 1 ] !== knots[ k ] ) {
				segmentTs.push( knots[ k ] );
			}
		}

		for ( let i = 1; i < segmentTs.length; ++i ) {
			const uMin = segmentTs[ i - 1 ];
			const uMax = segmentTs[ i ];

			for ( let k = 0; k <= interpolationsPerSegment; ++k ) {
				const u = k / interpolationsPerSegment * ( uMax - uMin ) + uMin;
				let t = ( u - domain[ 0 ] ) / ( domain[ 1 ] - domain[ 0 ] );
				t = Math.max( 0, Math.min( 1, t ) );

				const p = GeometryModel._bSplinePoint( t, degree, controlPointsArray, knots, weights );
				if ( !isNaN( p[ 0 ] ) && !isNaN( p[ 1 ] ) ) {
					points.push( { x: p[ 0 ], y: p[ 1 ], z: 0 } );
				}
			}
		}

		return points;
	}

	/**
	 * Evaluate B-spline at parameter t
	 * Based on dxf library implementation
	 */
	static _bSplinePoint( t, degree, controlPoints, knots, weights ) {
		const n = controlPoints.length - 1;
		const d = controlPoints[ 0 ].length;

		// Find knot span
		let s;
		for ( s = degree; s < n + 1; ++s ) {
			if ( knots[ s + 1 ] >= t ) break;
		}
		if ( s > n ) s = n;

		// De Boor's algorithm
		const v = [];
		for ( let i = 0; i <= degree; ++i ) {
			const idx = s - degree + i;
			if ( weights ) {
				v[ i ] = controlPoints[ idx ].map( ( c, j ) => c * weights[ idx ] );
				v[ i ].push( weights[ idx ] );
			} else {
				v[ i ] = [ ...controlPoints[ idx ] ];
			}
		}

		for ( let r = 1; r <= degree; ++r ) {
			for ( let j = degree; j >= r; --j ) {
				const alpha = ( t - knots[ s - degree + j ] ) / ( knots[ s + 1 + j - r ] - knots[ s - degree + j ] );
				for ( let k = 0; k < v[ j ].length; ++k ) {
					v[ j ][ k ] = ( 1 - alpha ) * v[ j - 1 ][ k ] + alpha * v[ j ][ k ];
				}
			}
		}

		const result = v[ degree ];
		if ( weights ) {
			const w = result[ d ];
			return result.slice( 0, d ).map( c => c / w );
		}
		return result;
	}

	/**
	 * Get all shapes as tessellated polylines (for export or CSG)
	 * @param {string[]} [layerNames]
	 * @param {Object} [options]
	 * @returns {Map<string, ShapePolyline[]>}
	 */
	getTessellatedByLayer( layerNames, options ) {
		const result = new Map();
		const names = layerNames || Array.from( this.layers.keys() );

		for ( const name of names ) {
			const layer = this.layers.get( name );
			if ( layer && layer.metadata.visible ) {
				result.set( name, layer.shapes.map( s => GeometryModel.tessellate( s, options ) ) );
			}
		}

		return result;
	}
}
