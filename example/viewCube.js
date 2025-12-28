import {
	BoxGeometry,
	CanvasTexture,
	EdgesGeometry,
	Mesh,
	MeshBasicMaterial,
	OrthographicCamera,
	Raycaster,
	Scene,
	SRGBColorSpace,
	Vector2,
	Vector3
} from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

/**
 * Fusion 360 style ViewCube with clickable faces
 */
export class ViewCube {
	constructor( camera, controls, renderer ) {
		this.camera = camera;
		this.controls = controls;
		this.renderer = renderer;

		this.size = 160;
		this.margin = 10;

		// Create cube scene
		this.scene = new Scene();
		this.cubeCamera = new OrthographicCamera( -0.9, 0.9, 0.9, -0.9, 0.1, 10 );
		this.cubeCamera.position.set( 0, 0, 3 );

		// Create textured cube
		this.cube = this._createCube();
		this.scene.add( this.cube );

		// Raycaster for click detection
		this.raycaster = new Raycaster();
		this.mouse = new Vector2();

		// Face directions (camera looks FROM this direction AT origin)
		this.faceDirections = {
			front: new Vector3( 0, 0, 1 ),
			back: new Vector3( 0, 0, -1 ),
			top: new Vector3( 0, 1, 0 ),
			bottom: new Vector3( 0, -1, 0 ),
			right: new Vector3( 1, 0, 0 ),
			left: new Vector3( -1, 0, 0 )
		};

		// Up vectors for each face
		this.faceUpVectors = {
			front: new Vector3( 0, 1, 0 ),
			back: new Vector3( 0, 1, 0 ),
			top: new Vector3( 0, 0, -1 ),
			bottom: new Vector3( 0, 0, 1 ),
			right: new Vector3( 0, 1, 0 ),
			left: new Vector3( 0, 1, 0 )
		};

		// Material indices: right, left, top, bottom, front, back
		this.faceIndexToName = [ 'right', 'left', 'top', 'bottom', 'front', 'back' ];

		// Bind click handler
		this._onClick = this._onClick.bind( this );
		renderer.domElement.addEventListener( 'click', this._onClick );

		// Home button
		this.homeButton = null;
		this._createHomeButton();

		// Animation state
		this.isAnimating = false;
		this.animationStart = null;
		this.animationDuration = 300;
		this.startPosition = new Vector3();
		this.targetPosition = new Vector3();
		this.startUp = new Vector3();
		this.targetUp = new Vector3();
	}

	_createFaceTexture( label ) {
		// Scale texture by device pixel ratio for crisp rendering at high zoom
		const dpr = window.devicePixelRatio || 1;
		const baseSize = 512;
		const size = Math.round( baseSize * dpr );
		const canvas = document.createElement( 'canvas' );
		canvas.width = size;
		canvas.height = size;
		const ctx = canvas.getContext( '2d' );

		// Background - RGB(33, 40, 48) = #212830
		ctx.fillStyle = 'rgb(33, 40, 48)';
		ctx.fillRect( 0, 0, size, size );

		// Enable font smoothing
		ctx.imageSmoothingEnabled = true;
		ctx.imageSmoothingQuality = 'high';

		// White text scaled proportionally
		const fontSize = Math.round( 64 * dpr );
		ctx.fillStyle = '#ffffff';
		ctx.font = `500 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif`;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillText( label, size / 2, size / 2 );

		const texture = new CanvasTexture( canvas );
		texture.colorSpace = SRGBColorSpace;
		texture.generateMipmaps = true;
		texture.anisotropy = 16;
		return texture;
	}

	_createCube() {
		const geometry = new BoxGeometry( 1, 1, 1 );

		// Create materials for each face
		// Order: +X (right), -X (left), +Y (top), -Y (bottom), +Z (front), -Z (back)
		const materials = [
			new MeshBasicMaterial( { map: this._createFaceTexture( 'RIGHT' ) } ),
			new MeshBasicMaterial( { map: this._createFaceTexture( 'LEFT' ) } ),
			new MeshBasicMaterial( { map: this._createFaceTexture( 'TOP' ) } ),
			new MeshBasicMaterial( { map: this._createFaceTexture( 'BOTTOM' ) } ),
			new MeshBasicMaterial( { map: this._createFaceTexture( 'FRONT' ) } ),
			new MeshBasicMaterial( { map: this._createFaceTexture( 'BACK' ) } )
		];

		const mesh = new Mesh( geometry, materials );

		// Add antialiased edges using LineSegments2 (for disconnected line pairs from EdgesGeometry)
		const edgesGeometry = new EdgesGeometry( geometry );
		const positions = edgesGeometry.attributes.position.array;

		// LineSegmentsGeometry is designed for line segment pairs (what EdgesGeometry outputs)
		const lineSegmentsGeometry = new LineSegmentsGeometry();
		lineSegmentsGeometry.setPositions( positions );

		this.edgeMaterial = new LineMaterial( {
			color: 0xffffff,
			linewidth: 2,
			resolution: new Vector2( this.size, this.size )
		} );

		const edges = new LineSegments2( lineSegmentsGeometry, this.edgeMaterial );
		edges.computeLineDistances();
		mesh.add( edges );

		// Store for disposal
		this.edgesGeometry = edgesGeometry;
		this.lineSegmentsGeometry = lineSegmentsGeometry;

		return mesh;
	}

	_createHomeButton() {
		this.homeButton = document.createElement( 'button' );
		this.homeButton.innerHTML = '<i class="fa fa-home"></i>';
		this.homeButton.style.cssText = `
			position: fixed;
			bottom: ${this.margin + this.size - 24}px;
			right: ${this.margin + this.size - 24}px;
			width: 32px;
			height: 32px;
			background: #212830;
			border: 1px solid #ffffff;
			border-radius: 50%;
			color: white;
			font-size: 16px;
			cursor: pointer;
			z-index: 1000;
			display: flex;
			align-items: center;
			justify-content: center;
		`;
		this.homeButton.title = 'Home View (Front)';
		this.homeButton.addEventListener( 'click', () => this.goToFace( 'front' ) );
		this.homeButton.addEventListener( 'mouseenter', () => {
			this.homeButton.style.background = '#3a4550';
		} );
		this.homeButton.addEventListener( 'mouseleave', () => {
			this.homeButton.style.background = '#212830';
		} );
		document.body.appendChild( this.homeButton );
	}

	_onClick( event ) {
		const rect = this.renderer.domElement.getBoundingClientRect();
		const cubeRect = {
			left: rect.right - this.size - this.margin,
			top: rect.bottom - this.size - this.margin,
			width: this.size,
			height: this.size
		};

		// Check if click is in cube area
		if ( event.clientX < cubeRect.left || event.clientX > cubeRect.left + cubeRect.width ||
			 event.clientY < cubeRect.top || event.clientY > cubeRect.top + cubeRect.height ) {
			return;
		}

		// Convert to normalized coordinates within cube viewport
		this.mouse.x = ( ( event.clientX - cubeRect.left ) / cubeRect.width ) * 2 - 1;
		this.mouse.y = -( ( event.clientY - cubeRect.top ) / cubeRect.height ) * 2 + 1;

		// Raycast
		this.raycaster.setFromCamera( this.mouse, this.cubeCamera );
		const intersects = this.raycaster.intersectObject( this.cube );

		if ( intersects.length > 0 ) {
			const faceIndex = Math.floor( intersects[0].faceIndex / 2 );
			const faceName = this.faceIndexToName[faceIndex];
			this.goToFace( faceName );
		}
	}

	/**
	 * Show or hide the view cube and home button
	 */
	setVisible( visible ) {
		this.visible = visible;
		if ( this.homeButton ) {
			this.homeButton.style.display = visible ? 'flex' : 'none';
		}
	}

	goToFace( faceName ) {
		if ( this.isAnimating ) return;

		const direction = this.faceDirections[faceName];
		const up = this.faceUpVectors[faceName];

		// Calculate target camera position
		const target = this.controls.target.clone();
		const distance = this.camera.position.distanceTo( target );

		this.startPosition.copy( this.camera.position );
		this.targetPosition.copy( target ).add( direction.clone().multiplyScalar( distance ) );

		this.startUp.copy( this.camera.up );
		this.targetUp.copy( up );

		this.isAnimating = true;
		this.animationStart = performance.now();
	}

	update() {
		// Sync cube rotation with main camera
		const cameraDirection = new Vector3();
		this.camera.getWorldDirection( cameraDirection );
		this.cubeCamera.position.copy( cameraDirection.multiplyScalar( -3 ) );
		this.cubeCamera.lookAt( 0, 0, 0 );
		this.cubeCamera.up.copy( this.camera.up );

		// Handle animation
		if ( this.isAnimating ) {
			const elapsed = performance.now() - this.animationStart;
			const t = Math.min( elapsed / this.animationDuration, 1 );
			const eased = 1 - Math.pow( 1 - t, 3 ); // Ease out cubic

			this.camera.position.lerpVectors( this.startPosition, this.targetPosition, eased );
			this.camera.up.lerpVectors( this.startUp, this.targetUp, eased );
			this.camera.lookAt( this.controls.target );
			this.controls.update();

			if ( t >= 1 ) {
				this.isAnimating = false;
			}
		}
	}

	render( renderer ) {
		// Skip rendering if hidden
		if ( this.visible === false ) return;

		// Get canvas size from renderer (CSS pixels, not buffer pixels)
		const size = renderer.getSize( new Vector2() );
		const cssWidth = size.x;
		const cssHeight = size.y;

		// ViewCube size and margin in CSS pixels
		const vpSize = this.size;
		const vpMargin = this.margin;

		// Position in bottom-right corner (WebGL y=0 is bottom)
		const vpX = cssWidth - vpSize - vpMargin;
		const vpY = vpMargin;

		// Debug: log once on first render
		if ( !this._logged ) {
			console.log( 'ViewCube render - CSS:', cssWidth, 'x', cssHeight );
			console.log( 'ViewCube viewport - x:', vpX, 'y:', vpY, 'size:', vpSize );
			this._logged = true;
		}

		// Update LineMaterial resolution (needs CSS pixels)
		this.edgeMaterial.resolution.set( vpSize, vpSize );

		// Set viewport and scissor for ViewCube corner
		renderer.setViewport( vpX, vpY, vpSize, vpSize );
		renderer.setScissor( vpX, vpY, vpSize, vpSize );
		renderer.setScissorTest( true );

		// Clear depth buffer only so ViewCube renders on top
		renderer.clearDepth();

		renderer.render( this.scene, this.cubeCamera );

		// Reset to full canvas for next frame's main render
		renderer.setViewport( 0, 0, cssWidth, cssHeight );
		renderer.setScissorTest( false );
	}

	dispose() {
		this.renderer.domElement.removeEventListener( 'click', this._onClick );
		if ( this.homeButton && this.homeButton.parentNode ) {
			this.homeButton.parentNode.removeChild( this.homeButton );
		}
		this.cube.geometry.dispose();
		this.cube.material.forEach( m => {
			m.map.dispose();
			m.dispose();
		} );
		// Dispose edges
		if ( this.edgesGeometry ) this.edgesGeometry.dispose();
		if ( this.lineSegmentsGeometry ) this.lineSegmentsGeometry.dispose();
		if ( this.edgeMaterial ) this.edgeMaterial.dispose();
	}
}
