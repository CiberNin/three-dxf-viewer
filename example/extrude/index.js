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
	traceSpeed: 5,
	traceAnimation: false,
	smoothAngle: 30
};

// Store Line2 materials for updating line width
let line2Materials = [];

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
			lineTracer.setPaths( outerPoints, holePointArrays );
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

		currentExtrudedMesh = extruder.extrude( shapeData, params.thickness, {
			centerZ: false,
			smoothAngle: params.smoothAngle
		} );

		// Position extrusion so front face is at z=0 (coplanar with DXF)
		currentExtrudedMesh.position.z = -params.thickness;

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

// Create persistent GUI (always visible in left panel)
function createGUI() {
	const container = document.getElementById( 'gui-container' );
	gui = new GUI( { container: container, autoPlace: false, width: 256 } );

	const thicknessController = gui.add( params, 'thickness', 0.1, 200, 0.1 )
		.name( 'Thickness' )
		.onChange( () => rebuildExtrusion( true ) );

	// Add 'mm' suffix to thickness display
	thicknessController.domElement.querySelector( 'input' ).style.textAlign = 'right';
	thicknessController.domElement.querySelector( 'input' ).style.paddingRight = '24px';
	const mmLabel = document.createElement( 'span' );
	mmLabel.textContent = 'mm';
	mmLabel.style.cssText = 'position:absolute;right:8px;top:50%;transform:translateY(-50%);color:#888;font-size:11px;pointer-events:none;';
	thicknessController.domElement.querySelector( '.widget' ).style.position = 'relative';
	thicknessController.domElement.querySelector( '.widget' ).appendChild( mmLabel );

	gui.add( params, 'smoothAngle', 0, 90, 1 )
		.name( 'Smooth Angle (°)' )
		.onChange( () => rebuildExtrusion( true ) );

	gui.add( params, 'lineWidth', 1, 10, 0.5 )
		.name( 'Line Width (px)' )
		.onChange( updateLineWidth );

	gui.add( params, 'traceAnimation' )
		.name( 'Trace Animation' )
		.onChange( toggleTraceAnimation );

	gui.add( params, 'traceSpeed', 0.1, 50, 0.1 )
		.name( 'Trace Speed' )
		.onChange( updateTraceSpeed );

	// Disable controls until a file is loaded
	gui.controllers.forEach( c => c.disable() );
}

// Enable GUI controls after file is loaded
function enableGUI() {
	if ( gui ) {
		gui.controllers.forEach( c => c.enable() );
	}
}

// Main load handler
async function loadFile( file ) {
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

		// Enable GUI controls
		enableGUI();

		// Initial extrusion
		await updateMessage( 'Creating 3D extrusion...' );
		rebuildExtrusion( false ); // Center camera on initial load

		await updateMessage( 'Done!' );
		hideLoading();

	} catch ( error ) {
		showError( error.message );
		console.error( error );
		hideLoading();
	}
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
} );

// Animation loop for line tracer
function animateTracer() {
	requestAnimationFrame( animateTracer );
	if ( lineTracer ) {
		lineTracer.update();
	}
}
animateTracer();
