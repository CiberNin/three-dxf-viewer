import {
	BufferGeometry,
	Float32BufferAttribute,
	Points,
	ShaderMaterial,
	Sphere,
	Vector3,
	AdditiveBlending
} from 'three';

// Custom shader for particles with per-particle opacity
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
	// Create circular particle
	vec2 center = gl_PointCoord - vec2(0.5);
	float dist = length(center);
	if (dist > 0.5) discard;

	// Soft edge
	float alpha = vAlpha * (1.0 - smoothstep(0.3, 0.5, dist));
	gl_FragColor = vec4(color, alpha);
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
		this.speed = 200; // Units per second
		this.isRunning = false;

		// Trail configuration
		this.trailLength = 50; // Number of trail particles
		this.trailPositions = []; // Store recent positions
		this.trailLifetime = 0.5; // Seconds for trail to fade out

		// Create trail particles with custom shader
		const trailGeometry = new BufferGeometry();
		const positions = new Float32Array( this.trailLength * 3 );
		const alphas = new Float32Array( this.trailLength );
		const sizes = new Float32Array( this.trailLength );

		// Initialize all at origin with zero alpha
		for ( let i = 0; i < this.trailLength; i++ ) {
			positions[ i * 3 ] = 0;
			positions[ i * 3 + 1 ] = 0;
			positions[ i * 3 + 2 ] = 0;
			alphas[ i ] = 0;
			sizes[ i ] = 10;
		}

		trailGeometry.setAttribute( 'position', new Float32BufferAttribute( positions, 3 ) );
		trailGeometry.setAttribute( 'alpha', new Float32BufferAttribute( alphas, 1 ) );
		trailGeometry.setAttribute( 'size', new Float32BufferAttribute( sizes, 1 ) );
		trailGeometry.boundingSphere = new Sphere( new Vector3( 0, 0, 0 ), 100000 );

		const trailMaterial = new ShaderMaterial( {
			uniforms: {
				color: { value: new Vector3( 1.0, 0.2, 0.1 ) } // Red-orange laser color
			},
			vertexShader: particleVertexShader,
			fragmentShader: particleFragmentShader,
			transparent: true,
			depthTest: true,
			depthWrite: false,
			blending: AdditiveBlending
		} );

		this.trail = new Points( trailGeometry, trailMaterial );
		this.trail.renderOrder = 99;
		this.trail.visible = false;
		this.trail.frustumCulled = false;
		scene.add( this.trail );

		// Create main dot (bright center)
		const dotGeometry = new BufferGeometry();
		const dotPositions = new Float32Array( [ 0, 0, 0 ] );
		const dotAlphas = new Float32Array( [ 1.0 ] );
		const dotSizes = new Float32Array( [ 12 ] );

		dotGeometry.setAttribute( 'position', new Float32BufferAttribute( dotPositions, 3 ) );
		dotGeometry.setAttribute( 'alpha', new Float32BufferAttribute( dotAlphas, 1 ) );
		dotGeometry.setAttribute( 'size', new Float32BufferAttribute( dotSizes, 1 ) );
		dotGeometry.boundingSphere = new Sphere( new Vector3( 0, 0, 0 ), 100 );

		const dotMaterial = new ShaderMaterial( {
			uniforms: {
				color: { value: new Vector3( 1.0, 0.4, 0.3 ) } // Brighter center
			},
			vertexShader: particleVertexShader,
			fragmentShader: particleFragmentShader,
			transparent: true,
			depthTest: true,
			depthWrite: false,
			blending: AdditiveBlending
		} );

		this.dot = new Points( dotGeometry, dotMaterial );
		this.dot.renderOrder = 100;
		this.dot.visible = false;
		this.dot.frustumCulled = false;
		scene.add( this.dot );

		this.lastTime = 0;
		this.trailTimer = 0;
		this.trailSpawnInterval = 0.01; // Spawn new trail particle every 10ms
	}

	/**
	 * Extract paths from DXF group
	 * @param {Array} outerPoints - Outer boundary points from validation
	 * @param {Array} holePoints - Array of hole point arrays from validation
	 */
	setPaths( outerPoints, holePoints = [] ) {
		this.paths = [];

		// Add outer path (at z=0, coplanar with DXF)
		if ( outerPoints && outerPoints.length > 0 ) {
			const points = outerPoints.map( p => new Vector3( p.x, p.y, 0 ) );
			this.paths.push( { points, isClosed: true } );
		}

		// Add hole paths
		for ( const hole of holePoints ) {
			if ( hole && hole.length > 0 ) {
				const points = hole.map( p => new Vector3( p.x, p.y, 0 ) );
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
		this.trailTimer = 0;

		// Clear trail alphas
		const alphas = this.trail.geometry.attributes.alpha;
		for ( let i = 0; i < this.trailLength; i++ ) {
			alphas.array[ i ] = 0;
		}
		alphas.needsUpdate = true;

		this.updateDotPosition();
	}

	start() {
		if ( this.paths.length === 0 ) return;

		this.isRunning = true;
		this.dot.visible = true;
		this.trail.visible = true;
		this.lastTime = performance.now();
		this.reset();
	}

	stop() {
		this.isRunning = false;
		this.dot.visible = false;
		this.trail.visible = false;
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
		if ( !pos || isNaN( pos.x ) || isNaN( pos.y ) || isNaN( pos.z ) ) return;

		// Update main dot position
		const positions = this.dot.geometry.attributes.position;
		positions.setXYZ( 0, pos.x, pos.y, pos.z );
		positions.needsUpdate = true;
	}

	updateTrail( delta ) {
		this.trailTimer += delta;

		// Scale spawn interval with speed - faster speed = more particles
		// Base rate of 0.01s at speed=10, scales inversely with speed
		const baseSpeed = 10;
		const dynamicInterval = this.trailSpawnInterval * ( baseSpeed / Math.max( this.speed, 0.1 ) );

		// Spawn new trail particles at intervals
		if ( this.trailTimer >= dynamicInterval ) {
			this.trailTimer = 0;

			const pos = this.getCurrentPosition();
			if ( pos && !isNaN( pos.x ) ) {
				// Add new position with timestamp
				this.trailPositions.unshift( {
					pos: pos.clone(),
					age: 0
				} );

				// Limit trail length
				if ( this.trailPositions.length > this.trailLength ) {
					this.trailPositions.pop();
				}
			}
		}

		// Update trail particle ages and positions
		const positions = this.trail.geometry.attributes.position;
		const alphas = this.trail.geometry.attributes.alpha;
		const sizes = this.trail.geometry.attributes.size;

		for ( let i = 0; i < this.trailLength; i++ ) {
			if ( i < this.trailPositions.length ) {
				const particle = this.trailPositions[ i ];
				particle.age += delta;

				positions.setXYZ( i, particle.pos.x, particle.pos.y, particle.pos.z );

				// Fade out based on age
				const lifeRatio = 1 - ( particle.age / this.trailLifetime );
				alphas.array[ i ] = Math.max( 0, lifeRatio * 0.8 );

				// Size decreases as it fades
				sizes.array[ i ] = 8 + lifeRatio * 4;
			} else {
				alphas.array[ i ] = 0;
			}
		}

		positions.needsUpdate = true;
		alphas.needsUpdate = true;
		sizes.needsUpdate = true;

		// Remove dead particles
		this.trailPositions = this.trailPositions.filter( p => p.age < this.trailLifetime );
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
			// For closed paths, we need to go back to first point
			if ( path.isClosed ) {
				this.currentPointIndex = 0;
			}
			this.advanceToNextPath();
			return false;
		}

		return true;
	}

	advanceToNextPath() {
		this.currentPathIndex++;
		this.currentPointIndex = 0;
		this.progress = 0;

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
		this.dot.geometry.dispose();
		this.dot.material.dispose();
		this.trail.geometry.dispose();
		this.trail.material.dispose();
	}
}
