import { DXFViewer } from '../../src/dxfViewer.js';
import { DXFExtruder } from '../../src/utils/dxfExtruder.js';
import { GeometryModel, ModelExporter, clipLinesAgainstShapes } from '../../src/core/index.js';
import { Boilerplate3D } from '../boilerplate3d.js';
import { LineTracer } from '../lineTracer.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { Group, Matrix4 } from 'three';
import GUI from 'lil-gui';

import { offsetContoursFlat } from '../../src/utils/polygonOffset.js';
import { exportAndDownload, exportGridDxf as exportGridDxfUtil } from '../../src/utils/dxfExporter.js';
import { computeBoundingImposter } from '../../src/utils/boundingImposter.js';
import { computeGridPositions, generateGridContours, generateGridImposters, optimizeGridSpacing } from '../../src/utils/gridLayout.js';
import { PDFLoader } from '../../src/utils/pdfLoader.js';
import { TransformGizmo2D } from '../../src/utils/transformGizmo2D.js';

import './index.css';

// Custom initialization for left-panel layout
const PANEL_WIDTH = 280;

// Create 3D scene with panel offset
const three = new Boilerplate3D( { enable3DMode: true, panelWidth: PANEL_WIDTH } );

// Adjust canvas position for left panel
three.container.style.left = PANEL_WIDTH + 'px';

const font = 'fonts/helvetiker_regular.typeface.json';
const viewer = new DXFViewer();
const extruder = new DXFExtruder();

// Subscribe to viewer events
viewer.subscribe( 'log', ( message ) => console.log( message ) );
viewer.subscribe( 'error', ( message ) => console.error( message ) );
viewer.subscribe( 'progress', async message => await updateMessage( message ) );

// Subscribe to extruder events
extruder.subscribe( 'log', ( message ) => console.log( message ) );
extruder.subscribe( 'error', ( message ) => showError( message ) );
extruder.subscribe( 'progress', async message => await updateMessage( message ) );

let gui;
let currentDXFGroup = null;
let currentExtrudedMesh = null;
let lineTracer = null;
let lastValidation = null;

const params = {
	thickness: 3,
	lineWidth: 2,
	traceSpeed: 20,
	traceAnimation: false,
	smoothAngle: 30,
	traceSegmentLength: 2.0,
	traceFadeMs: 5000,
	traceWidth: 10,
	lockView: true,
	// Offset/kerf compensation params
	offsetAmount: 0.1,
	showOffset: false,
	// Grid layout params
	showGrid: true,
	gridDirection: 'horizontal',
	gridMainOffset: 50,
	gridCrossOffset: 50,
	gridMasonryOffset: 0,
	gridRotation: 0,
	gridFlipAdjacent: false,
	gridMinSpacing: 5,
	gridImposterType: 'trapezoid',
	showImposters: false,
	exportImposters: true,
	showReliefCuts: true,
	cameraMode: 'ortho',
	layerSpacing: 2.0 // Spacing between exploded layers in mm
};

// Store Line2 materials for updating line width
let line2Materials = [];

// Offset visualization group and materials
let offsetGroup = null;
let offsetMaterials = [];

// Grid visualization groups and materials
let gridGroup = null;
let gridMaterials = [];
let imposterGroup = null;
let imposterMaterials = [];
let reliefGroup = null;
let reliefMaterials = [];
let currentImposter = null;
let gridMainOffsetController = null;
let gridCrossOffsetController = null;
let gridMasonryOffsetController = null;
let gridRotationController = null;
let gridFlipAdjacentController = null;

// PDF overlay state
let pdfLoader = null;
let pdfMesh = null;
let pdfGizmo = null;
let pdfGroup = null; // Group to hold PDFs, rendered below DXF

// Group for the main model (DXF + Extrusion) to allow rotation around custom center
const modelGroup = new Group();
modelGroup.name = 'model-group';
modelGroup.matrixAutoUpdate = false; // We will manually update the matrix for rotation around pivot

// LocalStorage keys for persistence
const STORAGE_KEY_DXF = 'dxf-extrude-last-file';
const STORAGE_KEY_NAME = 'dxf-extrude-last-name';

// Loading indicator
let loadingDiv = null;

function createLoadingIndicator() {
	loadingDiv = document.createElement( 'div' );
	loadingDiv.id = 'loading';
	loadingDiv.innerText = 'Loading...';
	document.body.appendChild( loadingDiv );
}

async function updateMessage( message ) {
	if ( loadingDiv ) {
		loadingDiv.innerText = message;
		loadingDiv.style.display = 'block';
	}
	await sleep( 10 );
}

function hideLoading() {
	if ( loadingDiv ) {
		loadingDiv.style.display = 'none';
	}
}

function sleep( ms ) {
	return new Promise( resolve => setTimeout( resolve, ms ) );
}

// Error display helper
function showError( message ) {
	let errorDiv = document.getElementById( 'error-display' );
	if ( !errorDiv ) {
		errorDiv = document.createElement( 'div' );
		errorDiv.id = 'error-display';
		document.body.appendChild( errorDiv );
	}
	errorDiv.innerText = message;
	errorDiv.style.display = 'block';

	// Auto-hide after 5 seconds
	setTimeout( () => {
		errorDiv.style.display = 'none';
	}, 5000 );
}

function hideError() {
	const errorDiv = document.getElementById( 'error-display' );
	if ( errorDiv ) {
		errorDiv.style.display = 'none';
	}
}

// Convert standard Line objects to Line2 with screen-space width support
function convertToLine2( dxfGroup ) {
	const linesToRemove = [];
	const line2sToAdd = [];
	line2Materials = [];

	console.log( 'convertToLine2 - DXF groups:', dxfGroup.children.map( c => c.name + ' (' + c.children.length + ' children)' ) );

	let lineCount = 0;
	dxfGroup.traverse( ( child ) => {
		// Check for Line, LineLoop, LineSegments (covers circles, arcs, polylines)
		const isLineType = child.isLine || child.isLineLoop || child.isLineSegments ||
			child.type === 'Line' || child.type === 'LineLoop' || child.type === 'LineSegments';
		if ( isLineType && child.geometry ) {
			lineCount++;
			const positions = child.geometry.attributes.position;
			if ( !positions ) return;

			// Extract positions as flat array
			const posArray = [];
			for ( let i = 0; i < positions.count; i++ ) {
				posArray.push( positions.getX( i ), positions.getY( i ), positions.getZ( i ) );
			}

			if ( posArray.length < 6 ) return; // Need at least 2 points

			// Create LineGeometry
			const lineGeometry = new LineGeometry();
			lineGeometry.setPositions( posArray );

			// Get color from original material
			let color = 0x000000;
			if ( child.material && child.material.color ) {
				color = child.material.color.getHex();
			}

			// Create LineMaterial with screen-space width
			// Use polygon offset to render lines on top of coplanar surfaces
			const lineMaterial = new LineMaterial( {
				color: color,
				linewidth: params.lineWidth,
				depthTest: true,
				polygonOffset: true,
				polygonOffsetFactor: -1,
				polygonOffsetUnits: -1
			} );
			lineMaterial.resolution.set( window.innerWidth - PANEL_WIDTH, window.innerHeight );
			line2Materials.push( lineMaterial );

			// Create Line2
			const line2 = new Line2( lineGeometry, lineMaterial );
			line2.computeLineDistances();
			line2.renderOrder = 1;
			line2.userData = child.userData;

			linesToRemove.push( child );
			line2sToAdd.push( { line2, parent: child.parent } );
		}
	} );

	console.log( 'convertToLine2 - found', lineCount, 'Line objects, converting', line2sToAdd.length, 'to Line2' );

	// Remove old lines and add new Line2s
	for ( const line of linesToRemove ) {
		line.parent.remove( line );
		line.geometry.dispose();
		if ( line.material ) line.material.dispose();
	}

	for ( const { line2, parent } of line2sToAdd ) {
		parent.add( line2 );
	}
}

// Update line width for all Line2 materials
function updateLineWidth() {
	for ( const material of line2Materials ) {
		material.linewidth = params.lineWidth;
		material.resolution.set( window.innerWidth - PANEL_WIDTH, window.innerHeight );
	}
	// Also update grid copy materials
	for ( const material of gridMaterials ) {
		material.linewidth = params.lineWidth;
		material.resolution.set( window.innerWidth - PANEL_WIDTH, window.innerHeight );
	}
	// Also update imposter materials
	for ( const material of imposterMaterials ) {
		material.linewidth = params.lineWidth * 0.5;
		material.resolution.set( window.innerWidth - PANEL_WIDTH, window.innerHeight );
	}
}

// Toggle trace animation
function toggleTraceAnimation( enabled ) {
	if ( !lineTracer ) return;

	if ( enabled ) {
		if ( lastValidation ) {
			// Extract points arrays from validation contour objects
			const outerPoints = lastValidation.outer?.points || [];
			const holePointArrays = ( lastValidation.holes || [] ).map( h => h.points || [] );
			// Pass unit scale so tracer works in mm coordinates
			const unitScale = viewer.getUnitScale();

			console.log( `Trace paths: outer=${outerPoints.length} pts, holes=${holePointArrays.length}` );
			holePointArrays.forEach( ( h, i ) => {
				console.log( `  hole[${i}]: ${h.length} pts, type=${lastValidation.holes[ i ]?.type}` );
				if ( h.length > 0 && h.length <= 10 ) {
					console.log( '    points:', h.map( p => `(${p.x.toFixed( 2 )},${p.y.toFixed( 2 )})` ).join( ', ' ) );
				}
			} );

			lineTracer.setPaths( outerPoints, holePointArrays, unitScale );
		}
		lineTracer.start();
	} else {
		lineTracer.stop();
	}
}

// Update trace speed
function updateTraceSpeed() {
	if ( lineTracer ) {
		lineTracer.speed = params.traceSpeed;
	}
}

// Update trace segment length
function updateTraceSegmentLength() {
	if ( lineTracer ) {
		lineTracer.segmentLength = params.traceSegmentLength;
	}
}

// Update trace fade time
function updateTraceFadeMs() {
	if ( lineTracer ) {
		lineTracer.trailFadeMs = params.traceFadeMs;
	}
}

// Update trace width
function updateTraceWidth() {
	if ( lineTracer ) {
		lineTracer.traceWidth = params.traceWidth;
	}
}

// Toggle lock view mode
function toggleLockView( enabled ) {
	three.setLockView( enabled );
}

// Rebuild offset visualization
function rebuildOffsetVisualization() {
	// Remove old offset group
	if ( offsetGroup ) {
		modelGroup.remove( offsetGroup );
		offsetGroup.traverse( ( child ) => {
			if ( child.geometry ) child.geometry.dispose();
			if ( child.material ) child.material.dispose();
		} );
		offsetGroup = null;
		offsetMaterials = [];
	}

	if ( !params.showOffset || !lastValidation || params.offsetAmount === 0 ) {
		return;
	}

	// Convert mm to DXF units
	const unitScale = viewer.getUnitScale();
	const offsetInDxfUnits = params.offsetAmount / unitScale;

	// Compute offset contours
	const offsetContours = offsetContoursFlat(
		lastValidation.outer,
		lastValidation.holes,
		offsetInDxfUnits
	);

	if ( !offsetContours || offsetContours.length === 0 ) {
		console.warn( 'Offset resulted in empty geometry' );
		return;
	}

	offsetGroup = new Group();
	offsetGroup.name = 'offset-visualization';

	for ( const contour of offsetContours ) {
		if ( !contour.points || contour.points.length < 2 ) continue;

		// Build position array (close the loop)
		const posArray = [];
		for ( const p of contour.points ) {
			posArray.push( p.x * unitScale, p.y * unitScale, 0.01 ); // Slight z offset to avoid z-fighting
		}
		// Close the loop
		posArray.push(
			contour.points[ 0 ].x * unitScale,
			contour.points[ 0 ].y * unitScale,
			0.01
		);

		const lineGeometry = new LineGeometry();
		lineGeometry.setPositions( posArray );

		// Green color for offset visualization
		const lineMaterial = new LineMaterial( {
			color: 0x00ff00,
			linewidth: params.lineWidth,
			depthTest: true,
			polygonOffset: true,
			polygonOffsetFactor: -2,
			polygonOffsetUnits: -2
		} );
		lineMaterial.resolution.set( window.innerWidth - PANEL_WIDTH, window.innerHeight );
		offsetMaterials.push( lineMaterial );

		const line2 = new Line2( lineGeometry, lineMaterial );
		line2.computeLineDistances();
		line2.renderOrder = 2;

		offsetGroup.add( line2 );
	}

	modelGroup.add( offsetGroup );
	updateLayerSpacing();
}

// Toggle offset display
function toggleOffsetDisplay( enabled ) {
	params.showOffset = enabled;
	rebuildOffsetVisualization();
}

// Update offset amount
function updateOffsetAmount() {
	rebuildOffsetVisualization();
}

// Export offset DXF
function exportOffsetDxf() {
	if ( !lastValidation ) {
		showError( 'No DXF loaded' );
		return;
	}

	// Convert mm to DXF units
	const unitScale = viewer.getUnitScale();
	const offsetInDxfUnits = params.offsetAmount / unitScale;

	const offsetContours = offsetContoursFlat(
		lastValidation.outer,
		lastValidation.holes,
		offsetInDxfUnits
	);

	if ( !offsetContours || offsetContours.length === 0 ) {
		showError( 'Offset resulted in empty geometry' );
		return;
	}

	// Get unit name from viewer
	const unitName = viewer.unitName || 'Inches';

	// Generate filename from original file name if available
	const originalName = document.getElementById( 'file-name' )?.textContent || 'shape';
	const baseName = originalName.replace( /\.dxf$/i, '' );
	const filename = `${baseName}_offset_${params.offsetAmount}.dxf`;

	exportAndDownload( offsetContours, filename, { units: unitName } );
}

// Compute imposter for current part
function computeCurrentImposter() {
	if ( !lastValidation || !lastValidation.outer ) {
		currentImposter = null;
		return;
	}

	// Collect all points from outer and holes
	const allPoints = [ ...lastValidation.outer.points ];
	for ( const hole of ( lastValidation.holes || [] ) ) {
		allPoints.push( ...hole.points );
	}

	currentImposter = computeBoundingImposter( allPoints, params.gridImposterType );
}

// Get part contours in the format needed for grid layout
function getPartContours() {
	if ( !lastValidation ) return [];

	const contours = [];

	if ( lastValidation.outer && lastValidation.outer.points ) {
		contours.push( {
			points: lastValidation.outer.points,
			isHole: false,
			layer: lastValidation.outer.entity?.layer || '0'
		} );
	}

	for ( const hole of ( lastValidation.holes || [] ) ) {
		if ( hole.points ) {
			contours.push( {
				points: hole.points,
				isHole: true,
				layer: hole.entity?.layer || '0'
			} );
		}
	}

	return contours;
}

// Get part center for rotation
function getPartCenter() {
	// Use imposter center for rotation - this is critical for flip-adjacent
	// nesting to work properly. The imposter geometry defines how shapes
	// interlock when flipped, so rotation must be around imposter center.
	if ( currentImposter && currentImposter.center ) {
		return currentImposter.center;
	}

	// Fallback: compute from outer bounds
	if ( lastValidation && lastValidation.outer && lastValidation.outer.points ) {
		const pts = lastValidation.outer.points;
		const minX = Math.min( ...pts.map( p => p.x ) );
		const maxX = Math.max( ...pts.map( p => p.x ) );
		const minY = Math.min( ...pts.map( p => p.y ) );
		const maxY = Math.max( ...pts.map( p => p.y ) );
		return { x: ( minX + maxX ) / 2, y: ( minY + maxY ) / 2 };
	}

	return { x: 0, y: 0 };
}

// Rebuild both grid visualization and extrusion (for grid param changes)
function rebuildGridAndExtrusion() {
	rebuildGridVisualization();
	rebuildExtrusion( true );
}

// Rebuild grid visualization
function rebuildGridVisualization() {
	// Remove old grid group
	if ( gridGroup ) {
		three.scene.remove( gridGroup );
		gridGroup.traverse( ( child ) => {
			if ( child.geometry ) child.geometry.dispose();
			if ( child.material ) child.material.dispose();
		} );
		gridGroup = null;
		gridMaterials = [];
	}

	// Remove old imposter group
	if ( imposterGroup ) {
		three.scene.remove( imposterGroup );
		imposterGroup.traverse( ( child ) => {
			if ( child.geometry ) child.geometry.dispose();
			if ( child.material ) child.material.dispose();
		} );
		imposterGroup = null;
		imposterMaterials = [];
	}

	// Remove old relief group
	if ( reliefGroup ) {
		modelGroup.remove( reliefGroup );
		reliefGroup.traverse( ( child ) => {
			if ( child.geometry ) child.geometry.dispose();
			if ( child.material ) child.material.dispose();
		} );
		reliefGroup = null;
		reliefMaterials = [];
	}

	if ( !params.showGrid || !lastValidation ) {
		return;
	}

	// Compute imposter if needed
	computeCurrentImposter();

	const unitScale = viewer.getUnitScale();


	// Compute grid positions with auto-clamped spacing
	const gridResult = computeGridPositions( {
		mainOffset: params.gridMainOffset / unitScale,
		crossOffset: params.gridCrossOffset / unitScale,
		masonryOffset: params.gridMasonryOffset / unitScale,
		rotation: params.gridRotation,
		flipAdjacent: params.gridFlipAdjacent,
		direction: params.gridDirection,
		minSpacing: params.gridMinSpacing / unitScale,
		imposter: currentImposter,
		rows: 3,
		cols: 3
	} );

	// Reset modelGroup matrix to identity - extrusions will have rotation baked
	// in via generateGridContours, so no additional rotation needed.
	modelGroup.matrix.identity();
	modelGroup.updateMatrixWorld( true );

	// Update layer spacing (also updates DXF matrix with scale and rotation)
	updateLayerSpacing();

	// Update GUI to show clamped values
	if ( gridMainOffsetController ) {
		const clampedMain = gridResult.clampedMainOffset * unitScale;
		if ( Math.abs( clampedMain - params.gridMainOffset ) > 0.01 ) {
			params.gridMainOffset = clampedMain;
			gridMainOffsetController.updateDisplay();
		}
	}
	if ( gridCrossOffsetController ) {
		const clampedCross = gridResult.clampedCrossOffset * unitScale;
		if ( Math.abs( clampedCross - params.gridCrossOffset ) > 0.01 ) {
			params.gridCrossOffset = clampedCross;
			gridCrossOffsetController.updateDisplay();
		}
	}

	const partContours = getPartContours();
	const partCenter = getPartCenter();

	// Generate grid contours
	const gridContours = generateGridContours( {
		contours: partContours,
		positions: gridResult.positions,
		center: partCenter
	} );

	// Create grid visualization group
	gridGroup = new Group();
	gridGroup.name = 'grid-visualization';

	// Get layer colors from DXF viewer for proper layer coloring
	const layerColors = viewer.layers || {};

	for ( const contour of gridContours ) {
		if ( !contour.points || contour.points.length < 2 ) continue;

		// Skip center part (index 4 in 3x3 grid) - the original is already displayed
		if ( contour.gridIndex === 4 ) continue;

		const posArray = [];
		for ( const p of contour.points ) {
			posArray.push( p.x * unitScale, p.y * unitScale, 0.02 );
		}
		// Close the loop
		posArray.push(
			contour.points[ 0 ].x * unitScale,
			contour.points[ 0 ].y * unitScale,
			0.02
		);

		const lineGeometry = new LineGeometry();
		lineGeometry.setPositions( posArray );

		// Look up color from layer, fallback to white
		let color = 0xffffff;
		if ( contour.layer && layerColors[ contour.layer ] ) {
			color = layerColors[ contour.layer ].color;
		}

		const lineMaterial = new LineMaterial( {
			color: color,
			linewidth: params.lineWidth,
			depthTest: true,
			polygonOffset: true,
			polygonOffsetFactor: -1,
			polygonOffsetUnits: -1
		} );
		lineMaterial.resolution.set( window.innerWidth - PANEL_WIDTH, window.innerHeight );
		gridMaterials.push( lineMaterial );

		const line2 = new Line2( lineGeometry, lineMaterial );
		line2.computeLineDistances();
		line2.renderOrder = 3;

		gridGroup.add( line2 );
	}

	three.scene.add( gridGroup );

	// Generate and display imposters if enabled
	if ( params.showImposters && currentImposter ) {
		const imposterContours = generateGridImposters( {
			imposter: currentImposter,
			positions: gridResult.positions,
			center: partCenter
		} );

		imposterGroup = new Group();
		imposterGroup.name = 'imposter-visualization';

		for ( const contour of imposterContours ) {
			if ( !contour.points || contour.points.length < 2 ) continue;

			const posArray = [];
			for ( const p of contour.points ) {
				posArray.push( p.x * unitScale, p.y * unitScale, 0.015 );
			}
			// Close the loop
			posArray.push(
				contour.points[ 0 ].x * unitScale,
				contour.points[ 0 ].y * unitScale,
				0.015
			);

			const lineGeometry = new LineGeometry();
			lineGeometry.setPositions( posArray );

			// Purple color for imposters
			const lineMaterial = new LineMaterial( {
				color: 0x9900ff,
				linewidth: params.lineWidth * 0.5,
				depthTest: true,
				transparent: true,
				opacity: 0.5
			} );
			lineMaterial.resolution.set( window.innerWidth - PANEL_WIDTH, window.innerHeight );
			imposterMaterials.push( lineMaterial );

			const line2 = new Line2( lineGeometry, lineMaterial );
			line2.computeLineDistances();
			line2.renderOrder = 2;

			imposterGroup.add( line2 );
		}

		three.scene.add( imposterGroup );
	}

	// Generate and display relief cuts (Delaunay triangulation of centers)
	if ( params.showReliefCuts && gridResult.positions.length > 0 ) {
		reliefGroup = new Group();
		reliefGroup.name = 'relief-visualization';

		// Map positions by row/col
		const gridMap = {};
		let maxRow = 0, maxCol = 0;
		for ( const pos of gridResult.positions ) {
			if ( !gridMap[ pos.row ] ) gridMap[ pos.row ] = {};
			gridMap[ pos.row ][ pos.col ] = pos;
			maxRow = Math.max( maxRow, pos.row );
			maxCol = Math.max( maxCol, pos.col );
		}

		// Generate relief lines connecting grid centers
		const reliefLines = [];
		const distSq = ( a, b ) => ( a.x - b.x ) ** 2 + ( a.y - b.y ) ** 2;

		for ( let r = 0; r <= maxRow; r++ ) {
			for ( let c = 0; c <= maxCol; c++ ) {
				const p1 = gridMap[ r ]?.[ c ];
				if ( !p1 ) continue;

				// Connect to Right (r, c+1)
				const pRight = gridMap[ r ]?.[ c + 1 ];
				if ( pRight ) {
					reliefLines.push( {
						start: { x: p1.x + partCenter.x, y: p1.y + partCenter.y },
						end: { x: pRight.x + partCenter.x, y: pRight.y + partCenter.y }
					} );
				}

				// Connect to Bottom (r+1, c)
				const pBottom = gridMap[ r + 1 ]?.[ c ];
				if ( pBottom ) {
					reliefLines.push( {
						start: { x: p1.x + partCenter.x, y: p1.y + partCenter.y },
						end: { x: pBottom.x + partCenter.x, y: pBottom.y + partCenter.y }
					} );
				}

				// Connect Diagonals - split quad with shortest edge
				const pBottomRight = gridMap[ r + 1 ]?.[ c + 1 ];
				if ( pRight && pBottom && pBottomRight ) {
					const d1 = distSq( p1, pBottomRight );
					const d2 = distSq( pRight, pBottom );
					if ( d1 < d2 ) {
						reliefLines.push( {
							start: { x: p1.x + partCenter.x, y: p1.y + partCenter.y },
							end: { x: pBottomRight.x + partCenter.x, y: pBottomRight.y + partCenter.y }
						} );
					} else {
						reliefLines.push( {
							start: { x: pRight.x + partCenter.x, y: pRight.y + partCenter.y },
							end: { x: pBottom.x + partCenter.x, y: pBottom.y + partCenter.y }
						} );
					}
				}
			}
		}

		if ( reliefLines.length > 0 ) {
			// Convert grid contours to shapes for clipping
			// Only use outer contours (not holes) - holes should NOT clip lines
			// Each contour has {points: [{x,y}], isHole: boolean}
			const partShapes = gridContours
				.filter( contour => !contour.isHole )
				.map( contour => ( {
					type: 'polyline',
					points: contour.points,
					closed: true
				} ) );

			// Clip relief lines against parts - removes portions inside parts
			const clippedLines = clipLinesAgainstShapes( reliefLines, partShapes );

			// Render clipped lines
			const posArray = [];
			for ( const line of clippedLines ) {
				posArray.push(
					line.start.x * unitScale,
					line.start.y * unitScale,
					0.01
				);
				posArray.push(
					line.end.x * unitScale,
					line.end.y * unitScale,
					0.01
				);
			}

			if ( posArray.length > 0 ) {
				const lineGeometry = new LineSegmentsGeometry();
				lineGeometry.setPositions( posArray );

				const lineMaterial = new LineMaterial( {
					color: 0xffa500, // Orange
					linewidth: params.lineWidth * 0.5,
					depthTest: true,
					transparent: true,
					opacity: 0.8
				} );
				lineMaterial.resolution.set( window.innerWidth - PANEL_WIDTH, window.innerHeight );
				reliefMaterials.push( lineMaterial );

				const line2 = new Line2( lineGeometry, lineMaterial );
				line2.computeLineDistances();
				line2.renderOrder = 2;

				reliefGroup.add( line2 );
			}
			modelGroup.add( reliefGroup );
		}
	}
}

// Load a PDF file and add it to the scene
async function loadPDF( file ) {
	// Clean up previous PDF
	if ( pdfLoader ) {
		pdfLoader.dispose();
		pdfLoader = null;
	}
	if ( pdfMesh && pdfGroup ) {
		pdfGroup.remove( pdfMesh );
		pdfMesh = null;
	}

	try {
		pdfLoader = new PDFLoader();
		pdfMesh = await pdfLoader.load( file );

		// Position PDF below DXF layer
		pdfMesh.renderOrder = -1;

		// Add to PDF group
		if ( !pdfGroup ) {
			pdfGroup = new Group();
			pdfGroup.name = 'pdf-group';
			three.scene.add( pdfGroup );
		}
		pdfGroup.add( pdfMesh );

		// Create gizmo if not exists
		if ( !pdfGizmo ) {
			pdfGizmo = new TransformGizmo2D( three.camera, three.renderer.domElement, three.scene, three.controls );
			pdfGizmo.onChange = () => updateLayerSpacing();
		} else {
			pdfGizmo.setCamera( three.camera );
		}

		// Attach gizmo to PDF
		pdfGizmo.attach( pdfMesh );

		// Center PDF at origin initially
		pdfMesh.position.set( 0, 0, 0 );

		// Update layer positions
		updateLayerSpacing();

		console.log( `PDF loaded: ${pdfLoader.widthMm.toFixed( 1 )}mm x ${pdfLoader.heightMm.toFixed( 1 )}mm` );

	} catch ( error ) {
		console.error( 'Failed to load PDF:', error );
		showError( 'Failed to load PDF: ' + error.message );
	}
}


// Export grid to DXF
function exportGridDxf() {
	if ( !lastValidation ) {
		showError( 'No DXF loaded' );
		return;
	}

	computeCurrentImposter();

	const unitScale = viewer.getUnitScale();

	// Compute grid positions
	const gridResult = computeGridPositions( {
		mainOffset: params.gridMainOffset / unitScale,
		crossOffset: params.gridCrossOffset / unitScale,
		masonryOffset: params.gridMasonryOffset / unitScale,
		rotation: params.gridRotation,
		flipAdjacent: params.gridFlipAdjacent,
		direction: params.gridDirection,
		minSpacing: params.gridMinSpacing / unitScale,
		imposter: currentImposter,
		rows: 3,
		cols: 3
	} );

	const partContours = getPartContours();
	const partCenter = getPartCenter();

	// Generate all grid contours
	const gridContours = generateGridContours( {
		contours: partContours,
		positions: gridResult.positions,
		center: partCenter
	} );

	// Generate imposter contours if needed
	let imposterContours = [];
	if ( params.exportImposters && currentImposter ) {
		imposterContours = generateGridImposters( {
			imposter: currentImposter,
			positions: gridResult.positions,
			center: partCenter
		} );
	}

	// Get unit name and generate filename
	const unitName = viewer.unitName || 'Inches';
	const originalName = document.getElementById( 'file-name' )?.textContent || 'shape';
	const baseName = originalName.replace( /\.dxf$/i, '' );
	const filename = `${baseName}_grid_3x3.dxf`;

	exportGridDxfUtil( {
		partContours: gridContours,
		imposterContours: imposterContours,
		includeImposters: params.exportImposters,
		units: unitName,
		filename: filename
	} );
}

// Optimize grid spacing parameters
function onOptimizeSpacing() {
	if ( !lastValidation ) {
		showError( 'No DXF loaded' );
		return;
	}

	computeCurrentImposter();

	if ( !currentImposter ) {
		showError( 'No imposter computed' );
		return;
	}

	const unitScale = viewer.getUnitScale();

	// Run optimization
	const optimal = optimizeGridSpacing(
		currentImposter,
		params.gridMinSpacing / unitScale,
		params.gridDirection,
		params.gridImposterType
	);

	console.log( 'optimal returned:', optimal );
	console.log( 'unitScale:', unitScale );
	console.log( 'mainOffset after scale:', optimal.mainOffset * unitScale );

	// Apply optimized values (convert back to display units)
	params.gridRotation = optimal.rotation;
	params.gridMainOffset = optimal.mainOffset * unitScale;
	params.gridCrossOffset = optimal.crossOffset * unitScale;
	params.gridMasonryOffset = optimal.masonryOffset * unitScale;
	params.gridFlipAdjacent = optimal.flipAdjacent;

	console.log( 'params.gridMainOffset after assignment:', params.gridMainOffset );

	// Update GUI displays
	if ( gridRotationController ) gridRotationController.updateDisplay();
	if ( gridMainOffsetController ) gridMainOffsetController.updateDisplay();
	if ( gridCrossOffsetController ) gridCrossOffsetController.updateDisplay();
	if ( gridMasonryOffsetController ) gridMasonryOffsetController.updateDisplay();
	if ( gridFlipAdjacentController ) gridFlipAdjacentController.updateDisplay();

	// Rebuild visualization and extrusion with optimized params
	rebuildGridAndExtrusion();
}

// Rebuild extrusion with current thickness (skipCenterCamera = true when just changing thickness)
function rebuildExtrusion( skipCenterCamera = false ) {
	if ( !viewer.lastDXF ) return;

	// Remove old extruded mesh/group if exists
	if ( currentExtrudedMesh ) {
		modelGroup.remove( currentExtrudedMesh );
		// Dispose geometry and materials
		currentExtrudedMesh.traverse( obj => {
			if ( obj.geometry ) obj.geometry.dispose();
			if ( obj.material ) {
				if ( Array.isArray( obj.material ) ) {
					obj.material.forEach( m => m.dispose() );
				} else {
					obj.material.dispose();
				}
			}
		} );
		currentExtrudedMesh = null;
	}

	try {
		// Get the unit scale from the viewer (DXF units to mm)
		const unitScale = viewer.getUnitScale();

		// If grid is enabled, use grid contours (all copies); otherwise use original DXF
		let parts = [];

		if ( params.showGrid ) {
			// Get grid contours which include all positioned copies
			const partContours = getPartContours();
			const partCenter = getPartCenter();
			const gridResult = computeGridPositions( {
				contours: partContours,
				center: partCenter,
				mainOffset: params.gridMainOffset / unitScale,
				crossOffset: params.gridCrossOffset / unitScale,
				masonryOffset: params.gridMasonryOffset / unitScale,
				direction: params.gridDirection,
				rotation: params.gridRotation,
				flipAdjacent: params.gridFlipAdjacent
			} );

			const gridContours = generateGridContours( {
				contours: partContours,
				positions: gridResult.positions,
				center: partCenter
			} );

			// Group contours by gridIndex to form parts
			const partsByIndex = new Map();
			for ( const contour of gridContours ) {
				const idx = contour.gridIndex;
				if ( !partsByIndex.has( idx ) ) {
					partsByIndex.set( idx, { outers: [], holes: [] } );
				}
				if ( contour.isHole ) {
					partsByIndex.get( idx ).holes.push( contour );
				} else {
					partsByIndex.get( idx ).outers.push( contour );
				}
			}

			// Convert to parts array for extruder
			for ( const [ idx, group ] of partsByIndex ) {
				// Each outer contour becomes a part with its holes
				for ( const outer of group.outers ) {
					parts.push( {
						outer: { points: outer.points },
						holes: group.holes.map( h => ( { points: h.points } ) )
					} );
				}
			}

			console.log( `Grid extrusion: ${parts.length} parts from ${gridContours.length} contours` );
			// Debug: log first point of each part to verify positions
			for ( let i = 0; i < Math.min( 3, parts.length ); i++ ) {
				const p = parts[ i ].outer.points[ 0 ];
				console.log( `  Part ${i} first point: (${p.x.toFixed( 2 )}, ${p.y.toFixed( 2 )})` );
			}
		} else {
			// Use original DXF validation for single part
			const validation = extruder.validateMultiple( viewer.lastDXF );
			if ( !validation.isValid ) {
				showError( validation.error );
				return;
			}
			parts = validation.parts;
			console.log( `Single extrusion: ${parts.length} parts` );
		}

		if ( parts.length === 0 ) {
			showError( 'No parts to extrude' );
			return;
		}

		// Thickness slider is in mm, convert to DXF native units
		const thicknessInDxfUnits = params.thickness / unitScale;

		// Extrude all parts
		currentExtrudedMesh = extruder.extrudeMultiple( parts, thicknessInDxfUnits, {
			centerZ: false,
			smoothAngle: params.smoothAngle
		} );

		// Scale the group to match the DXF group (which is scaled by unitScale)
		currentExtrudedMesh.scale.set( unitScale, unitScale, unitScale );

		// Position extrusion so front face is at z=0 (in scaled coordinates)
		currentExtrudedMesh.position.z = -thicknessInDxfUnits * unitScale;

		// Set render order - DXF lines use polygon offset to render on top
		currentExtrudedMesh.renderOrder = 0;

		modelGroup.add( currentExtrudedMesh );
		updateLayerSpacing();

		// Position DXF lines at z=0 (coplanar with extrusion front face)
		// Polygon offset on the mesh handles z-fighting
		if ( currentDXFGroup ) {
			currentDXFGroup.position.z = 0;
		}

		if ( !skipCenterCamera ) {
			three.centerCamera();
		}
		hideError();

	} catch ( error ) {
		showError( error.message );
		console.error( error );
	}
}

// Helper to add unit adornment to a controller
function addUnitAdornment( controller, unit ) {
	const input = controller.domElement.querySelector( 'input' );
	if ( !input ) return;
	input.style.textAlign = 'right';
	input.style.paddingRight = '24px';
	const label = document.createElement( 'span' );
	label.textContent = unit;
	label.style.cssText = 'position:absolute;right:8px;top:50%;transform:translateY(-50%);color:#888;font-size:11px;pointer-events:none;';
	const widget = controller.domElement.querySelector( '.widget' );
	if ( widget ) {
		widget.style.position = 'relative';
		widget.appendChild( label );
	}
}

// Update DXF group matrix to include scale and rotation
function updateDxfGroupMatrix() {
	if ( !currentDXFGroup ) return;

	const unitScale = viewer.getUnitScale();
	const center = getPartCenter();
	const rotationRad = params.showGrid ? ( params.gridRotation * Math.PI / 180 ) : 0;

	const m = new Matrix4();
	// Scale, then rotate around center in DXF coordinate space
	// Matrix: Scale * T(C) * R * T(-C)
	m.makeScale( unitScale, unitScale, unitScale );
	m.multiply( new Matrix4().makeTranslation( center.x, center.y, 0 ) );
	m.multiply( new Matrix4().makeRotationZ( rotationRad ) );
	m.multiply( new Matrix4().makeTranslation( -center.x, -center.y, 0 ) );

	currentDXFGroup.matrix.copy( m );
	currentDXFGroup.matrixAutoUpdate = false;
	currentDXFGroup.updateMatrixWorld( true );
}

// Update layer positions for exploded view
function updateLayerSpacing() {
	if ( !modelGroup ) return;
	const spacing = params.layerSpacing;
	const unitScale = viewer.getUnitScale();

	// Update DXF matrix (includes scale and rotation)
	updateDxfGroupMatrix();

	let layerZ = 0;

	// 1. Extrusion (Base) - bottom layer
	if ( currentExtrudedMesh ) {
		// Front face at layerZ
		const thickness = ( params.thickness / unitScale ) * unitScale; // mm
		currentExtrudedMesh.position.z = layerZ - thickness;
		layerZ += spacing;
	}

	// 2. PDF Layer - above extrusion, below DXF
	if ( pdfMesh ) {
		pdfMesh.position.z = layerZ;
		layerZ += spacing;
	}

	// 3. DXF Layers
	if ( currentDXFGroup ) {
		currentDXFGroup.position.z = 0; // Group at 0
		for ( const layer of currentDXFGroup.children ) {
			// Layers are children of Group.
			// We move them locally. Local Z is scaled by Group Scale (unitScale).
			// We want World Z offset = layerZ.
			// So Local Z = layerZ / unitScale.
			layer.position.z = layerZ / unitScale;
			layerZ += spacing;
		}
	}

	// 4. Offset
	if ( offsetGroup ) {
		offsetGroup.position.z = layerZ;
		layerZ += spacing;
	}

	// 5. Imposters
	if ( imposterGroup ) {
		imposterGroup.position.z = layerZ;
		layerZ += spacing;
	}

	// 6. Relief
	if ( reliefGroup ) {
		reliefGroup.position.z = layerZ;
		layerZ += spacing;
	}

	// 7. Trace
	if ( lineTracer ) {
		lineTracer.zOffset = layerZ;
	}
}

// Create persistent GUI (always visible in left panel)
function createGUI() {
	const container = document.getElementById( 'gui-container' );
	gui = new GUI( { container: container, autoPlace: false, width: 256 } );

	// Extrusion Folder
	const extrusionFolder = gui.addFolder( 'Extrusion' );
	extrusionFolder.close();
	const thicknessController = extrusionFolder.add( params, 'thickness', 0.1, 200, 0.1 )
		.name( 'Thickness' )
		.onChange( () => rebuildExtrusion( true ) );
	addUnitAdornment( thicknessController, 'mm' );

	const smoothAngleController = extrusionFolder.add( params, 'smoothAngle', 0, 90, 1 )
		.name( 'Smooth Angle' )
		.onChange( () => rebuildExtrusion( true ) );
	addUnitAdornment( smoothAngleController, '°' );

	// Trace Folder
	const traceFolder = gui.addFolder( 'Trace' );
	traceFolder.close();
	traceFolder.add( params, 'traceAnimation' )
		.name( 'Trace Animation' )
		.onChange( toggleTraceAnimation );

	traceFolder.add( params, 'traceSpeed', 0.1, 1000, 0.1 )
		.name( 'Trace Speed' )
		.onChange( updateTraceSpeed );

	const segmentLengthController = traceFolder.add( params, 'traceSegmentLength', 0.5, 20, 0.5 )
		.name( 'Segment Length' )
		.onChange( updateTraceSegmentLength );
	addUnitAdornment( segmentLengthController, 'mm' );

	const fadeTimeController = traceFolder.add( params, 'traceFadeMs', 100, 10000, 100 )
		.name( 'Fade Time' )
		.onChange( updateTraceFadeMs );
	addUnitAdornment( fadeTimeController, 'ms' );

	const traceWidthController = traceFolder.add( params, 'traceWidth', 1, 30, 1 )
		.name( 'Trace Width' )
		.onChange( updateTraceWidth );
	addUnitAdornment( traceWidthController, 'px' );

	// View Folder
	const viewFolder = gui.addFolder( 'View' );
	viewFolder.close();
	const lineWidthController = viewFolder.add( params, 'lineWidth', 1, 10, 0.5 )
		.name( 'Line Width' )
		.onChange( updateLineWidth );
	addUnitAdornment( lineWidthController, 'px' );

	viewFolder.add( params, 'lockView' )
		.name( 'Lock View' )
		.onChange( toggleLockView );

	viewFolder.add( params, 'cameraMode', [ 'ortho', 'perspective' ] )
		.name( 'Camera Mode' )
		.onChange( value => {
			three.setProjection( value );
			// Update gizmo camera reference
			if ( pdfGizmo ) {
				pdfGizmo.setCamera( three.camera );
			}
		} );

	viewFolder.add( params, 'layerSpacing', 0, 100, 0.1 )
		.name( 'Layer Spacing' )
		.onChange( updateLayerSpacing );

	// Offset/Kerf compensation controls
	const offsetFolder = gui.addFolder( 'Kerf Offset' );
	offsetFolder.close();

	const offsetAmountController = offsetFolder.add( params, 'offsetAmount', -50, 50, 0.01 )
		.name( 'Offset Amount' )
		.onChange( updateOffsetAmount );
	addUnitAdornment( offsetAmountController, 'mm' );

	offsetFolder.add( params, 'showOffset' )
		.name( 'Show Offset' )
		.onChange( toggleOffsetDisplay );

	offsetFolder.add( { export: exportOffsetDxf }, 'export' )
		.name( 'Export DXF' );

	// Grid Layout controls
	const gridFolder = gui.addFolder( 'Grid Layout' );
	// Keep Grid Layout open as it's the main interaction? Or close it too?
	// User said "all open default... confusing". I'll close it too or leave it as the only open one?
	// "Grid Layout" is the main feature right now.
	// I'll close it to be consistent, or leave it open?
	// If all are closed, user sees a nice list of categories.
	gridFolder.close();

	gridFolder.add( params, 'showGrid' )
		.name( 'Show Grid' )
		.onChange( rebuildGridAndExtrusion );

	gridFolder.add( params, 'gridDirection', [ 'horizontal', 'vertical' ] )
		.name( 'Direction' )
		.onChange( rebuildGridAndExtrusion );

	gridMainOffsetController = gridFolder.add( params, 'gridMainOffset', 0, 500, 0.5 )
		.name( 'Main Offset' )
		.onChange( rebuildGridAndExtrusion );
	addUnitAdornment( gridMainOffsetController, 'mm' );

	gridCrossOffsetController = gridFolder.add( params, 'gridCrossOffset', 0, 500, 0.5 )
		.name( 'Cross Offset' )
		.onChange( rebuildGridAndExtrusion );
	addUnitAdornment( gridCrossOffsetController, 'mm' );

	gridMasonryOffsetController = gridFolder.add( params, 'gridMasonryOffset', -200, 200, 0.5 )
		.name( 'Masonry Offset' )
		.onChange( rebuildGridAndExtrusion );
	addUnitAdornment( gridMasonryOffsetController, 'mm' );

	gridRotationController = gridFolder.add( params, 'gridRotation', 0, 360, 1 )
		.name( 'Rotation' )
		.onChange( rebuildGridAndExtrusion );
	addUnitAdornment( gridRotationController, '°' );

	gridFlipAdjacentController = gridFolder.add( params, 'gridFlipAdjacent' )
		.name( 'Flip Adjacent' )
		.onChange( rebuildGridAndExtrusion );

	const minSpacingController = gridFolder.add( params, 'gridMinSpacing', 0, 100, 0.5 )
		.name( 'Min Spacing' )
		.onChange( rebuildGridAndExtrusion );
	addUnitAdornment( minSpacingController, 'mm' );

	gridFolder.add( params, 'gridImposterType', [ 'box', 'circle', 'trapezoid', 'triangle', 'hex' ] )
		.name( 'Imposter Type' )
		.onChange( rebuildGridVisualization );

	gridFolder.add( params, 'showImposters' )
		.name( 'Show Imposters' )
		.onChange( rebuildGridVisualization );

	gridFolder.add( params, 'exportImposters' )
		.name( 'Export Imposters' );

	gridFolder.add( params, 'showReliefCuts' )
		.name( 'Show Relief Cuts' )
		.onChange( rebuildGridVisualization );

	gridFolder.add( { export: exportGridDxf }, 'export' )
		.name( 'Export Grid DXF' );

	gridFolder.add( { optimize: onOptimizeSpacing }, 'optimize' )
		.name( 'Optimize Spacing' );

	// PDF Overlay controls
	const pdfFolder = gui.addFolder( 'PDF Overlay' );
	pdfFolder.close();

	// Hidden file input for PDF
	const pdfInput = document.createElement( 'input' );
	pdfInput.type = 'file';
	pdfInput.accept = '.pdf';
	pdfInput.style.display = 'none';
	document.body.appendChild( pdfInput );

	pdfInput.addEventListener( 'change', async ( e ) => {
		const file = e.target.files[ 0 ];
		if ( file ) {
			await loadPDF( file );
		}
	} );

	pdfFolder.add( { loadPDF: () => pdfInput.click() }, 'loadPDF' )
		.name( 'Load PDF...' );

	pdfFolder.add( { clearPDF: () => {
		if ( pdfLoader ) {
			pdfLoader.dispose();
			pdfLoader = null;
		}
		if ( pdfMesh && pdfGroup ) {
			pdfGroup.remove( pdfMesh );
			pdfMesh = null;
		}
		if ( pdfGizmo ) {
			pdfGizmo.detach();
		}
	} }, 'clearPDF' ).name( 'Clear PDF' );

	// Model Export folder - exports from the single source of truth
	const exportFolder = gui.addFolder( 'Export Layers' );
	exportFolder.close();

	exportFolder.add( { exportAllDxf: () => {
		if ( viewer.model ) {
			viewer.downloadLayersDxf( undefined, 'all-layers.dxf' );
		}
	} }, 'exportAllDxf' ).name( 'Export All Layers (DXF)' );

	exportFolder.add( { exportAllSvg: () => {
		if ( viewer.model ) {
			viewer.downloadLayersSvg( undefined, 'all-layers.svg' );
		}
	} }, 'exportAllSvg' ).name( 'Export All Layers (SVG)' );

	exportFolder.add( { showLayers: () => {
		if ( viewer.model ) {
			const names = viewer.getModelLayerNames();
			console.log( 'Available layers:', names );
			alert( 'Layers:\n' + names.join( '\n' ) );
		}
	} }, 'showLayers' ).name( 'Show Layer Names' );

	// Apply initial lock state
	three.setLockView( params.lockView );

	// Disable controls until a file is loaded
	gui.controllers.forEach( c => c.disable() );
}

// Enable GUI controls after file is loaded
function enableGUI() {
	if ( gui ) {
		gui.controllers.forEach( c => c.enable() );
	}
}

// Main load handler for File objects
async function loadFile( file, saveToStorage = true ) {
	hideError();

	// Stop and dispose previous tracer
	if ( lineTracer ) {
		lineTracer.stop();
		lineTracer.dispose();
		lineTracer = null;
	}

	// Clear scene
	three.clear();
	// Clear model group and re-add to scene
	while ( modelGroup.children.length > 0 ) {
		const child = modelGroup.children[ 0 ];
		modelGroup.remove( child );
		if ( child.geometry ) child.geometry.dispose();
		if ( child.material ) child.material.dispose();
	}
	three.scene.add( modelGroup );
	// Reset model group matrix
	modelGroup.matrix.identity();
	modelGroup.position.set( 0, 0, 0 );
	modelGroup.rotation.set( 0, 0, 0 );
	modelGroup.scale.set( 1, 1, 1 );
	modelGroup.updateMatrix();

	currentDXFGroup = null;
	currentExtrudedMesh = null;
	lastValidation = null;
	line2Materials = [];
	offsetGroup = null;
	offsetMaterials = [];
	gridGroup = null;
	gridMaterials = [];
	imposterGroup = null;
	imposterMaterials = [];
	currentImposter = null;

	try {
		// Load and parse DXF
		await updateMessage( 'Loading DXF...' );
		const dxf = await viewer.getFromFile( file, font );

		if ( !dxf ) {
			showError( 'Failed to load DXF file' );
			hideLoading();
			return;
		}

		// Save to localStorage for persistence
		if ( saveToStorage ) {
			try {
				const text = await file.text();
				localStorage.setItem( STORAGE_KEY_DXF, text );
				localStorage.setItem( STORAGE_KEY_NAME, file.name );
			} catch ( e ) {
				console.warn( 'Could not save DXF to localStorage:', e );
			}
		}

		await finishLoading( dxf );

	} catch ( error ) {
		showError( error.message );
		console.error( error );
		hideLoading();
	}
}

// Load handler for raw DXF text (from localStorage)
async function loadFromText( text, fileName ) {
	hideError();

	// Stop and dispose previous tracer
	if ( lineTracer ) {
		lineTracer.stop();
		lineTracer.dispose();
		lineTracer = null;
	}

	// Clear scene
	three.clear();
	// Clear model group and re-add to scene
	while ( modelGroup.children.length > 0 ) {
		const child = modelGroup.children[ 0 ];
		modelGroup.remove( child );
		if ( child.geometry ) child.geometry.dispose();
		if ( child.material ) child.material.dispose();
	}
	three.scene.add( modelGroup );
	// Reset model group matrix
	modelGroup.matrix.identity();
	modelGroup.position.set( 0, 0, 0 );
	modelGroup.rotation.set( 0, 0, 0 );
	modelGroup.scale.set( 1, 1, 1 );
	modelGroup.updateMatrix();

	currentDXFGroup = null;
	currentExtrudedMesh = null;
	lastValidation = null;
	line2Materials = [];
	offsetGroup = null;
	offsetMaterials = [];
	gridGroup = null;
	gridMaterials = [];
	imposterGroup = null;
	imposterMaterials = [];
	currentImposter = null;

	try {
		// Load and parse DXF from text
		await updateMessage( 'Loading DXF...' );
		const dxf = await viewer.getFromText( text, font );

		if ( !dxf ) {
			showError( 'Failed to load DXF file' );
			hideLoading();
			return;
		}

		// Update file name display
		const fileNameDisplay = document.getElementById( 'file-name' );
		if ( fileNameDisplay ) {
			fileNameDisplay.textContent = fileName || 'Restored file';
		}

		await finishLoading( dxf );

	} catch ( error ) {
		showError( error.message );
		console.error( error );
		hideLoading();
	}
}

// Common finish loading logic
async function finishLoading( dxf ) {
	// Validate for extrusion
	await updateMessage( 'Validating for extrusion...' );
	const validation = extruder.validate( viewer.lastDXF );

	if ( !validation.isValid ) {
		showError( validation.error );
		// Still show the DXF even if not extrudable
		modelGroup.add( dxf );
		three.centerCamera();
		hideLoading();
		return;
	}

	// Store validation for tracer
	lastValidation = validation;

	// Store DXF group reference
	currentDXFGroup = dxf;

	// Convert standard lines to Line2 for screen-space width support
	convertToLine2( dxf );

	// Add DXF to scene (will render on top of extrusion)
	modelGroup.add( dxf );

	// Create line tracer attached to model group so it rotates with the part
	lineTracer = new LineTracer( modelGroup );
	lineTracer.speed = params.traceSpeed;
	lineTracer.segmentLength = params.traceSegmentLength;
	lineTracer.trailFadeMs = params.traceFadeMs;
	lineTracer.traceWidth = params.traceWidth;

	// Enable GUI controls
	enableGUI();

	// Initial extrusion
	await updateMessage( 'Creating 3D extrusion...' );
	rebuildExtrusion( false ); // Center camera on initial load

	// Build offset visualization if enabled
	if ( params.showOffset ) {
		rebuildOffsetVisualization();
	}

	// Optimize grid spacing on initial load, then build visualization
	if ( params.showGrid ) {
		onOptimizeSpacing();
	}

	// Start trace animation if enabled by default
	if ( params.traceAnimation ) {
		toggleTraceAnimation( true );
	}

	await updateMessage( 'Done!' );
	hideLoading();
}

// Initialize the application
async function init() {
	// Create loading indicator
	createLoadingIndicator();

	// Create GUI
	createGUI();

	// Add model group to scene
	three.scene.add( modelGroup );


	// Setup file input handler
	const fileInput = document.getElementById( 'file-input' );
	const fileNameDisplay = document.getElementById( 'file-name' );

	fileInput.addEventListener( 'change', async ( e ) => {
		const file = e.target.files[ 0 ];
		if ( file ) {
			fileNameDisplay.textContent = file.name;
			await loadFile( file );
		}
	} );

	// Setup drag and drop on the canvas
	const canvas3d = document.getElementById( 'canvas3d' );
	canvas3d.addEventListener( 'drop', async ( e ) => {
		e.preventDefault();
		const file = e.dataTransfer.files[ 0 ];
		if ( file ) {
			fileNameDisplay.textContent = file.name;
			await loadFile( file );
		}
	} );
	canvas3d.addEventListener( 'dragover', ( e ) => e.preventDefault() );

	// Try to restore last loaded file from localStorage
	try {
		const savedDXF = localStorage.getItem( STORAGE_KEY_DXF );
		const savedName = localStorage.getItem( STORAGE_KEY_NAME );
		if ( savedDXF ) {
			await loadFromText( savedDXF, savedName );
		}
	} catch ( e ) {
		console.warn( 'Could not restore DXF from localStorage:', e );
	}
}

init();

// Handle window resize to update LineMaterial resolution
window.addEventListener( 'resize', () => {
	const width = window.innerWidth - PANEL_WIDTH;
	const height = window.innerHeight;

	// Update line material resolutions
	for ( const material of line2Materials ) {
		material.resolution.set( width, height );
	}

	// Update offset material resolutions
	for ( const material of offsetMaterials ) {
		material.resolution.set( width, height );
	}

	// Update grid material resolutions
	for ( const material of gridMaterials ) {
		material.resolution.set( width, height );
	}

	// Update imposter material resolutions
	for ( const material of imposterMaterials ) {
		material.resolution.set( width, height );
	}

	// Update relief material resolutions
	for ( const material of reliefMaterials ) {
		material.resolution.set( width, height );
	}

	// Update tracer resolution
	if ( lineTracer ) {
		lineTracer.setResolution( width, height );
	}
} );

// Animation loop for line tracer
function animateTracer() {
	requestAnimationFrame( animateTracer );
	if ( lineTracer ) {
		lineTracer.update();
	}
}
animateTracer();

// Vite HMR cleanup
if ( import.meta.hot ) {
	console.log( 'HMR active, registering dispose callback' );
	import.meta.hot.dispose( () => {
		console.log( 'HMR dispose running' );
		three.dispose();
		if ( gui ) {
			gui.destroy();
		}
		if ( lineTracer ) {
			lineTracer.stop();
			lineTracer.dispose();
		}
		if ( pdfGizmo ) {
			pdfGizmo.dispose();
		}
		if ( pdfLoader ) {
			pdfLoader.dispose();
		}
	} );
}
