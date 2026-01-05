/**
 * ModelRenderer - Renders a GeometryModel to Three.js objects
 *
 * Consumes the GeometryModel and produces Three.js Groups with Line/Mesh objects.
 */

import {
	Group,
	BufferGeometry,
	BufferAttribute,
	Line,
	LineBasicMaterial,
	ArcCurve,
	EllipseCurve,
	Color
} from 'three';
import { GeometryModel } from './GeometryModel.js';

/**
 * Material cache to avoid creating duplicate materials
 */
const materialCache = new Map();

export class ModelRenderer {
	/**
	 * Render a GeometryModel to a Three.js Group
	 * @param {GeometryModel} model
	 * @param {Object} [options]
	 * @param {boolean} [options.applyUnitScale=true] - Apply unit conversion scale
	 * @param {number} [options.arcSegments=72] - Segments for full circle
	 * @returns {Group}
	 */
	static render( model, options = {} ) {
		const renderer = new ModelRenderer( model, options );
		return renderer.render();
	}

	constructor( model, options = {} ) {
		this.model = model;
		this.options = {
			applyUnitScale: true,
			arcSegments: 72,
			...options
		};
	}

	render() {
		const root = new Group();
		root.name = 'GeometryModel';

		// Render each layer as a separate group
		for ( const [ layerName, layer ] of this.model.layers ) {
			if ( !layer.metadata.visible ) continue;

			const layerGroup = new Group();
			layerGroup.name = `Layer_${layerName}`;
			layerGroup.userData = {
				layerName,
				metadata: { ...layer.metadata }
			};

			const material = this._getMaterial( layer.metadata.color );

			for ( const shape of layer.shapes ) {
				const mesh = this._renderShape( shape, material );
				if ( mesh ) {
					mesh.userData = { shape };
					layerGroup.add( mesh );
				}
			}

			if ( layerGroup.children.length > 0 ) {
				root.add( layerGroup );
			}
		}

		// Apply unit scale
		if ( this.options.applyUnitScale && this.model.unitScale !== 1 ) {
			root.scale.setScalar( this.model.unitScale );
		}

		return root;
	}

	_renderShape( shape, material ) {
		switch ( shape.type ) {
			case 'polyline':
				return this._renderPolyline( shape, material );
			case 'polygon':
				return this._renderPolygon( shape, material );
			case 'circle':
				return this._renderCircle( shape, material );
			case 'arc':
				return this._renderArc( shape, material );
			case 'ellipse':
				return this._renderEllipse( shape, material );
			case 'spline':
				return this._renderSpline( shape, material );
			default:
				console.warn( `Unknown shape type: ${shape.type}` );
				return null;
		}
	}

	_renderPolyline( shape, material ) {
		const points = shape.points;
		if ( points.length < 2 ) return null;

		const geometry = new BufferGeometry().setFromPoints( points );
		const indices = this._generateLineIndices( points.length );
		geometry.setIndex( new BufferAttribute( new Uint16Array( indices ), 1 ) );

		return new Line( geometry, material );
	}

	_renderPolygon( shape, material ) {
		// Render polygon boundary as a polyline
		const points = [ ...shape.points ];
		if ( points.length < 3 ) return null;

		// Close the polygon
		if ( points[ 0 ].x !== points[ points.length - 1 ].x ||
			 points[ 0 ].y !== points[ points.length - 1 ].y ) {
			points.push( { ...points[ 0 ] } );
		}

		const geometry = new BufferGeometry().setFromPoints( points );
		const indices = this._generateLineIndices( points.length );
		geometry.setIndex( new BufferAttribute( new Uint16Array( indices ), 1 ) );

		const group = new Group();
		group.add( new Line( geometry, material ) );

		// Render holes
		if ( shape.holes ) {
			for ( const hole of shape.holes ) {
				const holePoints = [ ...hole.points ];
				if ( holePoints[ 0 ].x !== holePoints[ holePoints.length - 1 ].x ||
					 holePoints[ 0 ].y !== holePoints[ holePoints.length - 1 ].y ) {
					holePoints.push( { ...holePoints[ 0 ] } );
				}

				const holeGeom = new BufferGeometry().setFromPoints( holePoints );
				const holeIndices = this._generateLineIndices( holePoints.length );
				holeGeom.setIndex( new BufferAttribute( new Uint16Array( holeIndices ), 1 ) );
				group.add( new Line( holeGeom, material ) );
			}
		}

		return group;
	}

	_renderCircle( shape, material ) {
		const curve = new ArcCurve(
			0, 0,
			shape.radius,
			0,
			Math.PI * 2
		);

		const points = curve.getPoints( this.options.arcSegments );
		const geometry = new BufferGeometry().setFromPoints( points );
		const indices = this._generateLineIndices( points.length );
		geometry.setIndex( new BufferAttribute( new Uint16Array( indices ), 1 ) );

		geometry.translate( shape.center.x, shape.center.y, shape.center.z || 0 );

		return new Line( geometry, material );
	}

	_renderArc( shape, material ) {
		const arcSpan = shape.endAngle - shape.startAngle;
		const segments = Math.max( 8, Math.ceil( Math.abs( arcSpan ) / ( Math.PI * 2 ) * this.options.arcSegments ) );

		const curve = new ArcCurve(
			0, 0,
			shape.radius,
			shape.startAngle,
			shape.endAngle
		);

		const points = curve.getPoints( segments );
		const geometry = new BufferGeometry().setFromPoints( points );
		const indices = this._generateLineIndices( points.length );
		geometry.setIndex( new BufferAttribute( new Uint16Array( indices ), 1 ) );

		geometry.translate( shape.center.x, shape.center.y, shape.center.z || 0 );

		return new Line( geometry, material );
	}

	_renderEllipse( shape, material ) {
		const arcSpan = shape.endAngle - shape.startAngle;
		const segments = Math.max( 8, Math.ceil( Math.abs( arcSpan ) / ( Math.PI * 2 ) * this.options.arcSegments ) );

		const curve = new EllipseCurve(
			shape.center.x,
			shape.center.y,
			shape.radiusX,
			shape.radiusY,
			shape.startAngle,
			shape.endAngle,
			false,
			shape.rotation
		);

		const points = curve.getPoints( segments );
		const geometry = new BufferGeometry().setFromPoints( points );
		const indices = this._generateLineIndices( points.length );
		geometry.setIndex( new BufferAttribute( new Uint16Array( indices ), 1 ) );

		return new Line( geometry, material );
	}

	_renderSpline( shape, material ) {
		// Tessellate the spline and render as polyline
		const tessellated = GeometryModel.tessellate( shape );
		return this._renderPolyline( tessellated, material );
	}

	_generateLineIndices( numPoints ) {
		const indices = [];
		for ( let i = 0; i < numPoints - 1; i++ ) {
			indices.push( i, i + 1 );
		}
		return indices;
	}

	_getMaterial( colorHex ) {
		// Normalize color to hex number
		let colorValue;
		if ( typeof colorHex === 'string' ) {
			if ( colorHex.startsWith( '#' ) ) {
				colorValue = parseInt( colorHex.slice( 1 ), 16 );
			} else if ( colorHex.startsWith( 'hsl' ) ) {
				// Parse HSL and convert to hex
				const color = new Color();
				color.setStyle( colorHex );
				colorValue = color.getHex();
			} else {
				colorValue = parseInt( colorHex, 16 );
			}
		} else {
			colorValue = colorHex;
		}

		const key = `line_${colorValue}`;

		if ( materialCache.has( key ) ) {
			return materialCache.get( key );
		}

		const material = new LineBasicMaterial();
		material.color.setHex( colorValue );
		material.color.convertSRGBToLinear();
		material.name = key;

		materialCache.set( key, material );

		return material;
	}

	/**
	 * Clear the material cache
	 */
	static clearCache() {
		materialCache.clear();
	}
}
