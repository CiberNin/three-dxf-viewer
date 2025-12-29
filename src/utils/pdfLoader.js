import * as pdfjsLib from 'pdfjs-dist';
import { CanvasTexture, DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three';

// Set the worker source
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
	'pdfjs-dist/build/pdf.worker.min.mjs',
	import.meta.url
).toString();

/**
 * PDFLoader - Loads a PDF and renders it as a Three.js mesh with a canvas texture
 */
export class PDFLoader {

	constructor() {
		this.pdfDoc = null;
		this.canvas = null;
		this.texture = null;
		this.mesh = null;
		this.pageNum = 1;
		this.scale = 2; // Render scale for quality (higher = sharper)

		// PDF physical dimensions in points (72 points = 1 inch)
		this.widthPt = 0;
		this.heightPt = 0;

		// World dimensions (in mm, matching DXF units)
		this.widthMm = 0;
		this.heightMm = 0;
	}

	/**
	 * Load a PDF from a File object or ArrayBuffer
	 * @param {File|ArrayBuffer} source - PDF file or arraybuffer
	 * @returns {Promise<Mesh>} - Three.js mesh with PDF texture
	 */
	async load( source ) {
		let data;
		if ( source instanceof File ) {
			data = await source.arrayBuffer();
		} else {
			data = source;
		}

		// Load PDF document
		this.pdfDoc = await pdfjsLib.getDocument( { data } ).promise;

		// Get first page
		const page = await this.pdfDoc.getPage( this.pageNum );

		// Get viewport at scale
		const viewport = page.getViewport( { scale: this.scale } );

		// Store physical dimensions (in points, 72pt = 1 inch)
		const baseViewport = page.getViewport( { scale: 1 } );
		this.widthPt = baseViewport.width;
		this.heightPt = baseViewport.height;

		// Convert to mm (1 inch = 25.4mm, 72pt = 1 inch)
		this.widthMm = ( this.widthPt / 72 ) * 25.4;
		this.heightMm = ( this.heightPt / 72 ) * 25.4;

		// Create canvas for rendering
		this.canvas = document.createElement( 'canvas' );
		this.canvas.width = viewport.width;
		this.canvas.height = viewport.height;

		const ctx = this.canvas.getContext( '2d' );

		// Transparent background - don't fill anything
		ctx.clearRect( 0, 0, this.canvas.width, this.canvas.height );

		// Render PDF page to canvas with transparent background
		await page.render( {
			canvasContext: ctx,
			viewport: viewport,
			background: 'rgba(0,0,0,0)'
		} ).promise;

		// Create Three.js texture from canvas
		this.texture = new CanvasTexture( this.canvas );
		this.texture.needsUpdate = true;

		// Create plane geometry with PDF dimensions (in mm for world units)
		const geometry = new PlaneGeometry( this.widthMm, this.heightMm );

		// Create material with the PDF texture
		const material = new MeshBasicMaterial( {
			map: this.texture,
			side: DoubleSide,
			transparent: true,
			depthTest: true,
			depthWrite: true
		} );

		// Create mesh
		this.mesh = new Mesh( geometry, material );
		this.mesh.name = 'pdf-overlay';
		this.mesh.userData.isPDF = true;
		this.mesh.userData.loader = this;

		return this.mesh;
	}

	/**
	 * Update the mesh position
	 * @param {number} x - X position in world units
	 * @param {number} y - Y position in world units
	 */
	setPosition( x, y ) {
		if ( this.mesh ) {
			this.mesh.position.set( x, y, this.mesh.position.z );
		}
	}

	/**
	 * Update the mesh Z position (layer)
	 * @param {number} z - Z position in world units
	 */
	setZ( z ) {
		if ( this.mesh ) {
			this.mesh.position.z = z;
		}
	}

	/**
	 * Set scale uniformly
	 * @param {number} scale - Scale factor
	 */
	setScale( scale ) {
		if ( this.mesh ) {
			this.mesh.scale.set( scale, scale, 1 );
		}
	}

	/**
	 * Set rotation around Z axis
	 * @param {number} angle - Rotation in degrees
	 */
	setRotation( angle ) {
		if ( this.mesh ) {
			this.mesh.rotation.z = angle * Math.PI / 180;
		}
	}

	/**
	 * Get the bounding box dimensions in world units
	 * @returns {{width: number, height: number}}
	 */
	getDimensions() {
		return {
			width: this.widthMm,
			height: this.heightMm
		};
	}

	/**
	 * Dispose of resources
	 */
	dispose() {
		if ( this.mesh ) {
			this.mesh.geometry.dispose();
			this.mesh.material.dispose();
		}
		if ( this.texture ) {
			this.texture.dispose();
		}
		if ( this.pdfDoc ) {
			this.pdfDoc.destroy();
		}
		this.canvas = null;
	}

}
