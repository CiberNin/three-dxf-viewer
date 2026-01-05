import { Group, Vector3 } from 'three';
import { UNITS } from './entities/baseEntity/eUnit';
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader';

import { TextEntity } from './entities/textEntity.js';
import { DimensionEntity } from './entities/dimensionEntity.js';
import { LineEntity } from './entities/lineEntity.js';
import { InsertEntity } from './entities/insertEntity.js';
import { CircleEntity } from './entities/circleEntity';
import { SplineEntity } from './entities/splineEntity';
import { SolidEntity } from './entities/solidEntity';
import { HatchEntity } from './entities/hatchEntity';
import { Ole2FrameEntity } from './entities/ole2frameEntity.js';

import Helper from 'dxf/src/Helper';
import { Properties } from './entities/baseEntity/properties';
import { LayerHelper } from './entities/baseEntity/layerHelper.js';
import { ColorHelper } from './entities/baseEntity/colorHelper.js';
import { EventEmitter } from './tools/eventEmitter.js';

import { GeometryModel, DxfModelAdapter, ModelRenderer, ModelExporter } from './core/index.js';

/**
 * @class DXFViewer
 * @classdesc Main class to create the dxf viewer object. 
 * This object will parse the dxf using skymakerolof's [dxf library](https://github.com/skymakerolof/dxf) and create a three.js object. 
 * [DXF FORMAT DOCUMENTATION](https://documentation.help/AutoCAD-DXF/WS1a9193826455f5ff18cb41610ec0a2e719-79f8.htm)
 * triggers 'error' and 'log' events
 */
export class DXFViewer extends EventEmitter{
	
	constructor() {
		super();

		this._cache = new Map();
		this.useCache = false;

		this.colorHelper = new ColorHelper();
		this.LayerHelper = new LayerHelper();

		/** @type {GeometryModel|null} Single source of truth for geometry */
		this.model = null;
	}    

	/**
	 * Returns a Three.js object with the dxf data. Calls to getFromPath method internally
	 * @param file {File} dxf file to load.
	 * @param fontPath {string} path to the font file.
     * @return {THREE.Group} object with the dxf data
	*/
	async getFromFile( file, fontPath ) {
		let path = URL.createObjectURL( file );

		return await this.getFromPath( path, fontPath );
	}

	/**
	 * Returns a Three.js object from raw DXF text content.
	 * @param text {string} Raw DXF file content as text.
	 * @param fontPath {string} path to the font file.
	 * @return {THREE.Group} object with the dxf data
	 */
	async getFromText( text, fontPath ) {

		await this._loadFont( fontPath );

		if ( !this._font ) return null;

		//parse data
		await this.trigger( 'progress', 'Parsing file ...' );
		let parser = new Helper( text );
		let data = parser.parse();

		await this.trigger( 'progress', 'Drawing file ...' );

		//save it
		this.lastDXF = data;

		//clear memory
		parser._parsed = null;
		parser = null;

		//parse layers
		this.lastDXF.tables.layers = this.LayerHelper.parse( this.lastDXF.tables.layers );

		//export layers
		this.layers = this.lastDXF.tables.layers;

		//export global unit
		this.unit = this.lastDXF.header ? this.lastDXF.header.insUnits : 0;
		this.unitName = UNITS[ this.unit ] ? UNITS[ this.unit ] : 'no unit';

		// Build geometry model (single source of truth)
		await this.trigger( 'progress', 'Building model ...' );
		this.model = DxfModelAdapter.toModel( data, { layerColors: this.layers } );

		return this._drawDXF( data );
	}

	/**
	 * Returns a Three.js object with the dxf data.
	 * @param path path to a dxf file to load. Type: String
	 * @param fontPath path to the font file. Type: string
     * @return THREE.Group object with the dxf data
	*/
	async getFromPath( path, fontPath ) {

		await this._loadFont( fontPath );

		if( !this._font ) return null;

		let cached = this._fromCache( path );
			
		//from cache
		if( cached ) {
			return this._drawDXF( cached.data ? cached.data : cached );
		}
			
		//load file
		await this.trigger( 'progress', 'Fetching file ...' );
		let rawdata = await fetch( path );
		if( rawdata.status !== 200 ) return null;            
		let file = await rawdata.text();

		//parse data
		await this.trigger( 'progress', 'Parsing file ...' );
		let parser = new Helper( file ); 
		let data = parser.parse();

		await this.trigger( 'progress', 'Drawing file ...' );
		
		//save it
		this.lastDXF = data;

		//clear memory
		parser._parsed = null;
		parser = null;
		rawdata = null;
		file = null;
		
		//parse layers
		this.lastDXF.tables.layers = this.LayerHelper.parse( this.lastDXF.tables.layers );

		//export layers
		this.layers = this.lastDXF.tables.layers;

		//export global unit
		this.unit = this.lastDXF.header ? this.lastDXF.header.insUnits : 0;
		this.unitName = UNITS[ this.unit ] ? UNITS[ this.unit ] : 'no unit';

		// Build geometry model (single source of truth)
		await this.trigger( 'progress', 'Building model ...' );
		this.model = DxfModelAdapter.toModel( this.lastDXF, { layerColors: this.layers } );

		//return draw
		const draw = await this._drawDXF( this.lastDXF );
		return draw;
	}

	async _drawDXF( data ) {
		let group = new Group();
		group.name = 'DXFViewer';
		
		//Change to false if we intent to modify the geometries. Otherwise the cached geometry will be modified too.
		if( !this.useCache ) Properties.cache = false;

		//initialize
		let lines = new LineEntity( data );
		lines.subscribe( 'log', async message => await this._log( 'LineEntity', message ) );
		let circles = new CircleEntity( data );
		circles.subscribe( 'log', async message => await this._log( 'CircleEntity', message ) );
		let splines = new SplineEntity( data );
		splines.subscribe( 'log', async message => await this._log( 'SplineEntity', message ) );
		let solids = new SolidEntity( data );
		solids.subscribe( 'log', async message => await this._log( 'SolidEntity', message ) );
		let dimensions = new DimensionEntity( data, this._font );
		dimensions.subscribe( 'log', async message => await this._log( 'DimensionEntity', message ) );
		let texts = new TextEntity( data, this._font );
		texts.subscribe( 'log', async message => await this._log( 'TextEntity', message ) );		
		let ole2frames = new Ole2FrameEntity( data, this._font );
		ole2frames.subscribe( 'log', async message => await this._log( 'Ole2FrameEntity', message ) );

		let inserts = new InsertEntity( data, this._font );
		inserts.subscribe( 'log', async message => await this._log( 'InsertEntity', message ) );
		let hatchs = new HatchEntity( data, this._font );
		hatchs.subscribe( 'log', async message => await this._log( 'HatchEntity', message ) );

		//add callbacks
		Properties.onBeforeTextDraw = this.onBeforeTextDraw;

		//draw
		lines = lines.draw( data );
		circles = circles.draw( data );
		splines = splines.draw( data );
		solids = solids.draw( data );
		dimensions = await dimensions.draw( data );
		texts = texts.draw( data );
		ole2frames = await ole2frames.draw( data );
		inserts = await inserts.draw( data, data );
		hatchs = hatchs.draw( data, refs => {
			const refEntities = [];
			const add = array => {
				array.forEach( e => {
					if( refs.includes( e.userData.entity.handle ) ) refEntities.push( e );
				} );
			};
			if( lines ) add( lines.children );
			if( circles ) add( circles.children );
			if( splines ) add( splines.children );
			if( solids ) add( solids.children );
			if( dimensions ) add( dimensions.children );
			if( texts ) add( texts.children );
			if( ole2frames ) add( ole2frames.children );
			if( inserts ) add( inserts.children );
			return refEntities;
		} );

		//add to group
		if( lines ) group.add( lines );
		if( circles ) group.add( circles );
		if( splines ) group.add( splines );
		if( solids ) group.add( solids );
		if( dimensions ) group.add( dimensions );
		if( texts ) group.add( texts );
		if( ole2frames ) group.add( ole2frames );
		if( inserts ) group.add( inserts );
		if( hatchs ) group.add( hatchs );

		// Convert to mm internal units
		this._applyUnitConversion( group, data );

		this._rotateByView( group, data );

		return group;
	}
    
	_toCache( path, data ) {
		this._cache.set( this._replaceEspecialChars( path ),  new WeakRef( data ) );
	}

	_fromCache( path ) {
		const key = this._replaceEspecialChars( path );
		if ( this._cache.has( key ) ) {
			const dereferencedValue = this._cache.get( key ).deref();
			if ( dereferencedValue !== undefined ) {
				return dereferencedValue;
			}
		}
		
		return null;
	}

	_replaceEspecialChars( str ) {
		return str.replaceAll( '/','' ).
			replaceAll( '.','' ).
			replaceAll( '_','' ).
			replaceAll( '-','' );
	}

	async _loadFont( fontPath ) {
		if( this._font ) return;
		try{
			this._font = await new Promise( ( resolve, reject ) => {
				const loader = new FontLoader();
				loader.load( fontPath, resolve, null, reject );
			} );
		}
		catch( e ) {
			await this.trigger( 'error', e );
			this._font = null;
		}
	}

	_rotateByView( group, data ) {
		let model = data.objects && data.objects.layouts ? data.objects.layouts.find( o => o.name.toLowerCase() === 'model' ) : null;
		if( !model ) return;
		let keys = Object.keys( data.tables.vports );
		for ( let i = 0; i < keys.length; i++ ) {
			let vport = data.tables.vports[ keys[i] ];
			if( vport.handle === model.lastActiveViewport && vport.angle !== 0 ) {
				group.rotateOnAxis( new Vector3( 0, 0, 1 ), vport.angle * Math.PI / 180 );
				return;
			}
		}
	}

	/**
	 * Convert DXF units to mm (internal standard)
	 * Conversion factors to mm for each DXF unit type
	 */
	_getUnitToMmScale( insUnits ) {
		const conversions = {
			0: 1,           // Unitless - assume mm
			1: 25.4,        // Inches to mm
			2: 304.8,       // Feet to mm
			3: 1609344,     // Miles to mm
			4: 1,           // Millimeters (native)
			5: 10,          // Centimeters to mm
			6: 1000,        // Meters to mm
			7: 1000000,     // Kilometers to mm
			8: 0.0000254,   // Microinches to mm
			9: 0.0254,      // Mils to mm
			10: 914.4,      // Yards to mm
			11: 1e-7,       // Angstroms to mm
			12: 1e-6,       // Nanometers to mm
			13: 0.001,      // Microns to mm
			14: 100,        // Decimeters to mm
			15: 10000,      // Decameters to mm
			16: 100000,     // Hectometers to mm
			17: 1e12,       // Gigameters to mm
			18: 1.496e14,   // Astronomical units to mm
			19: 9.461e18,   // Light years to mm
			20: 3.086e19,   // Parsecs to mm
			21: 304.8006096, // US Survey Feet to mm
			22: 25.4000508, // US Survey Inch to mm
			23: 914.4018288, // US Survey Yard to mm
			24: 1609347.2187 // US Survey Mile to mm
		};
		return conversions[ insUnits ] ?? 1;
	}

	_applyUnitConversion( group, data ) {
		const insUnits = data.header ? data.header.insUnits : 0;
		const scale = this._getUnitToMmScale( insUnits );

		if ( scale !== 1 ) {
			group.scale.set( scale, scale, scale );
		}
	}

	async _log( sender, message ) {
		await this.trigger( 'log', `${sender}: ${message}` );
	}

	/**
	 * Get the scale factor to convert from DXF units to mm (internal units)
	 * @returns {number} Scale factor (e.g., 25.4 for inches, 1 for mm)
	 */
	getUnitScale() {
		return this._getUnitToMmScale( this.unit );
	}

	get DefaultTextHeight() {
		return TextEntity.TextHeight;
	}
	set DefaultTextHeight( value ) {
		TextEntity.TextHeight = value;
	}

	get DefaultTextScale() {
		return TextEntity.TextScale;
	}
	set DefaultTextScale( value ) {
		TextEntity.TextScale = value;
	}

	// =====================================================
	// Model-based methods (single source of truth)
	// =====================================================

	/**
	 * Get all layer names from the model
	 * @returns {string[]}
	 */
	getModelLayerNames() {
		return this.model ? this.model.getLayerNames() : [];
	}

	/**
	 * Get shapes from the model for specified layers
	 * @param {string[]} [layerNames] - Layers to get (all if not specified)
	 * @returns {Array} Shapes in model format
	 */
	getModelShapes( layerNames ) {
		return this.model ? this.model.getShapes( layerNames ) : [];
	}

	/**
	 * Render the model directly to Three.js (bypassing legacy entity system)
	 * @param {Object} [options]
	 * @returns {THREE.Group}
	 */
	renderModel( options = {} ) {
		if ( !this.model ) return new Group();
		return ModelRenderer.render( this.model, options );
	}

	/**
	 * Export selected layers to DXF
	 * @param {string[]} [layerNames] - Layers to export (all if not specified)
	 * @param {Object} [options]
	 * @returns {string} DXF content
	 */
	exportLayersToDxf( layerNames, options = {} ) {
		if ( !this.model ) return '';
		return ModelExporter.toDxf( this.model, { layers: layerNames, ...options } );
	}

	/**
	 * Export selected layers and trigger download
	 * @param {string[]} [layerNames] - Layers to export (all if not specified)
	 * @param {string} [filename='export.dxf']
	 * @param {Object} [options]
	 */
	downloadLayersDxf( layerNames, filename = 'export.dxf', options = {} ) {
		if ( !this.model ) return;
		ModelExporter.downloadDxf( this.model, filename, { layers: layerNames, ...options } );
	}

	/**
	 * Export selected layers to SVG
	 * @param {string[]} [layerNames] - Layers to export (all if not specified)
	 * @param {Object} [options]
	 * @returns {string} SVG content
	 */
	exportLayersToSvg( layerNames, options = {} ) {
		if ( !this.model ) return '';
		return ModelExporter.toSvg( this.model, { layers: layerNames, ...options } );
	}

	/**
	 * Export selected layers to SVG and trigger download
	 * @param {string[]} [layerNames]
	 * @param {string} [filename='export.svg']
	 * @param {Object} [options]
	 */
	downloadLayersSvg( layerNames, filename = 'export.svg', options = {} ) {
		if ( !this.model ) return;
		ModelExporter.downloadSvg( this.model, filename, { layers: layerNames, ...options } );
	}

	/**
	 * Set layer visibility in the model
	 * @param {string} layerName
	 * @param {boolean} visible
	 */
	setModelLayerVisible( layerName, visible ) {
		if ( this.model ) {
			this.model.setLayerVisible( layerName, visible );
		}
	}

	/**
	 * Get layer metadata from the model
	 * @param {string} layerName
	 * @returns {Object|null}
	 */
	getModelLayerMetadata( layerName ) {
		return this.model ? this.model.getLayerMetadata( layerName ) : null;
	}

	/**
	 * Get tessellated shapes organized by layer (ready for CSG/export)
	 * @param {string[]} [layerNames]
	 * @param {Object} [options]
	 * @returns {Map<string, Array>}
	 */
	getTessellatedByLayer( layerNames, options = {} ) {
		if ( !this.model ) return new Map();
		return this.model.getTessellatedByLayer( layerNames, options );
	}
}