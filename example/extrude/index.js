import { DXFViewer } from '../../src/dxfViewer.js';
import { DXFExtruder } from '../../src/utils/dxfExtruder.js';
import { Boilerplate3D } from '../boilerplate3d.js';
import { LineTracer } from '../lineTracer.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { Group } from 'three';
import GUI from 'lil-gui';

import { offsetContoursFlat } from '../../src/utils/polygonOffset.js';
import { exportAndDownload, exportGridDxf as exportGridDxfUtil } from '../../src/utils/dxfExporter.js';
import { computeBoundingImposter } from '../../src/utils/boundingImposter.js';
import { computeGridPositions, generateGridContours, generateGridImposters, optimizeGridSpacing } from '../../src/utils/gridLayout.js';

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
	traceAnimation: true,
	smoothAngle: 30,
	traceSegmentLength: 2.0,
	traceFadeMs: 5000,
	traceWidth: 10,
	lockView: true,
	// Offset/kerf compensation params
	offsetAmount: 0.1,
	showOffset: true,
	// Grid layout params
	showGrid: false,
	gridDirection: 'horizontal',
	gridMainOffset: 50,
	gridCrossOffset: 50,
	gridMasonryOffset: 0,
	gridRotation: 0,
	gridFlipAdjacent: false,
	gridMinSpacing: 5,
	gridImposterType: 'box',
	showImposters: true,
	exportImposters: true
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
let currentImposter = null;
let gridMainOffsetController = null;
let gridCrossOffsetController = null;
let gridMasonryOffsetController = null;
let gridRotationController = null;
let gridFlipAdjacentController = null;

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
		three.scene.remove( offsetGroup );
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

	three.scene.add( offsetGroup );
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
		contours.push( { points: lastValidation.outer.points, isHole: false } );
	}

	for ( const hole of ( lastValidation.holes || [] ) ) {
		if ( hole.points ) {
			contours.push( { points: hole.points, isHole: true } );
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

		// Use same color as original part lines (white/black)
		const lineMaterial = new LineMaterial( {
			color: 0xffffff,
			linewidth: params.lineWidth * 0.7, // Slightly thinner for grid copies
			depthTest: true,
			transparent: true,
			opacity: 0.6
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

	// Rebuild visualization with optimized params
	rebuildGridVisualization();
}

// Rebuild extrusion with current thickness (skipCenterCamera = true when just changing thickness)
function rebuildExtrusion( skipCenterCamera = false ) {
	if ( !viewer.lastDXF ) return;

	// Remove old extruded mesh if exists
	if ( currentExtrudedMesh ) {
		three.scene.remove( currentExtrudedMesh );
		currentExtrudedMesh.geometry.dispose();
		currentExtrudedMesh.material.dispose();
		currentExtrudedMesh = null;
	}

	try {
		// Validate and extract shape
		const validation = extruder.validate( viewer.lastDXF );
		if ( !validation.isValid ) {
			showError( validation.error );
			return;
		}

		// Create extruded mesh
		const shapeData = {
			outer: validation.outer,
			holes: validation.holes
		};

		// Get the unit scale from the viewer (DXF units to mm)
		// viewer.unit is the raw $INSUNITS value: 1=inches, 4=mm, etc.
		const unitScale = viewer.getUnitScale();

		// Log outer contour for debugging
		if ( validation.outer && validation.outer.points ) {
			const pts = validation.outer.points;
			const minX = Math.min( ...pts.map( p => p.x ) );
			const maxX = Math.max( ...pts.map( p => p.x ) );
			const minY = Math.min( ...pts.map( p => p.y ) );
			const maxY = Math.max( ...pts.map( p => p.y ) );
			console.log( `Outer contour bounds (DXF units): X[${minX.toFixed( 2 )}, ${maxX.toFixed( 2 )}] Y[${minY.toFixed( 2 )}, ${maxY.toFixed( 2 )}]` );
			console.log( `Unit scale: ${unitScale} (viewer.unit=${viewer.unit}, unitName=${viewer.unitName})` );
			console.log( `Scaled bounds (mm): X[${( minX * unitScale ).toFixed( 2 )}, ${( maxX * unitScale ).toFixed( 2 )}] Y[${( minY * unitScale ).toFixed( 2 )}, ${( maxY * unitScale ).toFixed( 2 )}]` );
		}

		// Thickness slider is in mm, convert to DXF native units
		const thicknessInDxfUnits = params.thickness / unitScale;

		currentExtrudedMesh = extruder.extrude( shapeData, thicknessInDxfUnits, {
			centerZ: false,
			smoothAngle: params.smoothAngle
		} );

		// Scale the mesh to match the DXF group (which is scaled by unitScale)
		currentExtrudedMesh.scale.set( unitScale, unitScale, unitScale );

		// Position extrusion so front face is at z=0 (in scaled coordinates)
		currentExtrudedMesh.position.z = -thicknessInDxfUnits * unitScale;

		// Set render order - DXF lines use polygon offset to render on top
		currentExtrudedMesh.renderOrder = 0;

		// Compute bounding box for the geometry
		currentExtrudedMesh.geometry.computeBoundingBox();

		three.scene.add( currentExtrudedMesh );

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

// Create persistent GUI (always visible in left panel)
function createGUI() {
	const container = document.getElementById( 'gui-container' );
	gui = new GUI( { container: container, autoPlace: false, width: 256 } );

	const thicknessController = gui.add( params, 'thickness', 0.1, 200, 0.1 )
		.name( 'Thickness' )
		.onChange( () => rebuildExtrusion( true ) );
	addUnitAdornment( thicknessController, 'mm' );

	const smoothAngleController = gui.add( params, 'smoothAngle', 0, 90, 1 )
		.name( 'Smooth Angle' )
		.onChange( () => rebuildExtrusion( true ) );
	addUnitAdornment( smoothAngleController, '°' );

	const lineWidthController = gui.add( params, 'lineWidth', 1, 10, 0.5 )
		.name( 'Line Width' )
		.onChange( updateLineWidth );
	addUnitAdornment( lineWidthController, 'px' );

	gui.add( params, 'traceAnimation' )
		.name( 'Trace Animation' )
		.onChange( toggleTraceAnimation );

	gui.add( params, 'traceSpeed', 0.1, 1000, 0.1 )
		.name( 'Trace Speed' )
		.onChange( updateTraceSpeed );

	const segmentLengthController = gui.add( params, 'traceSegmentLength', 0.5, 20, 0.5 )
		.name( 'Segment Length' )
		.onChange( updateTraceSegmentLength );
	addUnitAdornment( segmentLengthController, 'mm' );

	const fadeTimeController = gui.add( params, 'traceFadeMs', 100, 10000, 100 )
		.name( 'Fade Time' )
		.onChange( updateTraceFadeMs );
	addUnitAdornment( fadeTimeController, 'ms' );

	const traceWidthController = gui.add( params, 'traceWidth', 1, 30, 1 )
		.name( 'Trace Width' )
		.onChange( updateTraceWidth );
	addUnitAdornment( traceWidthController, 'px' );

	gui.add( params, 'lockView' )
		.name( 'Lock View' )
		.onChange( toggleLockView );

	// Offset/Kerf compensation controls
	const offsetFolder = gui.addFolder( 'Kerf Offset' );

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

	gridFolder.add( params, 'showGrid' )
		.name( 'Show Grid' )
		.onChange( rebuildGridVisualization );

	gridFolder.add( params, 'gridDirection', [ 'horizontal', 'vertical' ] )
		.name( 'Direction' )
		.onChange( rebuildGridVisualization );

	gridMainOffsetController = gridFolder.add( params, 'gridMainOffset', 0, 500, 0.5 )
		.name( 'Main Offset' )
		.onChange( rebuildGridVisualization );
	addUnitAdornment( gridMainOffsetController, 'mm' );

	gridCrossOffsetController = gridFolder.add( params, 'gridCrossOffset', 0, 500, 0.5 )
		.name( 'Cross Offset' )
		.onChange( rebuildGridVisualization );
	addUnitAdornment( gridCrossOffsetController, 'mm' );

	gridMasonryOffsetController = gridFolder.add( params, 'gridMasonryOffset', -200, 200, 0.5 )
		.name( 'Masonry Offset' )
		.onChange( rebuildGridVisualization );
	addUnitAdornment( gridMasonryOffsetController, 'mm' );

	gridRotationController = gridFolder.add( params, 'gridRotation', 0, 360, 1 )
		.name( 'Rotation' )
		.onChange( rebuildGridVisualization );
	addUnitAdornment( gridRotationController, '°' );

	gridFlipAdjacentController = gridFolder.add( params, 'gridFlipAdjacent' )
		.name( 'Flip Adjacent' )
		.onChange( rebuildGridVisualization );

	const minSpacingController = gridFolder.add( params, 'gridMinSpacing', 0, 100, 0.5 )
		.name( 'Min Spacing' )
		.onChange( rebuildGridVisualization );
	addUnitAdornment( minSpacingController, 'mm' );

	gridFolder.add( params, 'gridImposterType', [ 'box', 'circle', 'trapezoid', 'triangle', 'hex' ] )
		.name( 'Imposter Type' )
		.onChange( rebuildGridVisualization );

	gridFolder.add( params, 'showImposters' )
		.name( 'Show Imposters' )
		.onChange( rebuildGridVisualization );

	gridFolder.add( params, 'exportImposters' )
		.name( 'Export Imposters' );

	gridFolder.add( { export: exportGridDxf }, 'export' )
		.name( 'Export Grid DXF' );

	gridFolder.add( { optimize: onOptimizeSpacing }, 'optimize' )
		.name( 'Optimize Spacing' );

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
		three.scene.add( dxf );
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
	three.scene.add( dxf );

	// Create line tracer
	lineTracer = new LineTracer( three.scene );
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

	// Build grid visualization if enabled
	if ( params.showGrid ) {
		rebuildGridVisualization();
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
	} );
}
