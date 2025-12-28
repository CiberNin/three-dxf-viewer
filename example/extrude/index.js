import { DXFViewer } from '../../src/dxfViewer.js';
import { DXFExtruder } from '../../src/utils/dxfExtruder.js';
import { Boilerplate3D } from '../boilerplate3d.js';
import { LineTracer } from '../lineTracer.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import GUI from 'lil-gui';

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
	lockView: true
};

// Store Line2 materials for updating line width
let line2Materials = [];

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

	// Start trace animation if enabled by default
	if ( params.traceAnimation ) {
		toggleTraceAnimation( true );
	}

	await updateMessage( 'Done!' );
	hideLoading();
}

// Initialize the application
function init() {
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
			loadFromText( savedDXF, savedName );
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
