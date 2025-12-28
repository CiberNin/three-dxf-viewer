import { AmbientLight, Box3, Color, DirectionalLight, LinearToneMapping, MOUSE, OrthographicCamera, Scene, SRGBColorSpace, Vector3, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ViewCube } from './viewCube.js';
import { InfiniteGrid } from '../src/utils/infiniteGrid.js';
import '@fortawesome/fontawesome-free/css/all.min.css';

export class Boilerplate3D {
	constructor( options = {} ){
		this.container;
		this.camera = null;
		this.lights = null;
		this.scene = null;
		this.renderer = null;
		this.controls = null;
		this.viewCube = null;
		this.grid = null;
		this.enable3DMode = options.enable3DMode ?? false;
		this.panelWidth = options.panelWidth ?? 0; // Left panel offset for viewcube positioning

		this.loadScene();
		this.animate();

		window.camera = this.camera;

	}

	loadScene() {
	
		// dom
		this.container = document.createElement( 'div' );
		this.container.id = 'canvas3d';
		document.body.appendChild( this.container );
	
		// renderer
		this.renderer = new WebGLRenderer( {
			antialias: true
		} );
		// Use setPixelRatio for crisp rendering at high browser zoom / high-DPI displays
		this.renderer.setPixelRatio( window.devicePixelRatio );
		this.renderer.setSize( window.innerWidth - this.panelWidth, window.innerHeight );
		this.container.appendChild( this.renderer.domElement );
		this.renderer.outputColorSpace = SRGBColorSpace;
		this.renderer.toneMapping = LinearToneMapping;
		this.renderer.toneMappingExposure = 3;

		// Store dpr for consistent use
		this.dpr = window.devicePixelRatio || 1;
		
		// scene
		this.scene = new Scene();
		this.scene.background = new Color( 0x212830 ); // Dark blue-gray (RGB: 33, 40, 48)

		// grid
		this.grid = new InfiniteGrid();
		this.grid.setZPosition( 0 ); // At Z=0, coplanar with DXF
		this.scene.add( this.grid );

		//light
		this.lights = new AmbientLight( 0xffffff, this.enable3DMode ? 0.6 : 1 );
		this.scene.add( this.lights );

		// Add directional light for 3D mode (depth shading)
		if ( this.enable3DMode ) {
			const dirLight = new DirectionalLight( 0xffffff, 0.8 );
			dirLight.position.set( 1, 1, 1 );
			dirLight.name = 'DirectionalLight';
			this.scene.add( dirLight );

			const dirLight2 = new DirectionalLight( 0xffffff, 0.4 );
			dirLight2.position.set( -1, -1, 0.5 );
			dirLight2.name = 'DirectionalLight2';
			this.scene.add( dirLight2 );
		}
		
		// camera
		const size = this.enable3DMode ? 100 : 10000;
		// Use window dimensions for initial aspect (container may not have layout yet)
		let aspect = window.innerWidth / window.innerHeight;
		console.log( 'loadScene - window:', window.innerWidth, 'x', window.innerHeight, 'aspect:', aspect );
		// For 3D mode, use much larger near/far planes to avoid clipping
		const near = this.enable3DMode ? -100000 : -size / 2;
		const far = this.enable3DMode ? 100000 : size;
		this.camera = new OrthographicCamera( -size * aspect, size * aspect, size, -size, near, far );	
		
		//controls
		this.controls = new OrbitControls( this.camera, this.renderer.domElement );
		this.controls.zoomSpeed = 2;
		this.controls.enableRotate = this.enable3DMode;
		this.controls.mouseButtons = {
			LEFT: this.enable3DMode ? MOUSE.ROTATE : MOUSE.PAN,
			MIDDLE: MOUSE.DOLLY,
			RIGHT: MOUSE.PAN
		};
		this.controls.update();

		// Add view cube (orientation gizmo) for 3D mode
		if ( this.enable3DMode ) {
			this.viewCube = new ViewCube( this.camera, this.controls, this.renderer );

			// Position camera for initial view
			this.camera.position.set( 0, 0, 200 );
			this.controls.target.set( 0, 0, 0 );
			this.controls.update();
			this.camera.updateProjectionMatrix();
		}

		//resize
		window.addEventListener( 'resize', () => {
			const width = window.innerWidth - this.panelWidth;
			const height = window.innerHeight;
			const aspect = width / height;
			// Preserve vertical frustum size, adjust horizontal for new aspect
			const verticalSize = ( this.camera.top - this.camera.bottom ) / 2;
			this.camera.left = -verticalSize * aspect;
			this.camera.right = verticalSize * aspect;
			this.camera.updateProjectionMatrix();
			this.renderer.setSize( width, height );
		} );
	}

	addDXF( dxf ) {
		this.scene.add( dxf );
		this.centerCamera();
	}

	centerCamera() {
		// Calculate bounding box excluding invisible objects and objects with invalid geometry
		let box = new Box3();
		this.scene.traverse( ( child ) => {
			if ( !child.visible ) return;
			if ( child.type === 'AmbientLight' || child.type === 'DirectionalLight' ) return;
			if ( child.name === 'InfiniteGrid' ) return; // Exclude grid from bounds
			if ( child.geometry ) {
				child.geometry.computeBoundingBox();
				if ( child.geometry.boundingBox && !child.geometry.boundingBox.isEmpty() ) {
					const childBox = child.geometry.boundingBox.clone();
					childBox.applyMatrix4( child.matrixWorld );
					if ( isFinite( childBox.min.x ) && !isNaN( childBox.min.x ) ) {
						box.union( childBox );
					}
				}
			}
		} );

		console.log( 'centerCamera - scene bounding box:', box );

		// Check if box is valid (not empty/infinite/NaN)
		if ( box.isEmpty() || !isFinite( box.min.x ) || !isFinite( box.max.x ) ||
			 isNaN( box.min.x ) || isNaN( box.max.x ) ||
			 isNaN( box.min.y ) || isNaN( box.max.y ) ) {
			console.warn( 'Cannot center camera: bounding box is empty or invalid' );
			return;
		}

		let bigAxis = box.max.x - box.min.x > box.max.y - box.min.y ? 'x' : 'y';
		let size = bigAxis === 'x' ? box.max.x - box.min.x : box.max.y - box.min.y;
		let sizeFrustum = bigAxis === 'x' ? this.camera.right - this.camera.left : this.camera.top - this.camera.bottom;

		console.log( 'centerCamera - size:', size, 'sizeFrustum:', sizeFrustum );

		let lateralMargin = 0.9; //percentage of screen to leave on the sides. 1 means no margin
		if( size > 0 && size < sizeFrustum ) {
			// Calculate zoom but cap it to avoid extreme values
			const calculatedZoom = lateralMargin * ( sizeFrustum / size );
			this.camera.zoom = Math.min( calculatedZoom, 500 ); // Cap at reasonable max
			this.camera.updateProjectionMatrix();
		}
		else this.camera.zoom = 1;

		const center = new Vector3();
		box.getCenter( center );

		console.log( 'centerCamera - center:', center, 'zoom:', this.camera.zoom );

		if ( this.enable3DMode ) {
			// Position camera looking straight down Z-axis for 3D mode
			const boxSize = new Vector3();
			box.getSize( boxSize );
			const maxDim = Math.max( boxSize.x, boxSize.y, boxSize.z ) || 100;

			// Position camera along positive Z, looking at center
			const camZ = center.z + maxDim * 2;
			this.camera.position.set( center.x, center.y, camZ );
			this.controls.target.set( center.x, center.y, center.z );

			// For orthographic, adjust the frustum to fit the object
			// Use window dimensions for reliable aspect ratio
			const aspect = window.innerWidth / window.innerHeight;
			const frustumSize = maxDim * 1.5; // Add some padding
			this.camera.left = -frustumSize * aspect;
			this.camera.right = frustumSize * aspect;
			this.camera.top = frustumSize;
			this.camera.bottom = -frustumSize;
			this.camera.zoom = 1;

			console.log( 'centerCamera 3D - window:', window.innerWidth, 'x', window.innerHeight );
			console.log( 'centerCamera 3D - canvas:', this.renderer.domElement.width, 'x', this.renderer.domElement.height );
			console.log( 'centerCamera 3D - dpr:', this.renderer.getPixelRatio() );
			console.log( 'centerCamera 3D - camera pos:', this.camera.position, 'target:', this.controls.target, 'frustumSize:', frustumSize );
		} else {
			this.camera.position.set( center.x, center.y, 1000 / 10 );
			this.controls.target.set( this.camera.position.x, this.camera.position.y, 0 );
		}

		this.controls.update();
		this.camera.updateProjectionMatrix();

		// Keep grid at z=0 (coplanar with DXF front face) and set fade radius
		if ( this.grid && !box.isEmpty() ) {
			this.grid.setZPosition( 0 );

			// Set fade radius based on DXF size (use larger dimension)
			const boxSize = new Vector3();
			box.getSize( boxSize );
			const fadeRadius = Math.max( boxSize.x, boxSize.y ) * 1.5;
			this.grid.setFadeRadius( fadeRadius );
		}
	}

	clear() {
		for( let i = this.scene.children.length - 1; i >= 0; i-- ) {
			let obj = this.scene.children[i];
			// Preserve lights and grid
			if( obj.type === 'AmbientLight' || obj.type === 'DirectionalLight' ) continue;
			if( obj.name === 'InfiniteGrid' ) continue;

			this.scene.remove( obj );
		}
	}
	
	animate() {
		requestAnimationFrame( () => { this.animate(); } );
		this.controls.update();

		// Update grid uniforms based on camera zoom
		if ( this.grid ) {
			this.grid.update( this.camera );
		}

		// Update view cube animation
		if ( this.viewCube ) {
			this.viewCube.update();
		}

		// Use actual canvas dimensions (accounting for panel)
		const width = window.innerWidth - this.panelWidth;
		const height = window.innerHeight;

		// Debug log once
		if ( !this._animateLogged ) {
			console.log( 'animate - main viewport (CSS):', width, 'x', height );
			this._animateLogged = true;
		}

		// Render main scene to full canvas
		this.renderer.setViewport( 0, 0, width, height );
		this.renderer.setScissor( 0, 0, width, height );
		this.renderer.setScissorTest( false );
		this.renderer.autoClear = true;
		this.renderer.render( this.scene, this.camera );

		// Render view cube on top without clearing
		if ( this.viewCube ) {
			this.renderer.autoClear = false;
			this.viewCube.render( this.renderer );
		}
	}
}