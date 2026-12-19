import {siteUrl} from '@/lib/site-url';
import {useCallback,useEffect,useMemo,useRef,useState,type MutableRefObject} from 'react';
import {useBackLayer} from '@/lib/back';
import {ArrowDown,ArrowDownUp,ArrowLeft,ArrowRight,ArrowUp,Bike,CornerUpLeft,CornerUpRight,Eye,Pause,Play,Bookmark,Bus,Car,CarTaxiFront,Check,Flag,Footprints,List,LocateFixed,MapPin,Navigation,Scooter,Search,Square,Volume2,VolumeX,X} from 'lucide-react';
import {alongRoute,buildManeuvers,distance,navigationSnapshot,routeAhead,type LatLng} from '@/lib/navigation';
import {MODE_LABELS,MODE_NETWORK,MODE_SPEEDS,arrivalPhrase,isMode,turnPrompt,type Mode} from '@/lib/travel.mjs';
import {hush,say,speechAvailable} from '@/lib/voice';
import {readTurnBoards} from '@/lib/profile-store';
import {shownRefs} from '@/lib/road-routes';
import {indexPlaces,searchPlaces} from '@/lib/place-search';
import {rememberRoute} from '@/lib/profile-store';
import type {AtlasGL,RouteLines} from '@/lib/atlas-gl';
import type {Marker} from 'maplibre-gl';
/* Most used first; all four stay in one row. */
const CHIP_ORDER:Mode[]=['car','foot','bike','scooter'];

export type RoutePoint={id:string;lat:number;lon:number;tags:Record<string,string>};
type Route={path:LatLng[];meters:number;seconds:number};
type Fix={point:LatLng;accuracy:number;speed:number|null;heading:number|null;time:number};
type Props={atlasRef:MutableRefObject<AtlasGL|null>;ready:boolean;places:RoutePoint[];saved:string[];destination:RoutePoint|null;open:boolean;onClose:()=>void;onDestinationChange:(p:RoutePoint)=>void;onNavigationChange:(active:boolean)=>void;pickRef:MutableRefObject<((p:RoutePoint)=>boolean)|null>;findHouses:(text:string,limit:number)=>RoutePoint[]};
const pointName=(p:RoutePoint)=>shownRefs(p.tags['name:ru']||p.tags.name||'Точка на карте');
const pointAddress=(p:RoutePoint)=>[p.tags['addr:city'],p.tags['addr:street'],p.tags['addr:housenumber']].filter(Boolean).join(', ');
const metersText=(n:number)=>n<1000?`${Math.max(0,Math.round(n/10)*10)} м`:`${(n/1000).toFixed(1)} км`;
const minutes=(seconds:number)=>Math.max(1,Math.ceil(seconds/60));
function coordinates(text:string):LatLng|null{const m=text.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)$/);if(!m)return null;const a=Number(m[1]),b=Number(m[2]);return Math.abs(a)<=90&&Math.abs(b)<=180?[a,b]:null}
const fromCoordinates=(p:LatLng,label='Точка на карте'):RoutePoint=>({id:`point:${p.join(',')}`,lat:p[0],lon:p[1],tags:{name:label}});
/** The router works in [lat,lon]; GeoJSON wants the other order. */
const toLngLat=(path:LatLng[])=>path.map(([lat,lon])=>[lon,lat]);

export default function RoutePlanner({atlasRef,ready,places,saved,destination,open,onClose,onDestinationChange,onNavigationChange,pickRef,findHouses}:Props){
 const [origin,setOrigin]=useState<RoutePoint|null>(null),[originText,setOriginText]=useState(''),[editing,setEditing]=useState(false),[picking,setPicking]=useState(false),[savedOnly,setSavedOnly]=useState(false);
 const [routes,setRoutes]=useState<Route[]>([]),[active,setActive]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState(''),[stepsOpen,setStepsOpen]=useState(false);
 const [nav,setNav]=useState<'idle'|'acquiring'|'live'|'arrived'>('idle'),[fix,setFix]=useState<Fix|null>(null),[snapshot,setSnapshot]=useState<ReturnType<typeof navigationSnapshot>|null>(null),[following,setFollowing]=useState(true),[now,setNow]=useState(Date.now()),[cacheStatus,setCacheStatus]=useState('');
 const [bannerShown,setBannerShown]=useState(true);
 const [graphProgress,setGraphProgress]=useState<number|null>(null),[locating,setLocating]=useState(false);
 const [snapGaps,setSnapGaps]=useState({start:0,end:0});
 // How the trip is made is asked each time a route is opened; the last answer is offered first.
 const [mode,setMode]=useState<Mode>(()=>{try{const last=localStorage.getItem('atlas-mode');return isMode(last)?last:'car'}catch{return 'car'}}),[modeAsked,setModeAsked]=useState(false);
 const [voiceOn,setVoiceOn]=useState(()=>{try{return localStorage.getItem('atlas-voice')!=='off'}catch{return true}});
 const spoken=useRef<{index:number;stage:number}|null>(null);
 const signAsks=useRef(new Map<number,(found:{path:LatLng[];meters:number}|null)=>void>()),signId=useRef(0);
 const gpsEpoch=useRef(0),cacheEpoch=useRef(0);
 const worker=useRef<Worker|null>(null),request=useRef(0),watch=useRef<number|null>(null),lines=useRef<RouteLines|null>(null),originMarker=useRef<Marker|null>(null),offRouteCount=useRef(0),lastReroute=useRef(0),progress=useRef<number|undefined>(undefined),alive=useRef(true);
 const route=routes[active];const maneuvers=useMemo(()=>route?buildManeuvers(route.path):[],[route]);
 const current=useRef({route,destination,maneuvers,nav,following,busy,mode,voiceOn});current.current={route,destination,maneuvers,nav,following,busy,mode,voiceOn};
 const started=nav==='live'||nav==='acquiring';
 // A demo drive: no GPS, a car moved along the route that the reader steers with buttons or arrow keys.
 // It keeps to the limit like a careful driver; the reader only moves it on, back or stops it.
 const demo=useRef<{timer:number;metres:number;speed:number;paused:boolean}|null>(null),[demoOn,setDemoOn]=useState(false),[demoTick,setDemoTick]=useState(0);
 // Between fixes the arrow, the camera and the green line glide along the route at the car's speed, frame by frame.
 const glide=useRef<{metres:number;target:number;speed:number;at:number;heading:number|null;frame:number;last:number;drawn:number}|null>(null);
 const resetView=useRef(false),holding=useRef({down:false,until:0}),lastSnap=useRef<ReturnType<typeof navigationSnapshot>|null>(null),[limit,setLimit]=useState<number|null>(null),limitRef=useRef<number|null>(null),limitAt=useRef(0);
 const stopGlide=useCallback(()=>{if(glide.current){cancelAnimationFrame(glide.current.frame);glide.current=null}},[]);
 const stopDemo=useCallback(()=>{if(demo.current){window.clearInterval(demo.current.timer);demo.current=null;setDemoOn(false)}},[]);
 const stopWatch=useCallback(()=>{stopDemo();stopGlide();gpsEpoch.current++;setLocating(false);if(watch.current!==null){navigator.geolocation?.clearWatch(watch.current);watch.current=null}},[]);
 const clearProgress=useCallback(()=>{progress.current=undefined;offRouteCount.current=0;setFix(null);setSnapshot(null);atlasRef.current?.setLocationArrow(null);
  if(lines.current){lines.current={...lines.current,accuracy:null};atlasRef.current?.setRoutes(lines.current)}},[atlasRef]);
 const stopNavigation=useCallback(()=>{
  hush();spoken.current=null;request.current++;worker.current?.postMessage({cancel:true});setBusy(false);stopWatch();
  // Routes are invalidated for many reasons; only an actual drive owns the camera.
  const atlas=atlasRef.current;
  if(atlas&&current.current.nav!=='idle'){atlas.setDrivingView(false);atlas.map.keyboard.enable();atlas.map.easeTo({pitch:0,bearing:0,duration:500})}
  setNav('idle');setStatus('');setError('');setFollowing(true);clearProgress()},[stopWatch,clearProgress,atlasRef]);
 const invalidateRoutes=useCallback(()=>{cacheEpoch.current++;request.current++;setBusy(false);setRoutes([]);setActive(0);setStepsOpen(false);setStatus('');setError('');setCacheStatus('');stopNavigation()},[stopNavigation]);
 const selectOrigin=useCallback((p:RoutePoint)=>{invalidateRoutes();setOrigin(p);setOriginText(pointName(p));setEditing(false);setPicking(false);setSavedOnly(false)},[invalidateRoutes]);

 useEffect(()=>{alive.current=true;return()=>{alive.current=false;request.current++;stopWatch();worker.current?.terminate();worker.current=null;atlasRef.current?.setRoutes(null);originMarker.current?.remove();atlasRef.current?.setLocationArrow(null)}},[stopWatch,atlasRef]);
 useEffect(()=>{onNavigationChange(started)},[started,onNavigationChange]);
 useEffect(()=>{if(!open){invalidateRoutes();setPicking(false);setEditing(false)}},[open,invalidateRoutes]);
 useEffect(()=>{invalidateRoutes()},[destination?.id,destination?.lat,destination?.lon,invalidateRoutes]);
 useEffect(()=>{if(open)setModeAsked(false)},[open]);
 useEffect(()=>{atlasRef.current?.setTravelMode(mode)},[mode,ready,atlasRef]);
 // While point A is missing, a tap on the map fills it in. After that a tap on a greyed
 // alternative promotes it, and a tap anywhere else names a new point Б.
 useEffect(()=>{pickRef.current=p=>{
  if(started)return true;if(!open)return false;
  if(picking||!origin){selectOrigin(p);return true}
  const map=atlasRef.current?.map;
  if(map&&routes.length>1){const at=map.project([p.lon,p.lat]);
   const index=map.queryRenderedFeatures([[at.x-12,at.y-12],[at.x+12,at.y+12]],{layers:['route-alt']})[0]?.properties?.index;
   if(typeof index==='number'){chooseRoute(index);return true}}
  return false};return()=>{pickRef.current=null}},[pickRef,open,picking,started,selectOrigin,origin,routes,atlasRef]);
 useEffect(()=>{if(!started)return;const id=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(id)},[started]);
 // The status line announces a change, then gets out of the way of the road.
 useEffect(()=>{if(!started&&nav!=='arrived')return;setBannerShown(true);const id=setTimeout(()=>setBannerShown(false),3500);return()=>clearTimeout(id)},[status,nav,started]);
 useEffect(()=>{const atlas=atlasRef.current;if(!ready||!atlas)return;const handler=()=>{if(current.current.nav!=='idle'){current.current={...current.current,following:false};setFollowing(false)}},turned=(e:{originalEvent?:unknown})=>{if(e.originalEvent)handler()};atlas.map.on('dragstart',handler);atlas.map.on('rotatestart',turned);return()=>{atlas.map.off('dragstart',handler);atlas.map.off('rotatestart',turned)}},[ready,atlasRef]);
 useEffect(()=>{originMarker.current?.remove();originMarker.current=null;const atlas=atlasRef.current;if(!open||!origin||started||!ready||!atlas)return;
  originMarker.current=atlas.marker('<span class="route-pin route-pin-a">А</span>','route-pin-wrap').setLngLat([origin.lon,origin.lat]).addTo(atlas.map)},[origin,open,started,ready,atlasRef]);
 useEffect(()=>{
  const atlas=atlasRef.current;
  if(!open||!ready||!atlas||!route){atlas?.setRoutes(null);lines.current=null;return}
  const tail=route.path[route.path.length-1];
  const next:RouteLines={
   variants:started?[toLngLat(route.path)]:routes.map(variant=>toLngLat(variant.path)),
   active:started?0:active,
   remaining:started?toLngLat(route.path):null,
   running:started,
   // Dotted links from А to where the route joins the road and from where it leaves the road to Б.
   connectors:[
    origin&&!started&&distance([origin.lat,origin.lon],route.path[0])>3?toLngLat([[origin.lat,origin.lon],route.path[0]]):null,
    destination&&distance(tail,[destination.lat,destination.lon])>3?toLngLat([tail,[destination.lat,destination.lon]]):null,
   ].filter((line):line is number[][]=>line!==null),
   accuracy:null,
  };
  lines.current=next;atlas.setRoutes(next);
  // Right padding clears the zoom controls, so point Б never hides under them.
  // The panel's real height is read once it has drawn, so neither А nor Б ends up behind it.
  const framing=started?0:window.setTimeout(()=>{if(atlas.map.getPitch()>0)atlas.map.jumpTo({pitch:0,bearing:0});const box=atlas.map.getCanvas().getBoundingClientRect(),height=box.height||500;
   const panel=document.querySelector('.route-planner')?.getBoundingClientRect(),narrow=!panel||panel.width>box.width*.7;
   const bottom=narrow?Math.min(height*.68,Math.max(height*.3,panel?box.bottom-panel.top+28:340)):45;
   atlas.fit(toLngLat([...(origin?[[origin.lat,origin.lon] as LatLng]:[]),...route.path,...(destination?[[destination.lat,destination.lon] as LatLng]:[])]),{top:65,bottom,left:narrow?45:panel.right-box.left+30,right:90},17)},180);
  return()=>{window.clearTimeout(framing);atlasRef.current?.setRoutes(null);lines.current=null};
 },[routes,active,open,ready,atlasRef,started,route,origin,destination]);
 // Start fetching the road network as soon as a route is being planned, so the first build does not wait for it.
 useEffect(()=>{if(open)routeWorker().postMessage({warm:true})},[open]);
 // Most trips start where you are: point A comes from GPS whenever the browser allows it.
 useEffect(()=>{
  if(!open||origin||!window.isSecureContext||!navigator.geolocation)return;
  let live=true;const locate=()=>{if(live)useLocation(true)};
  const asked=navigator.permissions?.query({name:'geolocation'});
  if(asked)asked.then(result=>{if(result.state!=='denied')locate()},locate);else locate();
  return()=>{live=false};
 },[open,destination?.id]);
 // With both ends known the route is built at once; there is no button to press.
 useEffect(()=>{if(open&&modeAsked&&origin&&destination&&!started&&nav!=='arrived'&&!routes.length&&!busy&&!error&&!editing&&!picking)calculate(origin,destination)},[open,modeAsked,origin,destination,started,nav,routes.length,busy,error,editing,picking]);

 /** One routing worker per session. While it loads the road network it reports progress, without a request id. */
 function routeWorker(){
  if(worker.current)return worker.current;
  const created=new Worker(siteUrl('/route-worker.js'));
  created.onmessage=({data})=>{if(alive.current&&typeof data?.progress==='number')setGraphProgress(data.progress)};
  // Direction boards' questions are answered on the side, whatever else listens to the worker.
  created.addEventListener('message',({data})=>{if(!data?.sign)return;const done=signAsks.current.get(data.sign);signAsks.current.delete(data.sign);done?.(data.path?{path:data.path,meters:data.meters}:null)});
  worker.current=created;return created;
 }
 function calculate(start:RoutePoint,end:RoutePoint,recalculating=false,heading:number|null=null){
  const id=++request.current;setBusy(true);setError('');setStatus(recalculating?'Вы отклонились от маршрута. Перестраиваем…':'Строим маршруты по местным дорогам…');setCacheStatus('');
  const routing=routeWorker();
  routing.onmessage=({data})=>{
   if(!alive.current)return;
   if(typeof data?.progress==='number'){setGraphProgress(data.progress);return}
   if(data.id!==request.current)return;setBusy(false);
   if(data.error){setError(/fetch|network|load/i.test(String(data.error))&&!/[а-я]/i.test(String(data.error))?'Нет интернета, а дороги этого района ещё не сохранены. Подключитесь и повторите.':data.error);setStatus('');return}
   const next:Route[]=data.routes;spoken.current=null;setGraphProgress(1);setSnapGaps({start:data.startGap||0,end:data.endGap||0});setRoutes(next);setActive(0);
   // The Profile's «Недавнее» lists the routes that were built (not the re-routes while driving).
   if(!recalculating&&next[0])rememberRoute({to:end,fromName:pointName(start),mode:current.current.mode,meters:next[0].meters,seconds:next[0].seconds,at:Date.now()});setStepsOpen(false);setStatus(recalculating?'Маршрут перестроен':next.length===1?'Найден один подходящий маршрут':`Найдено вариантов: ${next.length}`);progress.current=undefined;offRouteCount.current=0;
   if(recalculating){setOrigin(start);setOriginText('Текущее местоположение')}
   void cacheRoute(next[0]);
  };
  routing.onerror=()=>{if(id!==request.current)return;setBusy(false);setError('Не удалось рассчитать маршрут. Попробуйте ещё раз.');setStatus('')};
  const how=current.current.mode;
  routing.postMessage({id,start:[start.lat,start.lon],end:[end.lat,end.lon],maxRoutes:recalculating?1:3,network:MODE_NETWORK[how],speed:MODE_SPEEDS[how],...(heading!==null&&Number.isFinite(heading)?{heading}:{})});
 }
 async function cacheRoute(r:Route){
  const epoch=++cacheEpoch.current;const valid=()=>alive.current&&epoch===cacheEpoch.current;
  if(!navigator.serviceWorker||!window.isSecureContext)return;
  try{
   const registration=await navigator.serviceWorker.ready;if(!valid())return;const target=navigator.serviceWorker.controller||registration.active;if(!target)return;
   const groups=new Set<string>();
   for(const z of [7,10,13]){const n=2**z;let previous:number[]|null=null;for(const [lat,lon] of r.path){const p=[(lon+180)/360*n,(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n];const steps=previous?Math.max(1,Math.ceil(Math.max(Math.abs(p[0]-previous[0]),Math.abs(p[1]-previous[1])))):1;for(let k=0;k<=steps;k++){const x=Math.floor(previous?previous[0]+(p[0]-previous[0])*k/steps:p[0]),y=Math.floor(previous?previous[1]+(p[1]-previous[1])*k/steps:p[1]);for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)groups.add(`/atlas-data/bundle-${z}-${Math.floor((x+dx)/4)}-${Math.floor((y+dy)/4)}.json`)}previous=p}}
   const meta=await (await fetch(siteUrl('/atlas-data/index.json'))).json();const available=new Set<string>(meta.tiles.map((t:string)=>{const [z,x,y]=t.slice(0,-5).split('-').map(Number);return `/atlas-data/bundle-${z}-${Math.floor(x/4)}-${Math.floor(y/4)}.json`}));
   const graph=await (await fetch(siteUrl('/road-graph.json'))).json();const urls=[...groups].filter(g=>available.has(g));urls.push('/road-graph.json',...(graph.nodes_files||[]),...(graph.edges_files||[]));
   if(!valid())return;setCacheStatus('Сохраняем карту вдоль маршрута…');const channel=new MessageChannel();
   const result:any=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('timeout')),120000);channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();resolve(e.data)};target.postMessage({type:'CACHE_URLS',urls},[channel.port2])});
   if(valid())setCacheStatus(result.ok?'Карта маршрута сохранена на устройстве':'Часть карты не сохранена. Нужна связь с интернетом.');
  }catch{if(valid())setCacheStatus('Для новых участков карты нужна связь с интернетом.')}
 }
 function chooseRoute(index:number){setActive(index);progress.current=undefined;void cacheRoute(routes[index])}
 /** Point A from GPS. Quiet when nobody pressed for it: a refusal then simply leaves A to the reader. */
 function useLocation(quiet=false){
  if(!window.isSecureContext){if(!quiet)setError('Для GPS откройте карту по HTTPS.');return}
  if(!navigator.geolocation){if(!quiet)setError('Этот браузер не поддерживает GPS. Укажите точку на карте.');return}
  // The route that follows is fitted to both ends, so the map does not jump to A first.
  const epoch=++gpsEpoch.current;setLocating(true);navigator.geolocation.getCurrentPosition(p=>{if(!alive.current||epoch!==gpsEpoch.current)return;setLocating(false);selectOrigin(fromCoordinates([p.coords.latitude,p.coords.longitude],'Моё местоположение'))},e=>{if(!alive.current||epoch!==gpsEpoch.current)return;setLocating(false);if(!quiet)setError(e.code===1?'Разрешите доступ к местоположению в настройках браузера.':'Не удалось определить местоположение. Выберите точку на карте.')},{enableHighAccuracy:true,timeout:15000,maximumAge:5000});
 }
 function showRouteOverview(){
  const atlas=atlasRef.current;if(!route||!atlas)return;
  atlas.map.jumpTo({pitch:0,bearing:0});
  atlas.fit(toLngLat([...(origin?[[origin.lat,origin.lon] as LatLng]:[]),...route.path,...(destination?[[destination.lat,destination.lon] as LatLng]:[])]),{top:170,bottom:230,left:40,right:90},17);
 }
 function overview(){setFollowing(false);showRouteOverview()}
 /** A driver's camera: tilted steeply to see far down the road, turned to the direction of travel, the arrow low on screen. */
 // The reader's own zoom, tilt (2D or 3D) and turn of the map are kept: the camera is tilted and zoomed only when a drive starts or the reader returns to the car.
 function follow(here:[number,number],heading:number|null,duration:number){
  const atlas=atlasRef.current;if(!atlas)return;
  // Moving the camera cancels a drag or a pinch that is just starting, so it waits for the fingers to lift.
  if(holding.current.down||performance.now()<holding.current.until)return;
  const height=atlas.map.getCanvas().clientHeight||600;
  // The arrow sits low, but in the part of the map the bottom panel leaves free.
  const dock=document.querySelector('.navigation-dock')?.getBoundingClientRect(),box=atlas.map.getCanvas().getBoundingClientRect();
  const free=dock&&dock.width>box.width*.7?Math.max(height*.4,dock.top-box.top):height;
  const fresh=resetView.current;resetView.current=false;
  atlas.map.easeTo({center:here,bearing:heading??atlas.map.getBearing(),offset:[0,free*0.7-height/2],duration,easing:t=>t,
   ...(fresh?{pitch:70,zoom:Math.min(19,Math.max(16.5,atlas.map.getZoom()))}:{})});
 }
 useEffect(()=>{const atlas=atlasRef.current;if(!ready||!atlas)return;const surface=atlas.map.getCanvasContainer(),h=holding.current;
  const down=()=>{h.down=true},up=()=>{h.down=false;h.until=performance.now()+250},touched=(e:TouchEvent)=>{if(!e.touches.length)up()},wheel=()=>{h.until=performance.now()+700};
  surface.addEventListener('mousedown',down);surface.addEventListener('touchstart',down,{passive:true});surface.addEventListener('wheel',wheel,{passive:true});
  window.addEventListener('mouseup',up);window.addEventListener('touchend',touched);window.addEventListener('touchcancel',touched);
  return()=>{surface.removeEventListener('mousedown',down);surface.removeEventListener('touchstart',down);surface.removeEventListener('wheel',wheel);
   window.removeEventListener('mouseup',up);window.removeEventListener('touchend',touched);window.removeEventListener('touchcancel',touched)}},[ready,atlasRef]);
 /** One frame of the glide: the car carried on from its last fix at its speed, never more than two seconds ahead. */
 function glideFrame(time:number){
  const g=glide.current;if(!g)return;g.frame=requestAnimationFrame(glideFrame);
  const c=current.current,r=c.route,atlas=atlasRef.current;if(!r||!atlas)return;
  const dt=Math.min(0.1,Math.max(0,(time-g.last)/1000));g.last=time;
  const goal=g.target+g.speed*Math.min(2,(performance.now()-g.at)/1000);
  g.metres=Math.abs(goal-g.metres)>120?goal:g.metres+(goal-g.metres)*Math.min(1,dt*6);
  const at=alongRoute(r.path,g.metres);if(!at)return;
  const was=g.heading??at.heading,turn=((at.heading-was+540)%360)-180;g.heading=(was+turn*Math.min(1,dt*5)+360)%360;
  const here:[number,number]=[at.point[1],at.point[0]];
  atlas.setLocationArrow({lon:here[0],lat:here[1],heading:g.heading});
  if(c.following&&!atlas.map.isMoving())follow(here,g.heading,0);
  // The green line starts under the arrow: nothing of it is left behind the car.
  if(lines.current&&time-g.drawn>120){g.drawn=time;lines.current={...lines.current,remaining:toLngLat(routeAhead(r.path,g.metres+g.speed*0.15))};atlas.setRoutes(lines.current)}
 }
 function glideTo(target:number,speed:number){
  const g=glide.current,now=performance.now();
  if(g){g.target=target;g.speed=speed;g.at=now;return}
  glide.current={metres:target,target,speed,at:now,heading:null,frame:requestAnimationFrame(glideFrame),last:now,drawn:0};
 }
 /** One position update from the GPS. */
 function applyFix(fresh:Fix){
  const c=current.current;if(!c.route||!c.destination)return;
  setFix(fresh);setNow(fresh.time);setNav('live');
  const atlas=atlasRef.current,point=fresh.point,here:[number,number]=[point[1],point[0]];
  // A fix off the route, or too vague to place on it, is shown just where it is.
  const raw=()=>{stopGlide();if(!atlas)return;atlas.setLocationArrow({lon:here[0],lat:here[1],heading:fresh.heading});if(c.following)follow(here,fresh.heading,900)};
  if(atlas&&lines.current){lines.current={...lines.current,accuracy:{centre:here,radius:fresh.accuracy}};atlas.setRoutes(lines.current)}
  if(atlas&&Math.abs(fresh.time-limitAt.current)>1500){limitAt.current=fresh.time;const value=atlas.speedLimitAt(here[0],here[1]);if(value!==null){limitRef.current=value;setLimit(value)}}
  if(fresh.accuracy>80){raw();setStatus(`Слабый сигнал GPS · точность ±${Math.round(fresh.accuracy)} м`);return}
  const s=navigationSnapshot(point,c.route.path,c.maneuvers,progress.current);if(!s.valid){raw();return}setSnapshot(s);lastSnap.current=s;progress.current=s.progressMeters;
  // Spoken prompts: once far out, once close in and once at each turn.
  if(!s.arrived&&s.nextManeuver){const prompt=turnPrompt(s.nextManeuver.kind,s.metersToManeuver,c.mode),last=spoken.current;
   if(prompt&&(!last||last.index!==s.nextManeuver.index||prompt.stage>last.stage)){spoken.current={index:s.nextManeuver.index,stage:prompt.stage};if(c.voiceOn)say(prompt.text)}}
  if(s.arrived){raw();stopWatch();setNav('arrived');const gap=distance(point,[c.destination.lat,c.destination.lon]);if(c.voiceOn)say(arrivalPhrase(gap<=50));setStatus(gap<=50?'Вы прибыли к точке Б':`Конец маршрута. До точки Б ещё ${metersText(gap)}`);return}
  const tolerance=Math.max(60,fresh.accuracy*1.5);
  if(s.offRouteMeters>tolerance){
   raw();offRouteCount.current++;setStatus('Вы вне маршрута');
   if(offRouteCount.current>=2&&!c.busy&&Date.now()-lastReroute.current>20000){lastReroute.current=Date.now();if(c.voiceOn)say('Маршрут перестраивается');calculate(fromCoordinates(point,'Текущее местоположение'),c.destination,true,fresh.heading)}
  }else{glideTo(s.progressMeters,fresh.speed??0);if(offRouteCount.current)setStatus('GPS активен');offRouteCount.current=0;setError('')}
 }
 /** Navigation follows the real GPS only: without it the route stays on screen with the reason. */
 function gpsUnavailable(reason:string){
  stopNavigation();
  setError(`${reason}. Навигатор работает только с GPS: разрешите доступ к геопозиции и нажмите «В путь» ещё раз.`);
 }
 /** Drives the route with no GPS: a fix every quarter second, at the demo's speed. */
 function startDemo(){
  const c=current.current;if(!c.route||!c.destination)return;
  stopWatch();clearProgress();setStepsOpen(false);setError('');setFollowing(true);setNow(Date.now());lastReroute.current=0;
  atlasRef.current?.setDrivingView(true);
  const step=()=>{const d=demo.current,r=current.current.route;if(!d||!r)return;
   if(d.paused)d.speed=0;else{
    // Up to the limit, slower into a turn; speeding up at 2 m/s² and braking at 3 m/s², like a real car.
    const s=lastSnap.current,turning=!!s?.nextManeuver&&s.nextManeuver.kind!=='arrive'&&s.metersToManeuver<120;
    const want=Math.min((limitRef.current??60)/3.6,turning?25/3.6:Infinity);
    d.speed=Math.max(0,d.speed+Math.max(-0.75,Math.min(0.5,want-d.speed)));d.metres+=d.speed*0.25}
   const at=alongRoute(r.path,Math.max(0,d.metres));if(!at)return;d.metres=Math.min(d.metres,at.total);
   applyFix({point:at.point,accuracy:5,speed:d.paused?0:d.speed,heading:at.heading,time:Date.now()});
   setDemoTick(t=>t+1)};
  demo.current={timer:window.setInterval(step,250),metres:0,speed:0,paused:false};setDemoOn(true);resetView.current=true;step();
 }
 /** Buttons and arrow keys of the demo: on or back along the route, or stop and go. */
 function steer(action:'ahead'|'back'|'pause'){
  const d=demo.current;if(!d)return;
  if(action==='ahead')d.metres+=150;else if(action==='back'){d.metres=Math.max(0,d.metres-150);progress.current=undefined}
  else d.paused=!d.paused;
  setDemoTick(t=>t+1);
 }
 useEffect(()=>{if(!demoOn)return;
  const key=(e:KeyboardEvent)=>{const action=({ArrowUp:'ahead',ArrowDown:'back',' ':'pause'} as const)[e.key as 'ArrowUp'];
   if(action){e.preventDefault();steer(action)}};
  window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key)},[demoOn]);
 function startNavigation(){
  if(!route||!destination)return;
  if(!window.isSecureContext){gpsUnavailable('Для GPS нужен HTTPS');return}
  if(!navigator.geolocation){gpsUnavailable('GPS недоступен');return}
  const listen=()=>{
   stopWatch();clearProgress();
   setStepsOpen(false);setError('');setFollowing(true);setNow(Date.now());lastReroute.current=0;
   setNav('acquiring');setStatus('Запрашиваем GPS · маршрут уже доступен');atlasRef.current?.setDrivingView(true);resetView.current=true;showRouteOverview();
   const epoch=++gpsEpoch.current;
   try{watch.current=navigator.geolocation.watchPosition(p=>{
     if(!alive.current||epoch!==gpsEpoch.current)return;
     applyFix({point:[p.coords.latitude,p.coords.longitude],accuracy:p.coords.accuracy,
      speed:p.coords.speed!==null&&Number.isFinite(p.coords.speed)?p.coords.speed:null,
      heading:p.coords.heading!==null&&Number.isFinite(p.coords.heading)?p.coords.heading:null,time:Date.now()});
    },e=>{if(!alive.current||epoch!==gpsEpoch.current)return;gpsUnavailable(e.code===1?'Доступ к GPS не разрешён':'Сигнал GPS недоступен')},
    {enableHighAccuracy:true,maximumAge:2000,timeout:15000})}
   catch{gpsUnavailable('GPS недоступен')}
  };
  // A permission already refused never prompts again, so say so straight away.
  const permissions=navigator.permissions;
  if(permissions?.query)permissions.query({name:'geolocation'}).then(result=>result.state==='denied'?gpsUnavailable('Доступ к GPS не разрешён'):listen()).catch(listen);
  else listen();
 }
 /** A new way of travel needs routes of its own, so any built for the last one are dropped. */
 function chooseMode(value:Mode){
  try{localStorage.setItem('atlas-mode',value)}catch{}
  const changed=value!==mode;setMode(value);setModeAsked(true);current.current={...current.current,mode:value};
  if(changed&&routes.length)invalidateRoutes();
 }
 function toggleVoice(){
  const next=!voiceOn;setVoiceOn(next);current.current={...current.current,voiceOn:next};
  try{localStorage.setItem('atlas-voice',next?'on':'off')}catch{}
  if(next)say('Голосовые подсказки включены');else hush();
 }
 function modeIcon(value:Mode,size:number){return value==='foot'?<Footprints size={size}/>:value==='bike'?<Bike size={size}/>:value==='scooter'?<Scooter size={size}/>:value==='bus'?<Bus size={size}/>:value==='taxi'?<CarTaxiFront size={size}/>:<Car size={size}/>}
 function close(){request.current++;stopNavigation();setRoutes([]);setOrigin(null);setOriginText('');setPicking(false);setEditing(false);onClose()}
 // «Назад»: first the guidance stops, then the list of steps or the point A search closes; the planner itself is closed by the page.
 useBackLayer(open&&nav!=='idle',stopNavigation);
 useEffect(()=>{if(!started||!ready)return;
  atlasRef.current?.setSignRouter((from,heading,to)=>new Promise(resolve=>{const id=++signId.current;signAsks.current.set(id,resolve);routeWorker().postMessage({sign:id,start:from,heading,end:to})}))},[started,ready,atlasRef]);
 // One board before each turn, about a house's length short of it. Turns close together are one junction and share it.
 useEffect(()=>{const atlas=atlasRef.current;if(!atlas||!started||!route||!destination||!readTurnBoards()){atlas?.setTurnBoards([]);return}
  let last=-1000;
  atlas.setTurnBoards(maneuvers.flatMap(m=>{
   if((m.kind!=='left'&&m.kind!=='right'&&m.kind!=='uturn')||m.metersFromStart-last<150)return[];
   last=m.metersFromStart;
   const at=alongRoute(route.path,Math.max(0,m.metersFromStart-35)),before=alongRoute(route.path,Math.max(0,m.metersFromStart-70));
   if(!at||!before)return[];
   // The same way as the turn card says, so the two can never disagree.
   const way=m.kind==='right'?'right' as const:'left' as const;
   return[{lat:at.point[0],lon:at.point[1],heading:before.heading,way,name:pointName(destination),km:Math.max(1,Math.round((route.meters-m.metersFromStart)/1000))}]}))},[started,route,maneuvers,destination,atlasRef,ready]);
 useBackLayer(open&&stepsOpen,()=>setStepsOpen(false));
 useBackLayer(open&&(editing&&!!origin||picking),()=>{setEditing(false);setPicking(false)});
 // Named places first, then houses by street and number.
 // The same ranked search as the main list (lib/place-search.ts): «аптека», «rudaki» and «R-303» work for point A too.
 // With nothing typed it offers the places nearest to point B.
 const searchIndex=useMemo(()=>indexPlaces(places),[places]);
 const choices=useMemo(()=>{const q=originText.trim();const named=searchPlaces(searchIndex,{query:q,chip:'all',savedOnly:savedOnly?saved:null,city:null,centre:destination?{lat:destination.lat,lon:destination.lon}:{lat:38.9,lon:71}}).filter(p=>!p.id.startsWith('coord:'));const houses=savedOnly||q.length<2?[]:findHouses(originText,8);return [...named.slice(0,houses.length?5:8),...houses].slice(0,8)},[searchIndex,originText,savedOnly,saved,findHouses,destination?.lat,destination?.lon]);
 if(!open||!destination)return null;
 const loadingRoads=graphProgress!==null&&graphProgress<1,roadsPercent=Math.round((graphProgress??0)*100);
 const atDestination=!!fix&&distance(fix.point,[destination.lat,destination.lon])<=50;
 const stale=nav==='live'&&!!fix&&now-fix.time>15000;const remaining=snapshot?.remainingMeters??route?.meters??0;const seconds=route?route.seconds*(remaining/Math.max(1,route.meters)):0;const arrival=new Date(now+seconds*1000).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
 const moving=nav==='live';
 const displayedKind=snapshot?.nextManeuver?.kind;
 // The turn card is a small square on the open road and opens to the full card when a turn is near.
 const cardOpen=nav!=='live'||!snapshot||snapshot.metersToManeuver<=(mode==='foot'?80:mode==='bike'||mode==='scooter'?200:500);
 // What comes after the turn on the card, for the line under it.
 const then=nav==='live'&&snapshot?.nextManeuver?maneuvers[maneuvers.indexOf(snapshot.nextManeuver)+1]??maneuvers.find(m=>m.kind!=='straight'&&m.metersFromStart>snapshot.nextManeuver!.metersFromStart):undefined;
 const thenText=then&&then.kind!=='straight'?(then.kind==='left'?'затем налево':then.kind==='right'?'затем направо':then.kind==='uturn'?'затем разворот':'затем прибытие')+` · ${metersText(then.metersFromStart-snapshot!.nextManeuver!.metersFromStart)}`:'';
 const turnIcon=nav==='arrived'?<Check/>:displayedKind==='left'?<CornerUpLeft/>:displayedKind==='right'?<CornerUpRight/>:displayedKind==='uturn'?<ArrowDownUp/>:displayedKind==='arrive'?<Flag/>:<ArrowUp/>;
 const turnDistance=nav==='arrived'?(atDestination?'Вы на месте':'Конец маршрута'):snapshot?metersText(snapshot.metersToManeuver):nav==='acquiring'?'GPS':'—';
 const covered=route?Math.min(100,Math.max(0,100*(1-remaining/Math.max(1,route.meters)))):0;
 if(started||nav==='arrived')return <>
  <div className={'gps-status '+(stale||(nav==='live'&&(!fix||fix.accuracy>80))?'gps-weak':'')+((!bannerShown||demoOn)&&!busy?' is-hidden':'')} role="status"><span className="live-dot"/><span>{stale?'Сигнал GPS потерян. Ожидаем обновление…':status}</span>{busy&&<span className="mini-spinner"/>}</div>
  <div className={'maneuver-card'+(cardOpen?'':' mini')} aria-live="polite">
   <div className="mv-top"><div className="mv-arrow">{turnIcon}</div><div className="mv-text"><strong>{turnDistance}</strong><span>{nav==='arrived'?(atDestination?pointName(destination):`До точки Б ещё ${metersText(distance(fix!.point,[destination.lat,destination.lon]))}`):snapshot?.instruction||(nav==='acquiring'?'Определяем местоположение':'Двигайтесь прямо')}</span></div></div>
   {thenText&&<div className="mv-then">{thenText}</div>}
   <b className="mv-mini-d" aria-hidden="true">{turnDistance}</b>
  </div>
  {moving&&fix&&<div className="speed-panel" aria-live="off"><div className={'speed-now'+(limit&&fix.speed!=null&&fix.speed*3.6>limit+3?' over':'')}><strong>{fix.speed!=null?Math.round(fix.speed*3.6):'—'}</strong><span>км/ч</span></div>{limit&&<div className="speed-limit" role="img" aria-label={`Ограничение скорости ${limit} км/ч`}>{limit}</div>}</div>}
  <section className="navigation-dock" aria-label="Навигация">
   {moving&&!following&&<button className="follow-position" onClick={()=>{setFollowing(true);resetView.current=true;if(fix)follow([fix.point[1],fix.point[0]],fix.heading,500)}}><LocateFixed size={20}/>Вернуть к себе</button>}
   <button className="eta-main" aria-expanded={stepsOpen} aria-label="Показать шаги маршрута" onClick={()=>setStepsOpen(!stepsOpen)}>
    <span className="eta-time">{nav==='arrived'?0:minutes(seconds)}<small> мин</small></span>
    <span className="eta-meta"><span><b>{metersText(remaining)}</b> · прибытие <b>{arrival}</b></span><span>До «{pointName(destination)}»</span></span>
   </button>
   <div className="eta-prog" role="progressbar" aria-label="Пройдено по маршруту" aria-valuenow={Math.round(covered)} aria-valuemin={0} aria-valuemax={100}><i style={{width:covered+'%'}}/></div>
   {demoOn&&<div className="demo-controls" role="group" aria-label="Демо-поездка" data-tick={demoTick}>
    <button onClick={()=>steer('back')} aria-label="Назад на 150 м"><ArrowDown size={18}/>Назад</button>
    <button onClick={()=>steer('pause')} aria-label={demo.current?.paused?'Ехать':'Стоять'}>{demo.current?.paused?<Play size={18}/>:<Pause size={18}/>}{demo.current?.paused?'Ехать':'Стоять'}</button>
    <button onClick={()=>steer('ahead')} aria-label="Вперёд на 150 м"><ArrowUp size={18}/>Вперёд</button>
   </div>}
   <div className="trip-actions"><button aria-label="Обзор маршрута" onClick={overview}><Eye size={21}/></button>{speechAvailable()&&<button className={voiceOn?'voice-toggle':'voice-toggle off'} aria-pressed={voiceOn} aria-label="Голос" onClick={toggleVoice}>{voiceOn?<Volume2 size={21}/>:<VolumeX size={21}/>}</button>}<button className="stop-navigation" onClick={stopNavigation}>Завершить</button></div>
   {stepsOpen&&<ol className="turn-list">{maneuvers.map((m,i)=><li key={i}><span>{m.instruction}</span><small>{metersText(m.metersFromStart)}</small></li>)}</ol>}
  </section>
 </>;
 if(!modeAsked)return <section className="route-planner mode-chooser" aria-label="Способ передвижения">
  <div className="sheet-handle"/><div className="planner-title"><h2>Как добираться?</h2><button aria-label="Закрыть маршрут" onClick={close}><X size={21}/></button></div>
  <p className="planner-status">До точки «{pointName(destination)}»</p>
  <div className="mode-grid">{CHIP_ORDER.map(value=><button key={value} className={mode===value?'chosen':''} onClick={()=>chooseMode(value)}>{modeIcon(value,24)}<span>{MODE_LABELS[value]}</span></button>)}</div>
 </section>;
 const resultView=!!routes.length&&!editing&&!picking;
 return <section className={'route-planner '+(editing?'editing-origin':'')+(picking?' picking-origin':'')} aria-label="Маршрут">
  <div className="sheet-handle"/>{!resultView&&<div className="planner-title"><h2>Маршрут</h2><button aria-label="Закрыть маршрут" onClick={close}><X size={21}/></button></div>}
  {!picking&&!resultView&&<div className="mode-chips" role="radiogroup" aria-label="Способ передвижения">{CHIP_ORDER.map(value=><button key={value} role="radio" aria-checked={mode===value} className={mode===value?'chosen':''} onClick={()=>chooseMode(value)}>{modeIcon(value,15)}{MODE_LABELS[value]}</button>)}</div>}
  {picking?<div className="pick-origin-message"><MapPin size={24}/><strong>Нажмите на карту: точка А</strong><button onClick={()=>{setPicking(false);setEditing(true)}}>Ввести адрес</button></div>:<>
   {resultView?<div className="route-card"><button className="rc-main" aria-label="Изменить точки маршрута" onClick={()=>setEditing(true)}><span className="rc-row"><i className="rc-dot a"/><span className="rc-name">{origin?pointName(origin):'Моё местоположение'}</span></span><span className="rc-row"><i className="rc-dot b"/><span className="rc-name">{pointName(destination)}</span></span></button><button className="rc-btn" aria-label="Поменять точки местами" disabled={!origin} onClick={()=>{if(!origin)return;const prev=origin;selectOrigin(destination);onDestinationChange(prev)}}><ArrowDownUp size={20}/></button><button className="rc-btn" aria-label="Закрыть маршрут" onClick={close}><X size={20}/></button></div>:<>
   <div className="route-endpoints"><label className="endpoint-row"><span className="endpoint-dot a">А</span><input aria-label="Откуда поедем" placeholder={locating?'Определяем местоположение…':'Откуда? Адрес или точка на карте'} value={originText} onFocus={()=>setEditing(true)} onChange={e=>{setOriginText(e.target.value);setOrigin(null);setEditing(true);invalidateRoutes()}} onKeyDown={e=>{if(e.key==='Enter'){const p=coordinates(originText);if(p)selectOrigin(fromCoordinates(p,originText));else if(choices[0])selectOrigin(choices[0])}}}/>{originText&&<button aria-label="Очистить точку А" onClick={()=>{setOriginText('');setOrigin(null);invalidateRoutes();setEditing(true)}}><X size={16}/></button>}</label><div className="endpoint-row"><span className="endpoint-dot b">Б</span><span className="destination-name">{pointName(destination)}</span><button aria-label="Поменять точки местами" disabled={!origin} onClick={()=>{if(!origin)return;const prev=origin;selectOrigin(destination);onDestinationChange(prev)}}><ArrowDownUp size={20}/></button></div></div>
   {(editing||!origin)&&<div className="origin-picker"><div className="origin-actions"><button onClick={()=>useLocation()}><LocateFixed size={17}/>Я здесь</button><button onClick={()=>{setPicking(true);setEditing(false)}}><MapPin size={17}/>На карте</button><button className={savedOnly?'active':''} onClick={()=>{setSavedOnly(!savedOnly);setOriginText('');setOrigin(null);invalidateRoutes();setEditing(true)}}><Bookmark size={17}/>Избранное</button></div>{coordinates(originText)&&<button className="origin-result" onClick={()=>selectOrigin(fromCoordinates(coordinates(originText)!,originText))}><MapPin size={18}/><span>Использовать координаты<br/><small>{originText}</small></span></button>}{(originText.length>1&&!origin||savedOnly)&&<div className="origin-results">{choices.map(p=><button className="origin-result" key={p.id} onClick={()=>selectOrigin(p)}><Search size={17}/><span>{pointName(p)}<small>{pointAddress(p)||`${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`}</small></span></button>)}{!choices.length&&!coordinates(originText)&&<p>Нет совпадений. Выберите точку на карте или введите координаты.</p>}</div>}</div>}
   {!!routes.length&&editing&&<button className="build-route" onClick={()=>setEditing(false)}>Готово</button>}
   </>}
  </>}
  {(busy||(loadingRoads&&!routes.length))&&<div className="route-progress" role="status"><span className="mini-spinner"/><span>{loadingRoads?`Загружаем дороги · ${roadsPercent}%`:'Строим маршрут…'}</span>{loadingRoads&&<i><b style={{width:`${roadsPercent}%`}}/></i>}</div>}
  {error&&<div className="planner-error" role="alert">{error}{error.includes('GPS')&&<a href={siteUrl('/gps-help.html')} target="_blank" rel="noreferrer">Как включить GPS ↗</a>}{origin&&!busy&&<button onClick={()=>setError('')}>Повторить</button>}</div>}
  {status&&!busy&&!routes.length&&<p className="planner-status" role="status">{status}</p>}
  {!!routes.length&&!editing&&!picking&&<><div className="route-variants rc-variants" role="group" aria-label="Варианты маршрута">{routes.map((r,i)=><div key={i} role="button" tabIndex={0} className={'route-option rc-option '+(active===i?'selected':'')} aria-pressed={active===i} onClick={()=>chooseRoute(i)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();chooseRoute(i)}}}><span className="rc-top"><strong>{minutes(r.seconds)>=60?<>{Math.floor(minutes(r.seconds)/60)} <small>ч</small>{minutes(r.seconds)%60?<> {minutes(r.seconds)%60} <small>мин</small></>:null}</>:<>{minutes(r.seconds)} <small>мин</small></>}</strong><span className="rc-eta">→ {new Date(now+r.seconds*1000).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}</span>{active===i&&<button className="demo-navigation" disabled={busy} onClick={e=>{e.stopPropagation();startDemo()}}>Демо</button>}{active===i&&<button className="start-navigation" disabled={busy} onClick={e=>{e.stopPropagation();startNavigation()}}>В путь</button>}</span><span className="rc-sub">{metersText(r.meters)} · {i===0?'Лучший маршрут':`Вариант ${i+1}${minutes(r.seconds)>minutes(routes[0].seconds)?` · +${minutes(r.seconds)-minutes(routes[0].seconds)} мин`:''}`}</span></div>)}</div>{mode==='bus'&&<p className="estimate-note">Это не маршрут автобуса: номеров и расписания на карте нет, время оценено по дорогам.</p>}{mode==='foot'&&route&&route.meters>20000&&<p className="estimate-note">Пешком это очень далеко. Выберите машину или такси.</p>}<details className="route-details"><summary>О маршруте</summary><button className="steps-toggle" onClick={()=>setStepsOpen(!stepsOpen)}><Navigation size={16}/>{stepsOpen?'Скрыть шаги':'Шаги маршрута'}</button><p className="estimate-note">Время приблизительное, без пробок и ограничений поворотов.</p>{mode==='taxi'&&<p className="estimate-note">Стоимость поездки не рассчитывается.</p>}{MODE_NETWORK[mode]!=='car'&&<p className="estimate-note">Маршрут проложен по тротуарам, дорожкам и улицам, где это разрешено.</p>}{(snapGaps.start>30||snapGaps.end>30)&&<p className="estimate-note">{snapGaps.start>30?`От А до дороги: ${metersText(snapGaps.start)}. `:""}{snapGaps.end>30?`От дороги до Б: ${metersText(snapGaps.end)}. Подъезд не найден.`:""}</p>}{cacheStatus&&<p className="cache-status">{cacheStatus}</p>}</details>{stepsOpen&&<ol className="turn-list">{maneuvers.map((m,i)=><li key={i}><span>{m.instruction}</span><small>{metersText(m.metersFromStart)}</small></li>)}</ol>}</>}
  {resultView&&route&&<div className="mode-tabs" role="radiogroup" aria-label="Способ передвижения">{CHIP_ORDER.map(value=>{const secs=value===mode?route.seconds:route.meters/1000/MODE_SPEEDS[value]*3600,t=minutes(secs);return <button key={value} role="radio" aria-checked={mode===value} aria-label={MODE_LABELS[value]} className={mode===value?'chosen':''} onClick={()=>chooseMode(value)}>{modeIcon(value,22)}<span>{value===mode?'':'~'}{t>=60?`${Math.floor(t/60)} ч${t%60?` ${t%60}`:''}`:`${t} мин`}</span></button>})}</div>}
 </section>;
}
