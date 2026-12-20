/* Cavi Maps embed SDK. Keep REST API secrets on your own server; this file only draws what you hand it.
 *
 *   const map = new CaviMap(element, {mapUrl, ui: 'clean'});
 *   map.setRoute(geometry, {color: '#2563eb', fit: true});      // GeoJSON LineString (longitude, latitude)
 *   map.setMarker('pickup', {lat, lon, kind: 'pickup'});        // pin | dot | pickup | dropoff | car
 *   map.setMarker('car-7', {lat, lon, kind: 'car', heading: 90, animateMs: 1000});   // moves smoothly
 *   map.setCamera({lat, lon, zoom: 15}); map.fitBounds([[lat, lon], [lat, lon]]);
 *   map.on('click', e => …); map.on('markerclick', e => …); map.on('move', e => …); map.on('ready', …)
 */
(function(global){
 const KINDS=['pin','dot','pickup','dropoff','car'];
 const finite=(...values)=>values.every(value=>typeof value==='number'&&Number.isFinite(value));
 global.CaviMap = class {
  constructor(element, {mapUrl, ui='full'}={}) {
   const url=new URL(mapUrl);if(!['https:','http:'].includes(url.protocol))throw Error('Invalid map URL');
   url.searchParams.set('parentOrigin',location.origin);this.origin=url.origin;this.frame=document.createElement('iframe');this.frame.src=url.href;this.frame.title='Cavi Maps';this.frame.style='width:100%;height:100%;border:0';
   this.ready=false;this.queue=[];this.listeners=Object.create(null);this.markers=new Map();this.route=null;this.ui=ui;
   this.receive=event=>{
    if(event.origin!==this.origin||event.source!==this.frame.contentWindow||typeof event.data?.type!=='string')return;
    const {type,...data}=event.data;
    if(type==='cavi:ready'){if(this.ready)return;this.ready=true;this.send({type:'cavi:config',ui:this.ui});for(const message of this.queue.splice(0))this.send(message);this.emit('ready',{});return}
    if(type==='cavi:moveend')this.emit('move',data);
    else if(type==='cavi:click')this.emit('click',data);
    else if(type==='cavi:markerClick')this.emit('markerclick',data);
   };
   window.addEventListener('message',this.receive);element.replaceChildren(this.frame);
  }
  send(message){this.frame.contentWindow?.postMessage(message,this.origin)}
  post(message,key){if(this.ready){this.send(message);return}
   // Not ready yet: keep the newest command per key so the queue never grows without bound.
   if(key){const at=this.queue.findIndex(item=>item.key===key);if(at>=0)this.queue.splice(at,1)}
   this.queue.push(Object.assign(message,{key}));if(this.queue.length>1000)this.queue.shift()}
  /** geometry: GeoJSON LineString, coordinates [longitude, latitude]. options: color '#rrggbb', width 1–20, fit (default true), padding px. */
  setRoute(geometry,options={}){if(geometry?.type!=='LineString')throw Error('Expected GeoJSON LineString');this.route=geometry;
   this.post({type:'cavi:route',coordinates:geometry.coordinates,color:options.color,width:options.width,fit:options.fit,padding:options.padding},'route')}
  clearRoute(){this.route=null;this.post({type:'cavi:clearRoute'},'route')}
  /** id: your own name for the marker. kind: pin | dot | pickup | dropoff | car. Setting an existing id moves it (a car glides and turns). */
  setMarker(id,{lat,lon,kind='pin',label,color,heading,animateMs}={}){
   if(typeof id!=='string'||!id)throw Error('Marker id required');if(!finite(lat,lon))throw Error('lat and lon must be numbers');if(!KINDS.includes(kind))throw Error('kind: '+KINDS.join(', '));
   this.markers.set(id,{lat,lon,kind});
   const message={type:'cavi:marker',op:'set',id,lat,lon,kind,heading,animateMs};if(label!==undefined)message.label=label;if(color!==undefined)message.color=color;
   this.post(message,'marker:'+id)}
  removeMarker(id){this.markers.delete(id);this.post({type:'cavi:marker',op:'remove',id},'marker:'+id)}
  clearMarkers(){this.markers.clear();this.queue=this.queue.filter(item=>!(item.key||'').startsWith('marker:'));this.post({type:'cavi:marker',op:'clear'},'marker:*')}
  /** Moves a driver's car; shorthand for setMarker(id, {kind: 'car', …}). */
  moveDriver(id,{lat,lon,heading,animateMs=1000,color}={}){this.setMarker(id,{lat,lon,kind:'car',heading,animateMs,color})}
  /** lat, lon, zoom, bearing, pitch, duration (ms). */
  setCamera({lat,lon,zoom,bearing,pitch,duration}={}){this.post({type:'cavi:camera',lat,lon,zoom,bearing,pitch,duration},'camera')}
  /** points: [[lat, lon], …] two corners or more; the map fits them all. */
  fitBounds(points,{padding=40,duration,maxZoom}={}){
   if(!Array.isArray(points)||points.length<1||!points.every(p=>Array.isArray(p)&&finite(p[0],p[1])))throw Error('points: [[lat, lon], …]');
   const lats=points.map(p=>p[0]),lons=points.map(p=>p[1]);
   this.post({type:'cavi:camera',bounds:[[Math.min(...lons),Math.min(...lats)],[Math.max(...lons),Math.max(...lats)]],padding,duration,maxZoom},'camera')}
  /** ui: 'clean' shows only the map and zoom; 'full' is the whole Cavi Maps interface. */
  setUi(ui){this.ui=ui;this.post({type:'cavi:config',ui},'config')}
  on(event,handler){(this.listeners[event]||=new Set()).add(handler);return this}
  off(event,handler){this.listeners[event]?.delete(handler);return this}
  emit(event,data){for(const handler of this.listeners[event]||[]){try{handler(data)}catch(error){console.error(error)}}}
  destroy(){window.removeEventListener('message',this.receive);this.frame.remove();this.listeners=Object.create(null);this.queue.length=0}
 };
})(window);
