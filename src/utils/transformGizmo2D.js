import {
	BoxGeometry,
	BufferGeometry,
	ConeGeometry,
	CylinderGeometry,
	EdgesGeometry,
	Float32BufferAttribute,
	Group,
	LineBasicMaterial,
	LineSegments,
	Mesh,
	MeshBasicMaterial,
	PlaneGeometry,
	Raycaster,
	Vector2,
	Vector3
} from 'three';

/**
 * TransformGizmo2D - 2D translate gizmo with X/Y arrows
 * Click object to select, drag arrows to move along axis, drag center to move freely
 */
export class TransformGizmo2D {

	constructor( camera, domElement, scene, controls = null ) {
		this.camera = camera;
		this.domElement = domElement;
		this.scene = scene;
		this.controls = controls; // OrbitControls reference to disable during drag

		this.target = null;
		this.enabled = true;
		this.selected = false;

		// Gizmo group
		this.gizmo = new Group();
		this.gizmo.name = 'transform-gizmo-2d';
		this.gizmo.renderOrder = 100;
		this.gizmo.visible = false;
		scene.add( this.gizmo );

		// Arrow size
		this.arrowLength = 40;
		this.arrowRadius = 1.5;
		this.coneHeight = 10;
		this.coneRadius = 4;

		// Interaction state
		this.dragging = false;
		this.dragMode = null; // 'x', 'y', 'xy'
		this.dragStart = new Vector2();
		this.startPos = new Vector3();

		// Raycaster for picking
		this.raycaster = new Raycaster();
		this.mouse = new Vector2();

		// Create gizmo arrows
		this._createGizmo();

		// Bind event handlers
		this._onPointerDown = this._onPointerDown.bind( this );
		this._onPointerMove = this._onPointerMove.bind( this );
		this._onPointerUp = this._onPointerUp.bind( this );

		domElement.addEventListener( 'pointerdown', this._onPointerDown );
		domElement.addEventListener( 'pointermove', this._onPointerMove );
		domElement.addEventListener( 'pointerup', this._onPointerUp );

		// Store original colors for hover reset
		this.xColor = 0xff0000;
		this.yColor = 0x00ff00;
		this.xyColor = 0x0088ff;
		this.hoverColor = 0xffff00; // Yellow highlight on hover
		this.hoveredObject = null;

		// Callbacks
		this.onChange = null;
	}

	_createGizmo() {
		// Position gizmo at corner, not center - offset by half target size
		// We'll update this offset when target is attached
		this.gizmoOffset = { x: 0, y: 0 };

		// X Arrow (red) - points right
		const xShaftGeom = new CylinderGeometry( this.arrowRadius, this.arrowRadius, this.arrowLength, 8 );
		xShaftGeom.rotateZ( -Math.PI / 2 );
		xShaftGeom.translate( this.arrowLength / 2, 0, 1 );
		const xShaftMat = new MeshBasicMaterial( { color: 0xff0000, depthTest: false } );
		this.xShaft = new Mesh( xShaftGeom, xShaftMat );
		this.xShaft.name = 'x';
		this.xShaft.renderOrder = 101;
		this.gizmo.add( this.xShaft );

		const xConeGeom = new ConeGeometry( this.coneRadius, this.coneHeight, 8 );
		xConeGeom.rotateZ( -Math.PI / 2 );
		xConeGeom.translate( this.arrowLength + this.coneHeight / 2, 0, 1 );
		const xConeMat = new MeshBasicMaterial( { color: 0xff0000, depthTest: false } );
		this.xCone = new Mesh( xConeGeom, xConeMat );
		this.xCone.name = 'x';
		this.xCone.renderOrder = 101;
		this.gizmo.add( this.xCone );

		// Y Arrow (green) - points up
		const yShaftGeom = new CylinderGeometry( this.arrowRadius, this.arrowRadius, this.arrowLength, 8 );
		yShaftGeom.translate( 0, this.arrowLength / 2, 1 );
		const yShaftMat = new MeshBasicMaterial( { color: 0x00ff00, depthTest: false } );
		this.yShaft = new Mesh( yShaftGeom, yShaftMat );
		this.yShaft.name = 'y';
		this.yShaft.renderOrder = 101;
		this.gizmo.add( this.yShaft );

		const yConeGeom = new ConeGeometry( this.coneRadius, this.coneHeight, 8 );
		yConeGeom.translate( 0, this.arrowLength + this.coneHeight / 2, 1 );
		const yConeMat = new MeshBasicMaterial( { color: 0x00ff00, depthTest: false } );
		this.yCone = new Mesh( yConeGeom, yConeMat );
		this.yCone.name = 'y';
		this.yCone.renderOrder = 101;
		this.gizmo.add( this.yCone );

		// Center box (blue) - for XY movement - at corner origin
		const centerGeom = new BoxGeometry( 12, 12, 2 );
		centerGeom.translate( 0, 0, 1 );
		const centerMat = new MeshBasicMaterial( { color: 0x0088ff, depthTest: false, transparent: true, opacity: 0.7 } );
		this.centerBox = new Mesh( centerGeom, centerMat );
		this.centerBox.name = 'xy';
		this.centerBox.renderOrder = 102;
		this.gizmo.add( this.centerBox );
	}

	_updateGizmoTransform() {
		if ( !this.target ) return;
		// Position gizmo at bottom-left corner of target
		const halfWidth = this.target.geometry?.parameters?.width / 2 || 0;
		const halfHeight = this.target.geometry?.parameters?.height / 2 || 0;
		this.gizmo.position.set(
			this.target.position.x - halfWidth,
			this.target.position.y - halfHeight,
			this.target.position.z + 1
		);
	}

	// Alias for compatibility
	_updateOutline() {
		this._updateGizmoTransform();
	}

	/**
	 * Attach gizmo to a target object
	 */
	attach( object ) {
		this.target = object;
		this.selected = false;
		this.gizmo.visible = false;
	}

	/**
	 * Detach gizmo from current target
	 */
	detach() {
		this.target = null;
		this.selected = false;
		this.gizmo.visible = false;
	}

	/**
	 * Select the target (shows gizmo)
	 */
	select() {
		if ( !this.target ) return;
		this.selected = true;
		this._updateGizmoTransform();
		this.gizmo.visible = true;
	}

	/**
	 * Deselect the target (hides gizmo)
	 */
	deselect() {
		this.selected = false;
		this.gizmo.visible = false;
	}

	_getMouseNDC( event ) {
		const rect = this.domElement.getBoundingClientRect();
		this.mouse.x = ( ( event.clientX - rect.left ) / rect.width ) * 2 - 1;
		this.mouse.y = -( ( event.clientY - rect.top ) / rect.height ) * 2 + 1;
	}

	_getPointerWorld( event ) {
		this._getMouseNDC( event );

		// For perspective camera, cast ray to Z plane of target
		if ( this.camera.isPerspectiveCamera ) {
			const raycaster = new Raycaster();
			raycaster.setFromCamera( this.mouse, this.camera );
			const targetZ = this.target ? this.target.position.z : 0;
			// Find intersection with Z plane
			const planeNormal = new Vector3( 0, 0, 1 );
			const planePoint = new Vector3( 0, 0, targetZ );
			const ray = raycaster.ray;
			const denom = planeNormal.dot( ray.direction );
			if ( Math.abs( denom ) > 0.0001 ) {
				const t = planePoint.clone().sub( ray.origin ).dot( planeNormal ) / denom;
				return ray.origin.clone().add( ray.direction.clone().multiplyScalar( t ) );
			}
		}

		// Orthographic camera - simple unproject
		const worldPos = new Vector3( this.mouse.x, this.mouse.y, 0 );
		worldPos.unproject( this.camera );
		return worldPos;
	}

	_onPointerDown( event ) {
		if ( !this.enabled || !this.target ) return;

		this._getMouseNDC( event );
		this.raycaster.setFromCamera( this.mouse, this.camera );

		// If selected, check for gizmo interaction first
		if ( this.selected ) {
			const gizmoHits = this.raycaster.intersectObjects( [ this.xShaft, this.xCone, this.yShaft, this.yCone, this.centerBox ], false );
			if ( gizmoHits.length > 0 ) {
				const hit = gizmoHits[ 0 ].object;
				this.dragMode = hit.name; // 'x', 'y', or 'xy'
				this.dragging = true;
				const worldPos = this._getPointerWorld( event );
				this.dragStart.set( worldPos.x, worldPos.y );
				this.startPos.copy( this.target.position );
				// Disable OrbitControls during drag
				if ( this.controls ) {
					this.controls.enabled = false;
				}
				event.stopPropagation();
				event.preventDefault();
				return;
			}
		}

		// Check if clicking on target
		const hits = this.raycaster.intersectObject( this.target, false );

		if ( hits.length > 0 ) {
			// Clicked on PDF - select it
			if ( !this.selected ) {
				this.select();
			}
			// Start XY drag
			this.dragMode = 'xy';
			this.dragging = true;
			const worldPos = this._getPointerWorld( event );
			this.dragStart.set( worldPos.x, worldPos.y );
			this.startPos.copy( this.target.position );
			// Disable OrbitControls during drag
			if ( this.controls ) {
				this.controls.enabled = false;
			}
			event.stopPropagation();
			event.preventDefault();
		} else {
			// Clicked elsewhere - deselect
			if ( this.selected ) {
				this.deselect();
			}
		}
	}

	_onPointerMove( event ) {
		// Handle hover highlighting when not dragging
		if ( !this.dragging && this.selected && this.target ) {
			this._getMouseNDC( event );
			this.raycaster.setFromCamera( this.mouse, this.camera );

			const gizmoHits = this.raycaster.intersectObjects( [ this.xShaft, this.xCone, this.yShaft, this.yCone, this.centerBox ], false );

			// Reset previous hover
			if ( this.hoveredObject ) {
				this._resetObjectColor( this.hoveredObject );
				this.hoveredObject = null;
				this.domElement.style.cursor = 'default';
			}

			if ( gizmoHits.length > 0 ) {
				const hit = gizmoHits[ 0 ].object;
				hit.material.color.setHex( this.hoverColor );
				this.hoveredObject = hit;
				this.domElement.style.cursor = 'grab';
			}
		}

		if ( !this.dragging || !this.target ) return;

		this.domElement.style.cursor = 'grabbing';

		const worldPos = this._getPointerWorld( event );
		const dx = worldPos.x - this.dragStart.x;
		const dy = worldPos.y - this.dragStart.y;

		switch ( this.dragMode ) {
			case 'x':
				this.target.position.x = this.startPos.x + dx;
				break;
			case 'y':
				this.target.position.y = this.startPos.y + dy;
				break;
			case 'xy':
				this.target.position.x = this.startPos.x + dx;
				this.target.position.y = this.startPos.y + dy;
				break;
		}

		this._updateGizmoTransform();

		if ( this.onChange ) {
			this.onChange( this.target );
		}
	}

	_resetObjectColor( obj ) {
		if ( obj.name === 'x' ) {
			obj.material.color.setHex( this.xColor );
		} else if ( obj.name === 'y' ) {
			obj.material.color.setHex( this.yColor );
		} else if ( obj.name === 'xy' ) {
			obj.material.color.setHex( this.xyColor );
		}
	}

	_onPointerUp() {
		this.dragging = false;
		this.dragMode = null;
		this.domElement.style.cursor = 'default';
		// Re-enable OrbitControls after drag
		if ( this.controls ) {
			this.controls.enabled = true;
		}
	}

	/**
	 * Update camera reference
	 */
	setCamera( camera ) {
		this.camera = camera;
	}

	/**
	 * Dispose of resources
	 */
	dispose() {
		this.domElement.removeEventListener( 'pointerdown', this._onPointerDown );
		this.domElement.removeEventListener( 'pointermove', this._onPointerMove );
		this.domElement.removeEventListener( 'pointerup', this._onPointerUp );

		this.gizmo.traverse( child => {
			if ( child.geometry ) child.geometry.dispose();
			if ( child.material ) child.material.dispose();
		} );

		this.scene.remove( this.gizmo );
	}

}
