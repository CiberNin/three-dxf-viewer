/**
 * ModelExporter - Export GeometryModel to various formats
 *
 * Exports geometry from the model to DXF, SVG, or other formats.
 */

import Drawing from 'dxf-writer';
import { GeometryModel } from './GeometryModel.js';

/**
 * Unit name to dxf-writer unit string mapping
 */
const UNIT_MAP = {
	'inches': 'Inches',
	'feet': 'Feet',
	'mm': 'Millimeters',
	'cm': 'Centimeters',
	'm': 'Meters',
	'millimeters': 'Millimeters',
	'centimeters': 'Centimeters',
	'meters': 'Meters',
	'unitless': 'Unitless'
};

/**
 * Color hex to ACI (AutoCAD Color Index)
 */
const HEX_TO_ACI = {
	'#ff0000': 1,
	'#ffff00': 2,
	'#00ff00': 3,
	'#00ffff': 4,
	'#0000ff': 5,
	'#ff00ff': 6,
	'#ffffff': 7,
	'#808080': 8,
	'#c0c0c0': 9
};

export class ModelExporter {
	/**
	 * Export selected layers from a GeometryModel to DXF
	 * @param {GeometryModel} model
	 * @param {Object} [options]
	 * @param {string[]} [options.layers] - Layer names to export (all if not specified)
	 * @param {string} [options.units] - Override units
	 * @param {boolean} [options.tessellate=true] - Tessellate curves to polylines
	 * @returns {string} DXF file content
	 */
	static toDxf( model, options = {} ) {
		const exporter = new ModelExporter( model, options );
		return exporter.exportDxf();
	}

	/**
	 * Export and trigger download
	 * @param {GeometryModel} model
	 * @param {string} filename
	 * @param {Object} [options]
	 */
	static downloadDxf( model, filename = 'export.dxf', options = {} ) {
		const content = ModelExporter.toDxf( model, options );
		ModelExporter._download( content, filename, 'application/dxf' );
	}

	/**
	 * Export selected layers to SVG
	 * @param {GeometryModel} model
	 * @param {Object} [options]
	 * @param {string[]} [options.layers] - Layer names to export
	 * @param {number} [options.width] - SVG width
	 * @param {number} [options.height] - SVG height
	 * @param {boolean} [options.flipY=true] - Flip Y axis (SVG has Y down)
	 * @returns {string} SVG content
	 */
	static toSvg( model, options = {} ) {
		const exporter = new ModelExporter( model, options );
		return exporter.exportSvg();
	}

	/**
	 * Export and trigger SVG download
	 * @param {GeometryModel} model
	 * @param {string} filename
	 * @param {Object} [options]
	 */
	static downloadSvg( model, filename = 'export.svg', options = {} ) {
		const content = ModelExporter.toSvg( model, options );
		ModelExporter._download( content, filename, 'image/svg+xml' );
	}

	constructor( model, options = {} ) {
		this.model = model;
		this.options = {
			tessellate: true,
			flipY: true,
			...options
		};
		this.layerNames = options.layers || model.getLayerNames();
	}

	exportDxf() {
		const d = new Drawing();

		// Set units
		const unitString = UNIT_MAP[ this.model.units ] || 'Millimeters';
		if ( d.setUnits ) {
			d.setUnits( unitString );
		}

		// Create all layers first
		for ( const layerName of this.layerNames ) {
			const metadata = this.model.getLayerMetadata( layerName );
			if ( !metadata ) continue;

			const color = this._hexToAci( metadata.color );
			d.addLayer( layerName, color, 'CONTINUOUS' );
		}

		// Export shapes from each layer
		for ( const layerName of this.layerNames ) {
			const layer = this.model.layers.get( layerName );
			if ( !layer ) continue;

			d.setActiveLayer( layerName );

			for ( const shape of layer.shapes ) {
				this._exportShapeToDxf( d, shape );
			}
		}

		return d.toDxfString();
	}

	_exportShapeToDxf( drawing, shape ) {
		if ( this.options.tessellate || shape.type === 'spline' ) {
			// Export as polyline
			const tessellated = GeometryModel.tessellate( shape );
			this._exportPolylineToDxf( drawing, tessellated );
		} else {
			// Export native entity type
			switch ( shape.type ) {
				case 'polyline':
				case 'polygon':
					this._exportPolylineToDxf( drawing, shape );
					break;
				case 'circle':
					drawing.drawCircle( shape.center.x, shape.center.y, shape.radius );
					break;
				case 'arc':
					drawing.drawArc(
						shape.center.x,
						shape.center.y,
						shape.radius,
						shape.startAngle * 180 / Math.PI,
						shape.endAngle * 180 / Math.PI
					);
					break;
				case 'ellipse':
					// dxf-writer doesn't support ellipse, tessellate
					const tessellated = GeometryModel.tessellate( shape );
					this._exportPolylineToDxf( drawing, tessellated );
					break;
				default:
					console.warn( `Cannot export shape type: ${shape.type}` );
			}
		}
	}

	_exportPolylineToDxf( drawing, shape ) {
		const points = shape.points || [];
		if ( points.length < 2 ) return;

		const pointsArray = points.map( p => [ p.x, p.y ] );
		drawing.drawPolyline( pointsArray, shape.closed );
	}

	exportSvg() {
		// Calculate bounds
		const bounds = this._calculateBounds();
		if ( !bounds ) {
			return '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
		}

		const padding = 10;
		const width = this.options.width || ( bounds.maxX - bounds.minX + padding * 2 );
		const height = this.options.height || ( bounds.maxY - bounds.minY + padding * 2 );

		const paths = [];

		for ( const layerName of this.layerNames ) {
			const layer = this.model.layers.get( layerName );
			if ( !layer ) continue;

			const color = layer.metadata.color || '#ffffff';

			for ( const shape of layer.shapes ) {
				const pathData = this._shapeToSvgPath( shape, bounds, padding );
				if ( pathData ) {
					paths.push( `<path d="${pathData}" stroke="${color}" fill="none" stroke-width="1"/>` );
				}
			}
		}

		return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg"
     width="${width}" height="${height}"
     viewBox="0 0 ${width} ${height}">
  <g>
    ${paths.join( '\n    ' )}
  </g>
</svg>`;
	}

	_shapeToSvgPath( shape, bounds, padding ) {
		const tessellated = GeometryModel.tessellate( shape );
		const points = tessellated.points;
		if ( points.length < 2 ) return null;

		const transformX = x => x - bounds.minX + padding;
		const transformY = y => this.options.flipY
			? ( bounds.maxY - y + padding )
			: ( y - bounds.minY + padding );

		const parts = [];
		parts.push( `M ${transformX( points[ 0 ].x )} ${transformY( points[ 0 ].y )}` );

		for ( let i = 1; i < points.length; i++ ) {
			parts.push( `L ${transformX( points[ i ].x )} ${transformY( points[ i ].y )}` );
		}

		if ( tessellated.closed ) {
			parts.push( 'Z' );
		}

		return parts.join( ' ' );
	}

	_calculateBounds() {
		let minX = Infinity, minY = Infinity;
		let maxX = -Infinity, maxY = -Infinity;
		let hasPoints = false;

		for ( const layerName of this.layerNames ) {
			const layer = this.model.layers.get( layerName );
			if ( !layer ) continue;

			for ( const shape of layer.shapes ) {
				const tessellated = GeometryModel.tessellate( shape );
				for ( const p of tessellated.points ) {
					hasPoints = true;
					minX = Math.min( minX, p.x );
					minY = Math.min( minY, p.y );
					maxX = Math.max( maxX, p.x );
					maxY = Math.max( maxY, p.y );
				}
			}
		}

		if ( !hasPoints ) return null;

		return { minX, minY, maxX, maxY };
	}

	_hexToAci( hexColor ) {
		if ( !hexColor ) return 7;

		const normalized = hexColor.toLowerCase();
		if ( HEX_TO_ACI[ normalized ] ) {
			return HEX_TO_ACI[ normalized ];
		}

		// Default to white
		return 7;
	}

	static _download( content, filename, mimeType ) {
		const blob = new Blob( [ content ], { type: mimeType } );
		const url = URL.createObjectURL( blob );

		const a = document.createElement( 'a' );
		a.href = url;
		a.download = filename;
		document.body.appendChild( a );
		a.click();
		document.body.removeChild( a );

		URL.revokeObjectURL( url );
	}
}

/**
 * ACI color codes for common colors (for convenience)
 */
export const ACI_COLORS = {
	RED: 1,
	YELLOW: 2,
	GREEN: 3,
	CYAN: 4,
	BLUE: 5,
	MAGENTA: 6,
	WHITE: 7,
	GRAY: 8
};
