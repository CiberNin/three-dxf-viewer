import { AmbientLight, Box3, Color, DirectionalLight, LinearToneMapping, MOUSE, OrthographicCamera, PerspectiveCamera, Scene, SRGBColorSpace, Vector3, WebGLRenderer } from 'three';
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
		this.lockView = false; // Lock view mode - disables orbit, hides viewcube

		// Home view state (stored after centerCamera)
		this.homeZoom = 1;
		this.homeTarget = new Vector3();
		this.homeCameraPos = new Vector3();
		this.homeFrustumSize = 100; // For 3D mode frustum-based fitting
		this._homeInitialized = false; // Prevent change handler before home is set
		this._updatingFromHandler = false; // Prevent recursion in change handler

		// Model bounds for constraining camera
		this.modelBounds = null;

		// Animation frame ID for cleanup
		this._animationFrameId = null;
		this._disposed = false;
		this._instanceId = Math.random().toString( 36 ).substr( 2, 6 );

		console.log( 'Boilerplate3D created, instance:', this._instanceId );

		this.loadScene();
		this.animate();

		window.camera = this.camera;

	}

	dispose() {
		console.log( 'Boilerplate3D disposing, instance:', this._instanceId );
		this._disposed = true;
		if ( this._animationFrameId ) {
			cancelAnimationFrame( this._animationFrameId );
		}
		if ( this._resizeHandler ) {
			window.removeEventListener( 'resize', this._resizeHandler );
		}
		if ( this.controls ) {
			this.controls.dispose();
		}
		if ( this.renderer ) {
			this.renderer.dispose();
		}
		if ( this.container && this.container.parentNode ) {
			this.container.parentNode.removeChild( this.container );
		}
	}

	loadScene() {

		// dom - reuse existing container if present (for HMR)
		let existingContainer = document.getElementById( 'canvas3d' );
		if ( existingContainer ) {
			existingContainer.remove();
		}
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
		// Account for panel width in aspect ratio
		let aspect = ( window.innerWidth - this.panelWidth ) / window.innerHeight;
		console.log( 'loadScene - window:', window.innerWidth, 'x', window.innerHeight, 'aspect:', aspect );
		// For 3D mode, use much larger near/far planes to avoid clipping
		const near = this.enable3DMode ? -100000 : -size / 2;
		const far = this.enable3DMode ? 100000 : size;
		this.orthoCamera = new OrthographicCamera( -size * aspect, size * aspect, size, -size, near, far );
		this.perspectiveCamera = new PerspectiveCamera( 45, aspect, 0.1, 100000 );
		this.camera = this.orthoCamera;

		//controls
		this.controls = new OrbitControls( this.camera, this.renderer.domElement );
		this.controls.zoomSpeed = 2;
		this.controls.enableRotate = this.enable3DMode;
		// Left = pan, Right = orbit (when enabled)
		this.controls.mouseButtons = {
			LEFT: MOUSE.PAN,
			MIDDLE: MOUSE.DOLLY,
			RIGHT: this.enable3DMode ? MOUSE.ROTATE : MOUSE.PAN
		};
		this.controls.update();

		// Listen for zoom changes to handle lock view interpolation
		this._lastZoom = this.camera.zoom;
		this.controls.addEventListener( 'change', () => this._onControlsChange() );

		// Add view cube (orientation gizmo) for 3D mode
		if ( this.enable3DMode ) {
			this.viewCube = new ViewCube( this.camera, this.controls, this.renderer );

			// Position camera for initial view
			this.camera.position.set( 0, 0, 200 );
			this.controls.target.set( 0, 0, 0 );
			this.controls.update();
			this.camera.updateProjectionMatrix();
		}

		//resize - store handler for cleanup
		this._resizeHandler = () => {
			const width = window.innerWidth - this.panelWidth;
			const height = window.innerHeight;
			const aspect = width / height;
			// Preserve vertical frustum size, adjust horizontal for new aspect
			const verticalSize = ( this.orthoCamera.top - this.orthoCamera.bottom ) / 2;
			this.orthoCamera.left = -verticalSize * aspect;
			this.orthoCamera.right = verticalSize * aspect;
			this.orthoCamera.updateProjectionMatrix();
			this.perspectiveCamera.aspect = aspect;
			this.perspectiveCamera.updateProjectionMatrix();
			this.renderer.setSize( width, height );
		};
		window.addEventListener( 'resize', this._resizeHandler );
	}

	addDXF( dxf ) {
		this.scene.add( dxf );
		this.centerCamera();
	}

	centerCamera() {
		// Disable constraints during camera setup
		this._homeInitialized = false;

		// Ensure world matrices are up to date for correct bounding box calculation
		this.scene.updateMatrixWorld( true );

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
		
		// Use ortho camera for initial sizing calc
		let sizeFrustum = bigAxis === 'x' ? this.orthoCamera.right - this.orthoCamera.left : this.orthoCamera.top - this.orthoCamera.bottom;

		console.log( 'centerCamera - size:', size, 'sizeFrustum:', sizeFrustum );

		let lateralMargin = 0.9; //percentage of screen to leave on the sides. 1 means no margin
		if( size > 0 && size < sizeFrustum ) {
			// Calculate zoom but cap it to avoid extreme values
			const calculatedZoom = lateralMargin * ( sizeFrustum / size );
			this.orthoCamera.zoom = Math.min( calculatedZoom, 500 ); // Cap at reasonable max
			this.orthoCamera.updateProjectionMatrix();
		}
		else this.orthoCamera.zoom = 1;

		const center = new Vector3();
		box.getCenter( center );

		console.log( 'centerCamera - center:', center, 'zoom:', this.orthoCamera.zoom );

		if ( this.enable3DMode ) {
			// Position camera looking straight down Z-axis for 3D mode
			const boxSize = new Vector3();
			box.getSize( boxSize );
			const maxDim = Math.max( boxSize.x, boxSize.y, boxSize.z ) || 100;

			// Position camera along positive Z, looking at center
			const camZ = center.z + maxDim * 2;
			const pos = new Vector3( center.x, center.y, camZ );
			
			this.orthoCamera.position.copy( pos );
			this.perspectiveCamera.position.copy( pos );
			this.controls.target.set( center.x, center.y, center.z );

			// For orthographic, adjust the frustum to fit the object
			// Account for panel width in aspect ratio
			const aspect = ( window.innerWidth - this.panelWidth ) / window.innerHeight;
			const frustumSize = maxDim * 1.5; // Add some padding
			this.orthoCamera.left = -frustumSize * aspect;
			this.orthoCamera.right = frustumSize * aspect;
			this.orthoCamera.top = frustumSize;
			this.orthoCamera.bottom = -frustumSize;
			this.orthoCamera.zoom = 1;
			
			// Match perspective camera distance to ortho view size
			// visible_height = 2 * dist * tan(fov/2)
			// dist = visible_height / (2 * tan(fov/2))
			// visible_height is 2 * frustumSize
			const fovRad = this.perspectiveCamera.fov * Math.PI / 180;
			const dist = ( frustumSize * 2 ) / ( 2 * Math.tan( fovRad / 2 ) );
			this.perspectiveCamera.position.set( center.x, center.y, center.z + dist );

			console.log( 'centerCamera 3D - window:', window.innerWidth, 'x', window.innerHeight );
			console.log( 'centerCamera 3D - canvas:', this.renderer.domElement.width, 'x', this.renderer.domElement.height );
			console.log( 'centerCamera 3D - dpr:', this.renderer.getPixelRatio() );
			console.log( 'centerCamera 3D - camera pos:', this.camera.position, 'target:', this.controls.target, 'frustumSize:', frustumSize );
		} else {
			this.orthoCamera.position.set( center.x, center.y, 1000 / 10 );
			this.controls.target.set( this.orthoCamera.position.x, this.orthoCamera.position.y, 0 );
		}

		this.controls.update();
		this.orthoCamera.updateProjectionMatrix();
		this.perspectiveCamera.updateProjectionMatrix();

		// Keep grid at z=0 (coplanar with DXF front face) and set fade radius
		if ( this.grid && !box.isEmpty() ) {
			this.grid.setZPosition( 0 );

			// Set fade radius based on DXF size (use larger dimension)
			const boxSize = new Vector3();
			box.getSize( boxSize );
			const fadeRadius = Math.max( boxSize.x, boxSize.y ) * 1.5;
			this.grid.setFadeRadius( fadeRadius );
			this.grid.setFadeCenter( center.x, center.y );
		}

		// Store home view state for lock view mode
		this.homeZoom = this.orthoCamera.zoom;
		this.homeTarget.copy( this.controls.target );
		this.homeCameraPos.copy( this.camera.position );
		// Store frustum size for 3D mode (this is what determines "fit" in ortho 3D)
		this.homeFrustumSize = this.orthoCamera.top;
		this._lastZoom = this.camera.zoom;
		this._homeInitialized = true;

		// Store model bounds for camera constraint
		this.modelBounds = box.clone();

		// Debug: verify final camera state
		console.log( 'centerCamera COMPLETE - frustum L/R/T/B:', this.orthoCamera.left, this.orthoCamera.right, this.orthoCamera.top, this.orthoCamera.bottom );
		console.log( 'centerCamera COMPLETE - zoom:', this.camera.zoom, 'homeZoom:', this.homeZoom );
	}

	setProjection( type ) {
		if ( type === 'ortho' ) {
			this.camera = this.orthoCamera;
			// Sync position/target if needed, or rely on them being close?
			// Perspective move changes position. Ortho zoom changes frustum.
			// Just switching might jump.
			// Let's copy target. Position is tricky.
			// Simplest: Just swap. User can reset view.
		} else if ( type === 'perspective' ) {
			this.camera = this.perspectiveCamera;
		}
		
		this.controls.object = this.camera;
		this.controls.update();
		
		// Update viewcube camera
		if ( this.viewCube ) {
			this.viewCube.camera = this.camera;
		}
		
		// Update global for debugging
		window.camera = this.camera;
	}

	clear() {
		// Reset home view state so constraints don't apply until new centerCamera
		this._homeInitialized = false;

		for( let i = this.scene.children.length - 1; i >= 0; i-- ) {
			let obj = this.scene.children[i];
			// Preserve lights and grid
			if( obj.type === 'AmbientLight' || obj.type === 'DirectionalLight' ) continue;
			if( obj.name === 'InfiniteGrid' ) continue;

			this.scene.remove( obj );
		}
	}

	/**
	 * Set lock view mode - disables orbit and hides viewcube/home button
	 * When zooming out in lock mode, interpolates toward home view
	 */
	setLockView( enabled ) {
		this.lockView = enabled;

		// Disable orbit rotation in lock mode
		this.controls.enableRotate = !enabled && this.enable3DMode;

		// Update mouse buttons - right click does nothing in lock mode
		this.controls.mouseButtons = {
			LEFT: MOUSE.PAN,
			MIDDLE: MOUSE.DOLLY,
			RIGHT: ( !enabled && this.enable3DMode ) ? MOUSE.ROTATE : MOUSE.PAN
		};

		// Hide/show viewcube and home button
		if ( this.viewCube ) {
			this.viewCube.setVisible( !enabled );
		}
	}

	/**
	 * Handle controls change - constrain camera in lock mode
	 * - Clamp zoom to not go below home zoom
	 * - Constrain camera center to model bounding box
	 */
	_onControlsChange() {
		// Skip if home view not yet established or if we're already handling
		if ( !this._homeInitialized || this._updatingFromHandler ) {
			return;
		}

		const currentZoom = this.camera.zoom;

		if ( !this.lockView ) {
			this._lastZoom = currentZoom;
			return;
		}

		this._updatingFromHandler = true;

		// Clamp zoom to not go below home
		// In 3D mode, "fit" is achieved via frustum size with zoom=1, so we
		// compare effective frustum size instead of raw zoom
		if ( this.enable3DMode ) {
			// In 3D mode, smaller zoom = zoomed out. Prevent zooming out past home view.
			// Effective view size = frustum size / zoom. Larger = more zoomed out.
			// Home view size = homeFrustumSize / homeZoom = homeFrustumSize (since homeZoom=1)
			// Current view size = camera.top / currentZoom
			// Prevent current view size from exceeding home view size
			const homeViewSize = this.homeFrustumSize;
			const currentViewSize = this.camera.top / currentZoom;
			if ( currentViewSize > homeViewSize ) {
				// Clamp to home view size: camera.top / newZoom = homeViewSize
				// newZoom = camera.top / homeViewSize
				this.camera.zoom = this.camera.top / homeViewSize;
				this.camera.updateProjectionMatrix();
			}
		} else {
			// 2D mode: simple zoom constraint
			if ( currentZoom < this.homeZoom ) {
				this.camera.zoom = this.homeZoom;
				this.camera.updateProjectionMatrix();
			}
		}

		// Constrain camera target (center) to model bounds
		if ( this.modelBounds ) {
			const target = this.controls.target;
			const clamped = target.clone();

			clamped.x = Math.max( this.modelBounds.min.x, Math.min( this.modelBounds.max.x, clamped.x ) );
			clamped.y = Math.max( this.modelBounds.min.y, Math.min( this.modelBounds.max.y, clamped.y ) );
			clamped.z = Math.max( this.modelBounds.min.z, Math.min( this.modelBounds.max.z, clamped.z ) );

			// Apply constraint if target moved outside bounds
			if ( !clamped.equals( target ) ) {
				const delta = clamped.clone().sub( target );
				this.controls.target.copy( clamped );
				this.camera.position.add( delta );
			}
		}

		this._lastZoom = this.camera.zoom;
		this._updatingFromHandler = false;
	}

	animate() {
		if ( this._disposed ) return;
		this._animationFrameId = requestAnimationFrame( () => { this.animate(); } );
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

		// Debug log for first 5 frames
		if ( !this._animateLogCount ) this._animateLogCount = 0;
		if ( this._animateLogCount < 5 ) {
			console.log( 'animate frame', this._animateLogCount, '- frustum:', this.camera.left.toFixed( 2 ), this.camera.right.toFixed( 2 ), this.camera.top.toFixed( 2 ), this.camera.bottom.toFixed( 2 ) );
			this._animateLogCount++;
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