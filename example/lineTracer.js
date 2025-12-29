import {
	BufferGeometry,
	BufferAttribute,
	Float32BufferAttribute,
	ShaderMaterial,
	Sphere,
	Vector2,
	Vector3,
	CustomBlending,
	MaxEquation,
	OneFactor,
	Mesh,
	InstancedBufferGeometry,
	InstancedBufferAttribute,
	DoubleSide,
	Points
} from 'three';

// Z offset to prevent z-fighting with extrusion face
const TRACE_Z_OFFSET = 0.01;

// Custom shader for point particles (used for main dot)
const particleVertexShader = `
attribute float alpha;
attribute float size;
varying float vAlpha;

void main() {
	vAlpha = alpha;
	vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
	gl_PointSize = size;
	gl_Position = projectionMatrix * mvPosition;
}
`;

const particleFragmentShader = `
uniform vec3 color;
varying float vAlpha;

void main() {
	// Discard invisible fragments
	if (vAlpha < 0.01) discard;

	// Create circular particle
	vec2 center = gl_PointCoord - vec2(0.5);
	float dist = length(center);
	if (dist > 0.5) discard;

	// Center is 100% opaque, soft edge fade at perimeter only
	float edgeFade = 1.0 - smoothstep(0.35, 0.5, dist);
	gl_FragColor = vec4(color, vAlpha * edgeFade);
}
`;

// Trail shader - instanced quads that stretch between consecutive positions
// Uses screen-space pixel width
const trailVertexShader = `
attribute vec3 instanceStart;
attribute vec3 instanceEnd;
attribute float instanceAlpha;
attribute float instanceWidthStart;
attribute float instanceWidthEnd;

varying float vAlpha;

uniform float lineWidth;    // Width in pixels
uniform vec2 resolution;    // Viewport size in pixels

void main() {
	vAlpha = instanceAlpha;

	// Get start and end in clip space
	vec4 startClip = projectionMatrix * modelViewMatrix * vec4(instanceStart, 1.0);
	vec4 endClip = projectionMatrix * modelViewMatrix * vec4(instanceEnd, 1.0);

	// Convert to NDC
	vec2 startNDC = startClip.xy / startClip.w;
	vec2 endNDC = endClip.xy / endClip.w;

	// Direction in screen space
	vec2 dir = endNDC - startNDC;
	float len = length(dir);

	if (len < 0.00001) {
		gl_Position = vec4(0.0, 0.0, -999.0, 1.0);
		return;
	}

	dir = normalize(dir);

	// Perpendicular in screen space (rotate 90 degrees)
	vec2 perp = vec2(-dir.y, dir.x);

	// Interpolate width along segment (position.x is 0 at start, 1 at end)
	float widthScale = mix(instanceWidthStart, instanceWidthEnd, position.x);

	// Convert pixel width to NDC width
	// NDC goes from -1 to 1, so 2 units = resolution pixels
	vec2 pixelToNDC = 2.0 / resolution;
	float ndcWidth = lineWidth * pixelToNDC.y * widthScale;

	// Interpolate position along segment
	vec4 posClip = mix(startClip, endClip, position.x);
	vec2 posNDC = posClip.xy / posClip.w;

	// Offset perpendicular by width (position.y is -0.5 or 0.5)
	posNDC += perp * position.y * ndcWidth;

	// Convert back to clip space
	gl_Position = vec4(posNDC * posClip.w, posClip.z, posClip.w);
}
`;

const trailFragmentShader = `
uniform vec3 color;
varying float vAlpha;

void main() {
	// Discard invisible fragments
	if (vAlpha < 0.01) discard;

	// Solid color, no gradient
	gl_FragColor = vec4(color, vAlpha);
}
`;

// Joint cap shader - circular points at each trail joint to cover gaps
const jointVertexShader = `
attribute float instanceAlpha;
attribute float instanceSize;
attribute vec3 instancePosition;

varying float vAlpha;

uniform float lineWidth;    // Width in pixels
uniform vec2 resolution;    // Viewport size in pixels

void main() {
	vAlpha = instanceAlpha;

	vec4 mvPosition = modelViewMatrix * vec4(instancePosition, 1.0);

	// Size in pixels, matching the line width
	gl_PointSize = lineWidth * instanceSize;
	gl_Position = projectionMatrix * mvPosition;
}
`;

const jointFragmentShader = `
uniform vec3 color;
varying float vAlpha;

void main() {
	// Discard invisible fragments
	if (vAlpha < 0.01) discard;

	// Create circular joint cap
	vec2 center = gl_PointCoord - vec2(0.5);
	float dist = length(center);
	if (dist > 0.5) discard;

	gl_FragColor = vec4(color, vAlpha);
}
`;

/**
 * Animated dot that traces along DXF lines with particle trail
 */
export class LineTracer {
	constructor( scene ) {
		this.scene = scene;
		this.paths = []; // Array of { points: Vector3[], isClosed: boolean }
		this.currentPathIndex = 0;
		this.currentPointIndex = 0;
		this.progress = 0; // 0-1 between current and next point
		this.speed = 20; // Units per second
		this.isRunning = false;

		// Trail configuration
		this.trailLength = 100; // Number of trail segments
		this.trailPositions = []; // Store recent positions
		this.trailFadeMs = 5000; // Milliseconds to fade out
		this.traceWidth = 10; // Width of trace dot in screen pixels
		this.segmentLength = 2.0; // Distance between trail points in mm
		this.distanceSinceLastSpawn = 0; // Track distance traveled
		this.lastSpawnPos = null; // Last position where we spawned a point
		this._closingPath = false; // Flag for tracking closed path completion
		this._justJumped = false;
		this.zOffset = 0; // Base Z offset for layering

		// Create trail using instanced geometry (line segments as quads)
		this.createTrailMesh();

		// Create main dot (bright center) - still uses Points
		const dotGeometry = new BufferGeometry();
		const dotPositions = new Float32Array( [ 0, 0, TRACE_Z_OFFSET ] );
		const dotAlphas = new Float32Array( [ 1.0 ] );
		const dotSizes = new Float32Array( [ 12 ] );

		dotGeometry.setAttribute( 'position', new Float32BufferAttribute( dotPositions, 3 ) );
		dotGeometry.setAttribute( 'alpha', new Float32BufferAttribute( dotAlphas, 1 ) );
		dotGeometry.setAttribute( 'size', new Float32BufferAttribute( dotSizes, 1 ) );
		dotGeometry.boundingSphere = new Sphere( new Vector3( 0, 0, 0 ), 100 );

		const dotMaterial = new ShaderMaterial( {
			uniforms: {
				color: { value: new Vector3( 1.0, 0.15, 0.1 ) } // Bright red head
			},
			vertexShader: particleVertexShader,
			fragmentShader: particleFragmentShader,
			transparent: true,
			depthTest: true,
			depthWrite: false,
			blending: CustomBlending,
			blendEquation: MaxEquation,
			blendSrc: OneFactor,
			blendDst: OneFactor
		} );

		this.dot = new Points( dotGeometry, dotMaterial );
		this.dot.renderOrder = 100;
		this.dot.visible = false;
		this.dot.frustumCulled = false;
		scene.add( this.dot );

		this.lastTime = 0;
	}

	createTrailMesh() {
		// Base quad geometry (unit quad from 0,0 to 1,1 with width centered)
		const baseGeometry = new BufferGeometry();
		// Quad: 4 vertices, 2 triangles
		// x: 0 to 1 (along line direction)
		// y: -0.5 to 0.5 (perpendicular width)
		const quadPositions = new Float32Array( [
			0, -0.5, 0,
			1, -0.5, 0,
			1, 0.5, 0,
			0, 0.5, 0
		] );
		const quadUvs = new Float32Array( [
			0, 0,
			1, 0,
			1, 1,
			0, 1
		] );
		const quadIndices = new Uint16Array( [ 0, 1, 2, 0, 2, 3 ] );

		baseGeometry.setAttribute( 'position', new Float32BufferAttribute( quadPositions, 3 ) );
		baseGeometry.setAttribute( 'uv', new Float32BufferAttribute( quadUvs, 2 ) );
		baseGeometry.setIndex( new BufferAttribute( quadIndices, 1 ) );

		// Create instanced geometry
		const trailGeometry = new InstancedBufferGeometry();
		trailGeometry.instanceCount = this.trailLength;

		// Copy base attributes
		trailGeometry.setAttribute( 'position', baseGeometry.getAttribute( 'position' ) );
		trailGeometry.setAttribute( 'uv', baseGeometry.getAttribute( 'uv' ) );
		trailGeometry.setIndex( baseGeometry.getIndex() );

		// Instance attributes: start position, end position, alpha, width at start/end
		const instanceStarts = new Float32Array( this.trailLength * 3 );
		const instanceEnds = new Float32Array( this.trailLength * 3 );
		const instanceAlphas = new Float32Array( this.trailLength );
		const instanceWidthStarts = new Float32Array( this.trailLength );
		const instanceWidthEnds = new Float32Array( this.trailLength );

		// Initialize all segments as invisible
		for ( let i = 0; i < this.trailLength; i++ ) {
			instanceStarts[ i * 3 ] = 0;
			instanceStarts[ i * 3 + 1 ] = 0;
			instanceStarts[ i * 3 + 2 ] = TRACE_Z_OFFSET;
			instanceEnds[ i * 3 ] = 0;
			instanceEnds[ i * 3 + 1 ] = 0;
			instanceEnds[ i * 3 + 2 ] = TRACE_Z_OFFSET;
			instanceAlphas[ i ] = 0;
			instanceWidthStarts[ i ] = 1;
			instanceWidthEnds[ i ] = 1;
		}

		trailGeometry.setAttribute( 'instanceStart', new InstancedBufferAttribute( instanceStarts, 3 ) );
		trailGeometry.setAttribute( 'instanceEnd', new InstancedBufferAttribute( instanceEnds, 3 ) );
		trailGeometry.setAttribute( 'instanceAlpha', new InstancedBufferAttribute( instanceAlphas, 1 ) );
		trailGeometry.setAttribute( 'instanceWidthStart', new InstancedBufferAttribute( instanceWidthStarts, 1 ) );
		trailGeometry.setAttribute( 'instanceWidthEnd', new InstancedBufferAttribute( instanceWidthEnds, 1 ) );

		trailGeometry.boundingSphere = new Sphere( new Vector3( 0, 0, 0 ), 100000 );

		const trailMaterial = new ShaderMaterial( {
			uniforms: {
				color: { value: new Vector3( 1.0, 0.2, 0.1 ) }, // Red-orange laser color
				lineWidth: { value: this.traceWidth },
				resolution: { value: new Vector2( window.innerWidth, window.innerHeight ) }
			},
			vertexShader: trailVertexShader,
			fragmentShader: trailFragmentShader,
			transparent: true,
			depthTest: true,
			depthWrite: false,
			blending: CustomBlending,
			blendEquation: MaxEquation,
			blendSrc: OneFactor,
			blendDst: OneFactor,
			side: DoubleSide
		} );

		this.trail = new Mesh( trailGeometry, trailMaterial );
		this.trail.renderOrder = 99;
		this.trail.visible = false;
		this.trail.frustumCulled = false;
		this.scene.add( this.trail );

		// Create joint caps - circular points at each trail joint to cover gaps
		this.createJointCaps();
	}

	createJointCaps() {
		// Use Points with instanced positions for joint caps
		const jointGeometry = new BufferGeometry();

		// Single point vertex
		const pointPosition = new Float32Array( [ 0, 0, 0 ] );
		jointGeometry.setAttribute( 'position', new Float32BufferAttribute( pointPosition, 3 ) );

		// Create instanced geometry for joint caps (one per trail position)
		const jointInstancedGeometry = new InstancedBufferGeometry();
		jointInstancedGeometry.instanceCount = this.trailLength + 1;
		jointInstancedGeometry.setAttribute( 'position', jointGeometry.getAttribute( 'position' ) );

		// Instance attributes: position, alpha, size
		const jointPositions = new Float32Array( ( this.trailLength + 1 ) * 3 );
		const jointAlphas = new Float32Array( this.trailLength + 1 );
		const jointSizes = new Float32Array( this.trailLength + 1 );

		// Initialize all joints as invisible
		for ( let i = 0; i <= this.trailLength; i++ ) {
			jointPositions[ i * 3 ] = 0;
			jointPositions[ i * 3 + 1 ] = 0;
			jointPositions[ i * 3 + 2 ] = TRACE_Z_OFFSET;
			jointAlphas[ i ] = 0;
			jointSizes[ i ] = 1;
		}

		jointInstancedGeometry.setAttribute( 'instancePosition', new InstancedBufferAttribute( jointPositions, 3 ) );
		jointInstancedGeometry.setAttribute( 'instanceAlpha', new InstancedBufferAttribute( jointAlphas, 1 ) );
		jointInstancedGeometry.setAttribute( 'instanceSize', new InstancedBufferAttribute( jointSizes, 1 ) );

		jointInstancedGeometry.boundingSphere = new Sphere( new Vector3( 0, 0, 0 ), 100000 );

		const jointMaterial = new ShaderMaterial( {
			uniforms: {
				color: { value: new Vector3( 1.0, 0.2, 0.1 ) }, // Match trail color
				lineWidth: { value: this.traceWidth },
				resolution: { value: new Vector2( window.innerWidth, window.innerHeight ) }
			},
			vertexShader: jointVertexShader,
			fragmentShader: jointFragmentShader,
			transparent: true,
			depthTest: true,
			depthWrite: false,
			blending: CustomBlending,
			blendEquation: MaxEquation,
			blendSrc: OneFactor,
			blendDst: OneFactor
		} );

		this.jointCaps = new Points( jointInstancedGeometry, jointMaterial );
		this.jointCaps.renderOrder = 99; // Same as trail
		this.jointCaps.visible = false;
		this.jointCaps.frustumCulled = false;
		this.scene.add( this.jointCaps );
	}

	/**
	 * Update resolution uniform for screen-space line width
	 */
	setResolution( width, height ) {
		if ( this.trail && this.trail.material.uniforms.resolution ) {
			this.trail.material.uniforms.resolution.value.set( width, height );
		}
		if ( this.jointCaps && this.jointCaps.material.uniforms.resolution ) {
			this.jointCaps.material.uniforms.resolution.value.set( width, height );
		}
	}

	/**
	 * Extract paths from DXF group
	 * @param {Array} outerPoints - Outer boundary points from validation
	 * @param {Array} holePoints - Array of hole point arrays from validation
	 * @param {number} unitScale - Scale factor to convert DXF units to mm (default 1)
	 */
	setPaths( outerPoints, holePoints = [], unitScale = 1 ) {
		this.paths = [];
		this.unitScale = unitScale;

		// Add outer path (at z=0, coplanar with DXF), scaled to mm
		if ( outerPoints && outerPoints.length > 0 ) {
			const points = outerPoints.map( p => new Vector3( p.x * unitScale, p.y * unitScale, 0 ) );
			this.paths.push( { points, isClosed: true } );
		}

		// Add hole paths, scaled to mm
		for ( const hole of holePoints ) {
			if ( hole && hole.length > 0 ) {
				const points = hole.map( p => new Vector3( p.x * unitScale, p.y * unitScale, 0 ) );
				this.paths.push( { points, isClosed: true } );
			}
		}

		this.reset();
	}

	reset() {
		this.currentPathIndex = 0;
		this.currentPointIndex = 0;
		this.progress = 0;
		this.trailPositions = [];
		this.distanceSinceLastSpawn = 0;
		this.lastSpawnPos = null;
		this._closingPath = false;

		// Clear trail segment alphas
		const alphas = this.trail.geometry.attributes.instanceAlpha;
		for ( let i = 0; i < this.trailLength; i++ ) {
			alphas.array[ i ] = 0;
		}
		alphas.needsUpdate = true;

		// Clear joint cap alphas
		const jointAlphas = this.jointCaps.geometry.attributes.instanceAlpha;
		for ( let i = 0; i <= this.trailLength; i++ ) {
			jointAlphas.array[ i ] = 0;
		}
		jointAlphas.needsUpdate = true;

		this.updateDotPosition();
	}

	start() {
		if ( this.paths.length === 0 ) return;

		this.isRunning = true;
		this.dot.visible = true;
		this.trail.visible = true;
		this.jointCaps.visible = true;
		this.lastTime = performance.now();
		this.reset();
	}

	stop() {
		this.isRunning = false;
		this.dot.visible = false;
		this.trail.visible = false;
		this.jointCaps.visible = false;
	}

	getCurrentPosition() {
		if ( this.paths.length === 0 ) return null;

		const path = this.paths[ this.currentPathIndex ];
		if ( !path || path.points.length < 2 ) return null;

		const currentPoint = path.points[ this.currentPointIndex ];
		const nextIndex = ( this.currentPointIndex + 1 ) % path.points.length;
		const nextPoint = path.points[ nextIndex ];

		if ( !currentPoint || !nextPoint ) return null;

		return new Vector3().lerpVectors( currentPoint, nextPoint, this.progress );
	}

	updateDotPosition() {
		const pos = this.getCurrentPosition();
		if ( !pos || isNaN( pos.x ) || isNaN( pos.y ) || isNaN( pos.z ) ) {
			// Hide dot when no valid position
			this.dot.visible = false;
			return;
		}

		// Show dot and update position
		if ( this.isRunning ) {
			this.dot.visible = true;
		}

		// Update main dot position with Z offset to avoid z-fighting
		const positions = this.dot.geometry.attributes.position;
		positions.setXYZ( 0, pos.x, pos.y, pos.z + TRACE_Z_OFFSET + this.zOffset );
		positions.needsUpdate = true;

		// Update dot size - gl_PointSize is in pixels, traceWidth is in pixels
		const sizes = this.dot.geometry.attributes.size;
		sizes.array[ 0 ] = this.traceWidth;
		sizes.needsUpdate = true;
	}

	/**
	 * Force spawn a trail point at a specific position (used for path vertices)
	 */
	spawnTrailPoint( pos, isJump = false ) {
		if ( !pos || isNaN( pos.x ) ) return;

		this.lastSpawnPos = pos.clone();
		this.trailPositions.unshift( {
			pos: pos.clone(),
			age: 0,
			isJump: isJump
		} );

		// Limit trail positions
		if ( this.trailPositions.length > this.trailLength + 1 ) {
			this.trailPositions.pop();
		}
	}

	updateTrail( delta ) {
		const pos = this.getCurrentPosition();
		if ( !pos || isNaN( pos.x ) ) return;

		const fadeSeconds = this.trailFadeMs / 1000;

		// Update lineWidth uniform in case it changed
		this.trail.material.uniforms.lineWidth.value = this.traceWidth;

		// Distance-based spawning (not affected by speed)
		if ( this.lastSpawnPos === null ) {
			// First point
			this.spawnTrailPoint( pos, true ); // Treat first point as jump to avoid artifact
		} else {
			const dist = pos.distanceTo( this.lastSpawnPos );
			if ( dist >= this.segmentLength || this._justJumped ) {
				// Spawn new point
				this.spawnTrailPoint( pos, this._justJumped );
				this._justJumped = false;
			}
		}

		// Update trail segments - each segment connects consecutive positions
		const starts = this.trail.geometry.attributes.instanceStart;
		const ends = this.trail.geometry.attributes.instanceEnd;
		const alphas = this.trail.geometry.attributes.instanceAlpha;
		const widthStarts = this.trail.geometry.attributes.instanceWidthStart;
		const widthEnds = this.trail.geometry.attributes.instanceWidthEnd;

		// Age all positions
		for ( const particle of this.trailPositions ) {
			particle.age += delta;
		}

		// Create segments between consecutive positions
		// Segment 0 is special: connects current head position to most recent spawned point
		for ( let i = 0; i < this.trailLength; i++ ) {
			if ( i === 0 && this.trailPositions.length > 0 ) {
				// Live segment from current position to first spawned point
				// Hide if the first spawned point was a jump
				if ( this.trailPositions[ 0 ].isJump ) {
					alphas.array[ i ] = 0;
				} else {
					const endPos = this.trailPositions[ 0 ];

					starts.setXYZ( i, pos.x, pos.y, pos.z + TRACE_Z_OFFSET + this.zOffset );
					ends.setXYZ( i, endPos.pos.x, endPos.pos.y, endPos.pos.z + TRACE_Z_OFFSET + this.zOffset );

					// Head is always full brightness/width
					const endLife = Math.max( 0, 1 - ( endPos.age / fadeSeconds ) );
					alphas.array[ i ] = 0.9;
					widthStarts.array[ i ] = 1;
					widthEnds.array[ i ] = endLife;
				}
			} else if ( i > 0 && i < this.trailPositions.length ) {
				// Regular segments connect spawned positions
				const startPos = this.trailPositions[ i - 1 ];
				const endPos = this.trailPositions[ i ];

				// If the "start" of the segment (which is index i-1, newer) is a jump,
				// it means we jumped TO i-1 FROM i.
				// Wait. Order is [Newest, ..., Oldest].
				// i-1 is newer than i.
				// Segment connects i-1 (New) to i (Old).
				// This represents the path traversed from i to i-1.
				// If i-1 is a jump point, it means we jumped TO i-1.
				// So the segment entering i-1 (from i) is the jump.
				// So if startPos.isJump is true, hide this segment.

				if ( startPos.isJump ) {
					alphas.array[ i ] = 0;
				} else {
					starts.setXYZ( i, startPos.pos.x, startPos.pos.y, startPos.pos.z + TRACE_Z_OFFSET + this.zOffset );
					ends.setXYZ( i, endPos.pos.x, endPos.pos.y, endPos.pos.z + TRACE_Z_OFFSET + this.zOffset );

					// Life ratio for start and end points (newer = higher ratio)
					const startLife = Math.max( 0, 1 - ( startPos.age / fadeSeconds ) );
					const endLife = Math.max( 0, 1 - ( endPos.age / fadeSeconds ) );

					// Alpha based on older point's age (use end point which is older)
					alphas.array[ i ] = endLife * 0.9;

					// Width shrinks same as opacity (1 at head, 0 at tail)
					widthStarts.array[ i ] = startLife;
					widthEnds.array[ i ] = endLife;
				}
			} else {
				// No segment - hide it
				alphas.array[ i ] = 0;
			}
		}

		starts.needsUpdate = true;
		ends.needsUpdate = true;
		alphas.needsUpdate = true;
		widthStarts.needsUpdate = true;
		widthEnds.needsUpdate = true;

		// Update joint caps - circular points at each trail position to cover gaps
		this.jointCaps.material.uniforms.lineWidth.value = this.traceWidth;
		const jointPositions = this.jointCaps.geometry.attributes.instancePosition;
		const jointAlphas = this.jointCaps.geometry.attributes.instanceAlpha;
		const jointSizes = this.jointCaps.geometry.attributes.instanceSize;

		// Joint at each trail position
		for ( let i = 0; i <= this.trailLength; i++ ) {
			if ( i < this.trailPositions.length ) {
				const trailPos = this.trailPositions[ i ];
				jointPositions.setXYZ( i, trailPos.pos.x, trailPos.pos.y, trailPos.pos.z + TRACE_Z_OFFSET + this.zOffset );

				const life = Math.max( 0, 1 - ( trailPos.age / fadeSeconds ) );
				jointAlphas.array[ i ] = life * 0.9;
				jointSizes.array[ i ] = life; // Size matches width scaling
			} else {
				jointAlphas.array[ i ] = 0;
			}
		}

		jointPositions.needsUpdate = true;
		jointAlphas.needsUpdate = true;
		jointSizes.needsUpdate = true;

		// Remove dead positions
		this.trailPositions = this.trailPositions.filter( p => p.age < fadeSeconds );
	}

	update() {
		if ( !this.isRunning || this.paths.length === 0 ) return;

		const now = performance.now();
		const delta = ( now - this.lastTime ) / 1000; // Convert to seconds
		this.lastTime = now;

		const path = this.paths[ this.currentPathIndex ];
		if ( !path || path.points.length < 2 ) {
			this.advanceToNextPath();
			return;
		}

		// Calculate distance to move
		const currentPoint = path.points[ this.currentPointIndex ];
		const nextIndex = ( this.currentPointIndex + 1 ) % path.points.length;
		const nextPoint = path.points[ nextIndex ];
		const segmentLength = currentPoint.distanceTo( nextPoint );

		if ( segmentLength === 0 ) {
			this.advanceToNextPoint();
			return;
		}

		// Move along segment
		const moveDistance = this.speed * delta;
		const moveProgress = moveDistance / segmentLength;
		this.progress += moveProgress;

		// Check if we've reached the next point
		while ( this.progress >= 1 ) {
			this.progress -= 1;

			// Spawn trail point at this vertex for proper corner following
			const vertexPoint = path.points[ ( this.currentPointIndex + 1 ) % path.points.length ];
			if ( vertexPoint ) {
				this.spawnTrailPoint( vertexPoint.clone() );
			}

			if ( !this.advanceToNextPoint() ) {
				break; // Moved to next path
			}

			// Recalculate segment for remaining progress
			const newPath = this.paths[ this.currentPathIndex ];
			const newCurrent = newPath.points[ this.currentPointIndex ];
			const newNextIdx = ( this.currentPointIndex + 1 ) % newPath.points.length;
			const newNext = newPath.points[ newNextIdx ];
			const newLength = newCurrent.distanceTo( newNext );

			if ( newLength > 0 ) {
				// Scale progress to new segment
				this.progress = this.progress * segmentLength / newLength;
			}
		}

		this.updateDotPosition();
		this.updateTrail( delta );
	}

	advanceToNextPoint() {
		const path = this.paths[ this.currentPathIndex ];
		this.currentPointIndex++;

		// Check if we've completed the path
		if ( this.currentPointIndex >= path.points.length ) {
			if ( path.isClosed ) {
				// For closed paths, wrap to index 0 to draw the closing segment
				this.currentPointIndex = 0;
				// Mark that we've completed the loop - next time we hit index 0, we move to next path
				if ( !this._closingPath ) {
					this._closingPath = true;
					return true; // Continue on this path to draw closing segment
				}
			}
			// Move to next path
			this._closingPath = false;
			this.advanceToNextPath();
			return false;
		}

		// If we're back at start of a closed path after completing loop, move to next path
		if ( path.isClosed && this.currentPointIndex === 1 && this._closingPath ) {
			this._closingPath = false;
			this.advanceToNextPath();
			return false;
		}

		return true;
	}

	advanceToNextPath() {
		this.currentPathIndex++;
		this.currentPointIndex = 0;
		this.progress = 0;
		this._justJumped = true; // Mark discontinuity

		// Check if we've completed all paths
		if ( this.currentPathIndex >= this.paths.length ) {
			// Loop back to start
			this.currentPathIndex = 0;
		}

		this.updateDotPosition();
	}

	dispose() {
		this.scene.remove( this.dot );
		this.scene.remove( this.trail );
		this.scene.remove( this.jointCaps );
		this.dot.geometry.dispose();
		this.dot.material.dispose();
		this.trail.geometry.dispose();
		this.trail.material.dispose();
		this.jointCaps.geometry.dispose();
		this.jointCaps.material.dispose();
	}
}
