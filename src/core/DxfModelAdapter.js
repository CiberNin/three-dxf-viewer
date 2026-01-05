/**
 * DxfModelAdapter - Converts parsed DXF data into GeometryModel
 *
 * Takes the output from the dxf library parser and populates a GeometryModel.
 */

import { GeometryModel } from './GeometryModel.js';
import * as createArcFromPolyline from 'dxf/lib/util/createArcForLWPolyline';

/**
 * DXF unit codes to unit names
 */
const DXF_UNITS = {
	0: 'unitless',
	1: 'inches',
	2: 'feet',
	3: 'miles',
	4: 'mm',
	5: 'cm',
	6: 'm',
	7: 'km',
	8: 'microinches',
	9: 'mils',
	10: 'yards',
	11: 'angstroms',
	12: 'nanometers',
	13: 'microns',
	14: 'decimeters',
	15: 'decameters',
	16: 'hectometers',
	17: 'gigameters',
	18: 'au',
	19: 'lightyears',
	20: 'parsecs'
};

/**
 * Conversion factors to mm
 */
const UNIT_TO_MM = {
	0: 1,           // Unitless - assume mm
	1: 25.4,        // Inches
	2: 304.8,       // Feet
	3: 1609344,     // Miles
	4: 1,           // mm
	5: 10,          // cm
	6: 1000,        // m
	7: 1000000,     // km
	8: 0.0000254,   // Microinches
	9: 0.0254,      // Mils
	10: 914.4,      // Yards
	11: 1e-7,       // Angstroms
	12: 1e-6,       // Nanometers
	13: 0.001,      // Microns
	14: 100,        // Decimeters
	15: 10000,      // Decameters
	16: 100000,     // Hectometers
	17: 1e12,       // Gigameters
	18: 1.496e14,   // AU
	19: 9.461e18,   // Light years
	20: 3.086e19    // Parsecs
};

export class DxfModelAdapter {
	/**
	 * Convert parsed DXF data to a GeometryModel
	 * @param {Object} dxfData - Parsed DXF data from dxf library
	 * @param {Object} [options]
	 * @param {Object} [options.layerColors] - Parsed layer color info
	 * @returns {GeometryModel}
	 */
	static toModel( dxfData, options = {} ) {
		const model = new GeometryModel();
		const adapter = new DxfModelAdapter( dxfData, model, options );
		adapter.convert();
		return model;
	}

	constructor( dxfData, model, options = {} ) {
		this.dxfData = dxfData;
		this.model = model;
		this.options = options;
		this.layerColors = options.layerColors || {};
	}

	convert() {
		// Set units
		const insUnits = this.dxfData.header?.insUnits || 0;
		this.model.units = DXF_UNITS[ insUnits ] || 'mm';
		this.model.unitScale = UNIT_TO_MM[ insUnits ] || 1;

		// Process layers metadata
		this._processLayers();

		// Process entities
		for ( const entity of this.dxfData.entities || [] ) {
			this._processEntity( entity );
		}

		// Process block inserts (expand them inline)
		this._processInserts();
	}

	_processLayers() {
		const layers = this.dxfData.tables?.layers || {};

		for ( const [ name, layer ] of Object.entries( layers ) ) {
			const color = this._getLayerColor( layer );
			const visible = this._isLayerVisible( layer );
			const flags = this._parseLayerFlags( layer.flags || 0 );

			this.model.ensureLayer( name, {
				color,
				visible,
				frozen: flags.frozen,
				locked: flags.locked,
				lineType: layer.lineTypeName || 'CONTINUOUS'
			} );
		}

		// Ensure default layer exists
		this.model.ensureLayer( '0', { color: '#ffffff', visible: true } );
	}

	_getLayerColor( layer ) {
		// If we have pre-parsed layer colors, use them
		if ( this.layerColors[ layer.name ]?.color ) {
			return this.layerColors[ layer.name ].color;
		}

		// Otherwise convert from color number
		const colorNum = layer.colorNumber;
		if ( colorNum === undefined || colorNum < 0 ) {
			return '#ffffff';
		}

		return this._aciToHex( colorNum );
	}

	_isLayerVisible( layer ) {
		if ( layer.colorNumber < 0 ) return false;
		if ( layer.plot === false ) return false;
		return true;
	}

	_parseLayerFlags( flag ) {
		return {
			frozen: ( flag & 1 ) !== 0,
			locked: ( flag & 4 ) !== 0,
			dependent: ( flag & 16 ) !== 0
		};
	}

	_processEntity( entity ) {
		const layerName = entity.layer || '0';

		// Skip invisible layers
		const layer = this.model.layers.get( layerName );
		if ( layer && !layer.metadata.visible ) {
			return;
		}

		switch ( entity.type ) {
			case 'LINE':
				this._processLine( entity, layerName );
				break;
			case 'POLYLINE':
			case 'LWPOLYLINE':
				this._processPolyline( entity, layerName );
				break;
			case 'CIRCLE':
				this._processCircle( entity, layerName );
				break;
			case 'ARC':
				this._processArc( entity, layerName );
				break;
			case 'ELLIPSE':
				this._processEllipse( entity, layerName );
				break;
			case 'SPLINE':
				this._processSpline( entity, layerName );
				break;
			// Skip non-geometric entities for now
			case 'TEXT':
			case 'MTEXT':
			case 'DIMENSION':
			case 'INSERT':
			case 'HATCH':
			case 'SOLID':
			case 'POINT':
				// These can be added later if needed
				break;
		}
	}

	_processLine( entity, layerName ) {
		const extZ = entity.extrusionZ ?? 1;

		this.model.addShape( layerName, {
			type: 'polyline',
			points: [
				{
					x: extZ * entity.start.x,
					y: entity.start.y,
					z: entity.start.z || 0
				},
				{
					x: extZ * entity.end.x,
					y: entity.end.y,
					z: entity.end.z || 0
				}
			],
			closed: false
		} );
	}

	_processPolyline( entity, layerName ) {
		const vertices = entity.vertices || [];
		if ( vertices.length < 2 ) return;

		const points = this._expandPolylineVertices( vertices, entity.closed );

		this.model.addShape( layerName, {
			type: 'polyline',
			points,
			closed: !!entity.closed
		} );
	}

	_expandPolylineVertices( vertices, closed ) {
		const points = [];
		const numSegments = closed ? vertices.length : vertices.length - 1;

		for ( let i = 0; i < numSegments; ++i ) {
			const fromV = vertices[ i ];
			const toV = vertices[ ( i + 1 ) % vertices.length ];
			const bulge = fromV.bulge;

			points.push( {
				x: fromV.x,
				y: fromV.y,
				z: fromV.z || 0
			} );

			// Handle bulge (arc segments in polyline)
			if ( bulge ) {
				const arcPoints = createArcFromPolyline.default(
					[ fromV.x, fromV.y, fromV.z || 0 ],
					[ toV.x, toV.y, toV.z || 0 ],
					bulge
				);

				for ( const arc of arcPoints ) {
					points.push( {
						x: arc[ 0 ],
						y: arc[ 1 ],
						z: arc.length > 2 ? arc[ 2 ] : 0
					} );
				}
			}
		}

		// Close the loop if needed
		if ( closed && points.length > 0 ) {
			points.push( { ...points[ 0 ] } );
		}

		return points;
	}

	_processCircle( entity, layerName ) {
		const center = {
			x: entity.center?.x ?? entity.x ?? 0,
			y: entity.center?.y ?? entity.y ?? 0,
			z: entity.center?.z ?? entity.z ?? 0
		};

		this.model.addShape( layerName, {
			type: 'circle',
			center,
			radius: entity.r ?? entity.radius ?? 0
		} );
	}

	_processArc( entity, layerName ) {
		const center = {
			x: entity.center?.x ?? entity.x ?? 0,
			y: entity.center?.y ?? entity.y ?? 0,
			z: entity.center?.z ?? entity.z ?? 0
		};

		let startAngle = entity.startAngle;
		let endAngle = entity.endAngle;

		// Handle negative extrusion (mirrored)
		if ( entity.extrusionZ < 0 ) {
			const temp = Math.PI - startAngle;
			startAngle = Math.PI - endAngle;
			endAngle = temp;
			center.x = -center.x;
		}

		this.model.addShape( layerName, {
			type: 'arc',
			center,
			radius: entity.r ?? entity.radius ?? 0,
			startAngle,
			endAngle
		} );
	}

	_processEllipse( entity, layerName ) {
		const center = {
			x: entity.center?.x ?? entity.x ?? 0,
			y: entity.center?.y ?? entity.y ?? 0,
			z: entity.center?.z ?? entity.z ?? 0
		};

		const radiusX = Math.sqrt( entity.majorX ** 2 + entity.majorY ** 2 );
		const radiusY = radiusX * entity.axisRatio;
		const rotation = Math.atan2(
			entity.majorY,
			entity.extrusionZ < 0 ? -entity.majorX : entity.majorX
		);

		this.model.addShape( layerName, {
			type: 'ellipse',
			center,
			radiusX,
			radiusY,
			rotation,
			startAngle: entity.startAngle,
			endAngle: entity.endAngle
		} );
	}

	_processSpline( entity, layerName ) {
		if ( !entity.controlPoints || entity.controlPoints.length < 2 ) {
			return;
		}

		this.model.addShape( layerName, {
			type: 'spline',
			controlPoints: entity.controlPoints.map( p => ( {
				x: p.x,
				y: p.y,
				z: p.z || 0
			} ) ),
			degree: entity.degree || 3,
			knots: entity.knots || [],
			weights: entity.weights
		} );
	}

	_processInserts() {
		// For now, skip INSERT entities (block references)
		// A full implementation would recursively expand blocks
		// This can be added if needed for your use case
	}

	/**
	 * Convert AutoCAD Color Index to hex
	 * @param {number} aci
	 * @returns {string}
	 */
	_aciToHex( aci ) {
		// Standard ACI colors
		const aciColors = {
			1: '#ff0000',   // Red
			2: '#ffff00',   // Yellow
			3: '#00ff00',   // Green
			4: '#00ffff',   // Cyan
			5: '#0000ff',   // Blue
			6: '#ff00ff',   // Magenta
			7: '#ffffff',   // White
			8: '#808080',   // Gray
			9: '#c0c0c0'    // Light gray
		};

		if ( aciColors[ aci ] ) {
			return aciColors[ aci ];
		}

		// For other ACI values, generate a color based on index
		// This is a simplified approach - full ACI table has 255 colors
		if ( aci >= 10 && aci <= 255 ) {
			const hue = ( ( aci - 10 ) / 245 ) * 360;
			return `hsl(${hue}, 70%, 50%)`;
		}

		return '#ffffff';
	}
}
