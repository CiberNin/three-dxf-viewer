/**
 * DXF export utility using dxf-writer.
 * Exports polygon contours as LWPOLYLINE entities.
 */

import Drawing from 'dxf-writer';

/**
 * Unit name to dxf-writer unit string mapping.
 */
const UNIT_MAP = {
	'Inches': 'Inches',
	'Feet': 'Feet',
	'Millimeters': 'Millimeters',
	'Centimeters': 'Centimeters',
	'Meters': 'Meters',
	'inches': 'Inches',
	'feet': 'Feet',
	'millimeters': 'Millimeters',
	'mm': 'Millimeters',
	'centimeters': 'Centimeters',
	'cm': 'Centimeters',
	'meters': 'Meters',
	'm': 'Meters',
	'in': 'Inches',
	'ft': 'Feet'
};

/**
 * Export contours to DXF format.
 *
 * @param {Array<{points: [{x, y}], isHole?: boolean}>} contours - Array of contours to export
 * @param {Object} options - Export options
 * @param {string} options.units - Unit name (e.g., 'Inches', 'Millimeters')
 * @param {string} options.layerName - Layer name for entities (default: '0')
 * @param {number} options.color - ACI color code (default: 7 = white/black)
 * @returns {string} - DXF file content as string
 */
export function exportToDxf( contours, options = {} ) {
	const {
		units = 'Inches',
		layerName = 'OFFSET',
		color = 3 // Green in ACI
	} = options;

	const d = new Drawing();

	// Set units if supported
	const unitString = UNIT_MAP[ units ] || 'Inches';
	if ( d.setUnits ) {
		d.setUnits( unitString );
	}

	// Add layer for offset geometry
	d.addLayer( layerName, color, 'CONTINUOUS' );
	d.setActiveLayer( layerName );

	// Add each contour as a polyline
	for ( const contour of contours ) {
		if ( !contour.points || contour.points.length < 2 ) continue;

		// Convert points to [x, y] array format
		const points = contour.points.map( p => [ p.x, p.y ] );

		// Draw polyline (closed)
		d.drawPolyline( points, true );
	}

	return d.toDxfString();
}

/**
 * ACI color codes for common colors.
 */
export const ACI_COLORS = {
	RED: 1,
	YELLOW: 2,
	GREEN: 3,
	CYAN: 4,
	BLUE: 5,
	MAGENTA: 6,
	WHITE: 7,
	GRAY: 8,
	PURPLE: 200 // Approximate purple in ACI
};

/**
 * Export multiple layers to DXF format.
 *
 * @param {Array<{name: string, color: number, contours: Array<{points: [{x, y}]}>}>} layers
 * @param {Object} options - Export options
 * @param {string} options.units - Unit name
 * @returns {string} - DXF file content as string
 */
export function exportMultiLayerDxf( layers, options = {} ) {
	const { units = 'Inches' } = options;

	const d = new Drawing();

	// Set units if supported
	const unitString = UNIT_MAP[ units ] || 'Inches';
	if ( d.setUnits ) {
		d.setUnits( unitString );
	}

	// Create all layers first
	for ( const layer of layers ) {
		d.addLayer( layer.name, layer.color || ACI_COLORS.WHITE, 'CONTINUOUS' );
	}

	// Add contours to each layer
	for ( const layer of layers ) {
		d.setActiveLayer( layer.name );

		for ( const contour of ( layer.contours || [] ) ) {
			if ( !contour.points || contour.points.length < 2 ) continue;

			const points = contour.points.map( p => [ p.x, p.y ] );
			d.drawPolyline( points, true );
		}
	}

	return d.toDxfString();
}

/**
 * Export grid layout with parts and optional imposters to DXF.
 *
 * @param {Object} options
 * @param {Array<{points: Array<{x, y}>}>} options.partContours - Part geometry contours
 * @param {Array<{points: Array<{x, y}>}>} options.imposterContours - Imposter geometry contours
 * @param {boolean} options.includeImposters - Whether to include imposter layer
 * @param {string} options.units - Unit name
 * @param {string} options.filename - Output filename
 */
export function exportGridDxf( options ) {
	const {
		partContours = [],
		imposterContours = [],
		includeImposters = false,
		units = 'Inches',
		filename = 'grid.dxf'
	} = options;

	const layers = [
		{
			name: 'PARTS',
			color: ACI_COLORS.WHITE,
			contours: partContours
		}
	];

	if ( includeImposters && imposterContours.length > 0 ) {
		layers.push( {
			name: 'IMPOSTERS',
			color: ACI_COLORS.PURPLE,
			contours: imposterContours
		} );
	}

	const dxfContent = exportMultiLayerDxf( layers, { units } );
	downloadDxf( dxfContent, filename );
}

/**
 * Trigger browser download of DXF content.
 *
 * @param {string} dxfContent - DXF file content
 * @param {string} filename - Download filename (default: 'export.dxf')
 */
export function downloadDxf( dxfContent, filename = 'export.dxf' ) {
	const blob = new Blob( [ dxfContent ], { type: 'application/dxf' } );
	const url = URL.createObjectURL( blob );

	const a = document.createElement( 'a' );
	a.href = url;
	a.download = filename;
	document.body.appendChild( a );
	a.click();
	document.body.removeChild( a );

	URL.revokeObjectURL( url );
}

/**
 * Export offset contours directly to download.
 *
 * @param {Array<{points: [{x, y}], isHole?: boolean}>} contours - Contours to export
 * @param {string} filename - Download filename
 * @param {Object} options - Export options (units, layerName, color)
 */
export function exportAndDownload( contours, filename = 'offset.dxf', options = {} ) {
	const dxfContent = exportToDxf( contours, options );
	downloadDxf( dxfContent, filename );
}
