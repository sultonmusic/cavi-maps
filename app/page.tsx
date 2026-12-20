import {bringBack} from '@/lib/account-data';
import {useUser} from '@/lib/user-auth';
import {readMapUrl, mapPath, mapCitySlug} from '../lib/map-url';
'use client';
import {siteUrl} from '@/lib/site-url';
import {locationGranted} from '@/lib/location-permission';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Search,MapPin,Coffee,BedDouble,ShoppingBag,HeartPulse,Landmark,Fuel,Bus,GraduationCap,Ticket} from 'lucide-react';
import ProfilePage from '@/components/profile-page';
import MyPlaces from '@/components/my-places';
import {indexPlaces,searchPlaces,prepareSearch,settlementPlaces,plural,distanceLabel,metersBetween} from '@/lib/place-search';
import {CHIPS,chipOf,kindLabel,focusZoom,type ChipId} from '@/lib/place-kinds.mjs';
import {COUNTRY,cityByName,nearestCity} from '@/lib/cities.mjs';
import {readPrefs,rememberPlace,setHomePlace,type HomeSlot,homePlace,recentPlaces} from '@/lib/profile-store';
import {createStreetIndex,type Road} from '@/lib/street-index';
import {roadPlace,districtPlace,districtAt,type District} from '@/lib/map-places';
import {useRoadRoutes} from '@/lib/use-road-routes';
import {refClass,shieldOf,shownRefs} from '@/lib/road-routes';
import {RoadSign} from '@/components/road-sign';
import {isSignKind} from '@/lib/road-sign';
import RoutePlanner from '@/components/route-planner';
import {useLiveMap,type RoadEdit,type Building,type Review} from '@/lib/live-store';
import PlaceReviews from '@/components/place-reviews';
import {createAtlasGL, composeLabels, baseLabels, type AtlasGL, type AtlasLabel, type BuildingData, type SelectionGeometry, type CityShape} from '@/lib/atlas-gl';
import {isLanes,isOneway} from '@/lib/lanes.mjs';
import {landmarkPlace,landmarkPlaces} from '@/lib/landmarks.mjs';
import {CAVI_PLACES} from '@/lib/cavi-places';
import {poiNearby,poiStyle} from '@/lib/poi-icons.mjs';
import {poiPinSvg} from '@/lib/poi-draw';
import {floorsLabel,floorsOf} from '@/lib/building-ray.mjs';
import {isShaydonKey} from '@/lib/building-pick';
import {onProfileChange,readBuildingDetail} from '@/lib/profile-store';
import {cityAt,inCity} from '@/lib/cities.mjs';
import {CITY_PHOTOS} from '@/lib/city-photos';
import {photoKey,usePlacePhotos} from '@/lib/place-photos';
import PhotoSlider from '@/components/photo-slider';
import {useTownRank} from '@/lib/town-rank';
import {townFacts} from '@/lib/town-facts';
import {roadFacts} from '@/lib/road-facts';
import {townData} from '@/lib/town-data';
import TownRankSheet from '@/components/town-rank-sheet';
import {flushSync} from 'react-dom';
import type {Marker} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import BusinessDetails,{businessPlace} from '@/components/business-details';
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from '@/components/ui/sheet';
import {APP_VERSION} from '@/lib/brand.mjs';
import {useUpdate} from '@/lib/update';
import {useBackLayer,keepUrl} from '@/lib/back';
import Icon,{Needle} from '@/components/cv-icons';
type Place={id:string;lat:number;lon:number;tags:Record<string,string>};
type LabelHit={name:string;kind:string;owner?:string;lat:number;lon:number};
type HouseHit={number:number|string;street:string;label:string;lat:number;lon:number;key?:string;levels?:number;height?:number;stated?:boolean};
/** "улица 87 дом 77", "ул 87, 77" and "87 77" all have to reach the same house. */
const NOISE=/^(дом|д|улица|ул|кӯча|куча|k|№|no)$/;
function terms(value:string){
 return value.toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/[.,;:()"«»/\\-]+/g,' ')
  .split(/\s+/).filter(part=>part&&!NOISE.test(part));
}
function housePlace(hit:HouseHit):Place{
 const title=hit.label||(hit.number?(hit.street?`${hit.street}, дом ${hit.number}`:`Дом ${hit.number}`):'Здание');
 const city=!hit.key||isShaydonKey(hit.key)?'Шайдон':cityAt(hit.lat,hit.lon)?.name;
 const approx=!hit.levels&&hit.stated&&hit.height?floorsOf(hit.height):0;
 return {id:`house:${hit.lat.toFixed(6)},${hit.lon.toFixed(6)}`,lat:hit.lat,lon:hit.lon,
  tags:{name:title,'name:ru':title,'atlas:type':'house',...(city?{'addr:city':city}:{}),
   ...(hit.street?{'atlas:street':hit.street}:{}),...(hit.number?{'atlas:house':String(hit.number)}:{}),
   ...(hit.key?{'atlas:building':hit.key}:{}),...(hit.levels?{'building:levels':String(hit.levels)}:{}),
   ...(approx?{'atlas:levels-approx':String(approx)}:{}),...(hit.stated&&hit.height?{'atlas:height':String(Math.round(hit.height))}:{}),
   // The height the walls are drawn at, stated or not, so the selection can light up the whole house.
   ...(hit.height?{'atlas:drawn-height':String(hit.height)}:{})}};
}
type Tab='search'|'route'|'places'|'profile';
// Inside Cavi Go the map is embedded with ?embed=1: only the search card and category chips, over a full-screen map.
// «?chat=1» (the link in the privacy policy) opens the chat with the operator.
try{if(typeof location!=='undefined'&&new URLSearchParams(location.search).get('chat')){sessionStorage.setItem('cavi:back-to','chat');const clean=new URL(location.href);clean.searchParams.delete('chat');history.replaceState(history.state,'',clean)}}catch{}
const EMBED=typeof location!=='undefined'&&new URLSearchParams(location.search).get('embed')==='1';
if(EMBED&&typeof document!=='undefined')document.documentElement.classList.add('embed');
type Recent={k:'p';id:string;name:string;place:Place}|{k:'q';name:string};
const RECENTS_KEY='cavi:recents';
function loadRecents():Recent[]{try{const v=JSON.parse(localStorage.getItem(RECENTS_KEY)||'[]');return Array.isArray(v)?v.slice(0,8):[]}catch{return[]}}
type Sheet='peek'|'half'|'full';
const SHEET_ORDER:Sheet[]=['peek','half','full'];
const placeKinds:Record<string,string>={village:'Село',hamlet:'Посёлок',town:'Город',city:'Город',neighbourhood:'Микрорайон',district:'Микрорайон',country:'Страна',road:'Улица'};
// Towns (lib/cities.mjs) and category chips (lib/place-kinds.mjs) are the same tables the search and the Profile use.
const COUNTRY_NAME=COUNTRY.name;
const CHIP_ICONS:Record<ChipId,typeof MapPin>={all:MapPin,food:Coffee,shop:ShoppingBag,hotel:BedDouble,health:HeartPulse,fuel:Fuel,bank:Landmark,transport:Bus,edu:GraduationCap,tourism:Ticket};
// The colour of each category's round badge, in the chips and the list.
// Hours of one stretch a day ("24/7", "09:00-18:00", "Tu-Su 08:00-15:00") are judged open or closed; anything else is shown in Russian words.
const DAYS=['Mo','Tu','We','Th','Fr','Sa','Su'],DAYS_RU=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
function hoursText(hours:string){return hours.replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su)\b/g,d=>DAYS_RU[DAYS.indexOf(d)]).replace(/\bPH\b/g,'праздники').replace(/\b(off|closed)\b/g,'выходной')}
function openState(hours?:string):{open:boolean;note:string}|null{
 const h=hours?.trim();if(!h)return null;
 if(h==='24/7')return{open:true,note:'Круглосуточно'};
 const m=/^(?:(?:ежедневно|(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?)[,:]?\s*)?(\d{1,2})[:.](\d{2})\s*[-–]\s*(\d{1,2})[:.](\d{2})$/i.exec(h);if(!m)return null;
 const d=new Date(),today=(d.getDay()+6)%7,first=m[1]?DAYS.indexOf(m[1]):0,last=m[2]?DAYS.indexOf(m[2]):m[1]?first:6;
 if(first>=0&&last>=0&&(today-first+7)%7>(last-first+7)%7)return{open:false,note:`Сегодня выходной · ${hoursText(h)}`};
 const from=+m[3]*60+ +m[4],to=+m[5]*60+ +m[6],now=d.getHours()*60+d.getMinutes(),open=to>from?now>=from&&now<to:now>=from||now<to;
 return{open,note:open?`Закроется в ${m[5]}:${m[6]}`:`Откроется в ${m[3]}:${m[4]}`};
}
const CHIP_COLORS:Record<ChipId,string>={all:'#64748b',food:'#f97316',shop:'#0891b2',hotel:'#7c3aed',health:'#e11d48',fuel:'#2563eb',bank:'#475569',transport:'#16a34a',edu:'#a16207',tourism:'#db2777'};
const cats=CHIPS.map(([id,label])=>[id,label,CHIP_ICONS[id]] as const);
function category(p:Place):ChipId{return chipOf(p.tags)}
const BUSINESS_KINDS:Record<string,string>={food:'Еда',shop:'Магазин',hotel:'Отель',health:'Здоровье',fuel:'АЗС',tourism:'Достопримечательность',service:'Услуги',other:'Организация'};
function placeKind(p:Place){
 const type=p.tags['atlas:type'];
 if(type==='city')return 'Город';
 if(type==='house'){const kind=p.tags['atlas:house']?'Дом':'Здание',exact=Number(p.tags['building:levels'])||0,n=exact||Number(p.tags['atlas:levels-approx'])||0;return n?`${kind} · ${exact?'':'≈ '}${floorsLabel(n)}`:kind}
 if(type==='label')return placeKinds[p.tags['atlas:place']]||'Место';
 if(type==='street')return 'Улица';
 if(type==='route')return p.tags['atlas:ref-status']==='project'?'Дорога · проектный номер':p.tags['atlas:old-ref']?`Дорога · старый номер ${p.tags['atlas:old-ref']}`:'Дорога';
 if(type==='district')return 'Микрорайон';
 if(type==='business')return BUSINESS_KINDS[p.tags['atlas:category']]||'Организация';
 if(p.id.startsWith('point:'))return 'Место на карте';
 if(p.id.startsWith('coord:'))return 'Координаты';
 // The singular word for the place itself («Аптека», «Школа»), not the name of its chip.
 return kindLabel(p.tags);
}
function name(p:Place){return shownRefs(p.tags['name:ru']||p.tags.name||p.tags['name:en']||'Без названия')}
function address(p:Place){return [p.tags['addr:city'],p.tags['atlas:street']||p.tags['addr:street'],p.tags['addr:housenumber']].filter(Boolean).join(', ')}
export default function Home(){
const [shareTo,setShareTo]=useState<{title:string,url:string,manual?:boolean}|null>(null);
const [places,setPlaces]=useState<Place[]>([]),[query,setQuery]=useState(''),[cat,setCat]=useState<ChipId>('all'),[pickHome,setPickHome]=useState<HomeSlot|null>(null),[here,setHere]=useState<{lat:number;lon:number}|null>(null),[locating,setLocating]=useState(false),[notice,setNotice]=useState(''),[selected,setSelected]=useState<Place|null>(null),[error,setError]=useState(''),[ready,setReady]=useState(false),[saved,setSaved]=useState<string[]>([]),[onlySaved,setOnlySaved]=useState(false),[limit,setLimit]=useState(60),[destination,setDestination]=useState<Place|null>(null),[plannerOpen,setPlannerOpen]=useState(false),[navigating,setNavigating]=useState(false);
const live=useLiveMap();
const [baseRoads,setRoads]=useState<Road[]>([]),[baseDistricts,setDistricts]=useState<District[]>([]),[buildingData,setBuildingData]=useState<BuildingData|null>(null),[modelBuildings,setModelBuildings]=useState<Building[]>([]),[modelCity,setModelCity]=useState<CityShape[]>([]),[shippedLabels,setShippedLabels]=useState<AtlasLabel[]>([]),[viewCity,setViewCity]=useState('Шайдон'),[centre,setCentre]=useState<[number,number]>([70.3597068,40.6601966]);
// The admin's street edits as baked into the site (scripts/bake-admin-roads.mjs) show at once; the
// live feed takes over once it is in, so edits made since the last build still appear.
const [bakedRoads,setBakedRoads]=useState<Record<string,RoadEdit>>({});
const roadEdits=useMemo(()=>live.ready?live.state.roads:{...bakedRoads,...live.state.roads},[live.ready,live.state.roads,bakedRoads]);
const roads=useMemo(()=>baseRoads.map(road=>{const edit=roadEdits[road.id];return edit?.name?{...road,name:edit.name,tags:{...road.tags,'atlas:edited':'yes'}}:road}),[baseRoads,roadEdits]);
const districts=useMemo(()=>baseDistricts.map(d=>live.state.districts[d.id]?.name?{...d,name:live.state.districts[d.id].name}:d),[baseDistricts,live.state.districts]);
const businessPlaces=useMemo<Place[]>(()=>live.state.businesses.filter(b=>b.published).map(businessPlace),[live.state.businesses]);
const visiblePlaces=useMemo<Place[]>(()=>[...places,...businessPlaces],[places,businessPlaces]);
const [cardView,setCardView]=useState<{id:string;tab:'info'|'near'|'reviews'|'about'}>({id:'',tab:'info'});
const [immersiveId,setImmersiveId]=useState(''),[fullId,setFullId]=useState('');
const cardLock=useRef(false),flatBearing=useRef(0);
const selectedBusiness=selected?.tags['atlas:business-id']?live.state.businesses.find(b=>b.id===selected.tags['atlas:business-id']&&b.published):undefined;

const streetIndex=useMemo(()=>createStreetIndex(roads),[roads]);
// Whole roads with their numbers (OpenStreetMap's, the admin's, or a Cavi Maps project number) for the shields.
const roadRoutes=useRoadRoutes(roadEdits);
const streetPlaces=useMemo(()=>roads.map(r=>roadPlace(r)).filter((p):p is Place=>!!p),[roads]);
const areaPlaces=useMemo(()=>districts.map(d=>districtPlace(d)),[districts]);
// Towns and villages from the map's own labels, so «Худжанд» or «khujand» is found like any place.
const settlements=useMemo<Place[]>(()=>settlementPlaces(shippedLabels,new Set(places.map(p=>p.id))),[shippedLabels,places]);
const allPlaces=useMemo(()=>[...visiblePlaces,...streetPlaces,...areaPlaces,...roadRoutes.places,...settlements],[visiblePlaces,streetPlaces,areaPlaces,roadRoutes.places,settlements]);
const placeById=useMemo(()=>new Map(allPlaces.map(p=>[p.id,p])),[allPlaces]);
// The ranked search (lib/place-search.ts): its texts are built while the phone is idle, so the first letter answers at once.
const searchIndex=useMemo(()=>indexPlaces(allPlaces),[allPlaces]);
useEffect(()=>{if(!searchIndex.length)return;let stopped=false,timer=0;
 const step=()=>{if(stopped)return;if(prepareSearch(searchIndex,1500)>0)timer=window.setTimeout(step,60)};
 timer=window.setTimeout(step,1200);return()=>{stopped=true;clearTimeout(timer)}},[searchIndex]);
const [aboutOpen,setAboutOpen]=useState(false),[sheet,setSheet]=useState<Sheet>(EMBED||(typeof matchMedia==='function'&&matchMedia('(max-width:760px)').matches)?'peek':'half'),[tab,setTab]=useState<Tab>('search'),[recents,setRecents]=useState<Recent[]>(loadRecents),searchRef=useRef<HTMLInputElement>(null),touched=useRef(false),cardAtDown=useRef(false),cardClosedAt=useRef(0),[tilted,setTilted]=useState(false),placeDrag=useRef<number|null>(null);
const cityAreas=useRef<Record<string,SelectionGeometry>>({}),atlas=useRef<AtlasGL|null>(null),node=useRef<HTMLDivElement>(null),sheetNode=useRef<HTMLElement>(null),drag=useRef<{y:number;height:number;from:number;moved:boolean}|null>(null),destinationMarker=useRef<Marker|null>(null),locationMarker=useRef<Marker|null>(null),pointIndex=useRef(new Map<string,Place>()),houseShape=useRef<SelectionGeometry|null>(null),routePick=useRef<((p:Place)=>boolean)|null>(null),pointHandler=useRef<(p:Place,label?:LabelHit)=>void>(()=>{});
useEffect(()=>{let cancelled=false;try{setSaved(JSON.parse(localStorage.getItem('atlas-saved')||'[]'))}catch{}fetch(siteUrl('/places.json')).then(r=>{if(!r.ok)throw Error();return r.json()}).then(data=>{if(!cancelled){let custom:Place[]=[];try{const value=JSON.parse(localStorage.getItem('atlas-custom-points')||'[]');if(Array.isArray(value))custom=value.filter(p=>(p?.id?.startsWith('point:')||p?.id?.startsWith('house:'))&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&p.tags)}catch{}{const known=new Set((data as Place[]).map(p=>p.id));setPlaces([...(data as Place[]),...landmarkPlaces().filter(p=>!known.has(p.id)),...CAVI_PLACES,...custom])}}}).catch(()=>setError('Не удалось загрузить места. Обновите страницу.'));
fetch(siteUrl('/streets.json')).then(r=>{if(!r.ok)throw Error();return r.json()}).then(d=>{if(!cancelled)setRoads(d.roads.map((road:Road)=>road.name||road.ref?{...road,name:road.name&&shownRefs(road.name),ref:road.ref&&shownRefs(road.ref)}:road))}).catch(()=>{if(!cancelled)setError('Названия улиц не загрузились. Обновите страницу.')});
fetch(siteUrl('/admin-roads.json')).then(r=>r.ok?r.json():null).then(d=>{if(!cancelled&&d?.roads)setBakedRoads(d.roads)}).catch(()=>{});
fetch(siteUrl('/city-boundaries.json')).then(r=>r.ok?r.json():null).then(d=>{if(!cancelled&&d)cityAreas.current=d}).catch(()=>{});
fetch(siteUrl('/districts.json')).then(r=>r.ok?r.json():null).then(d=>{if(!cancelled&&d)setDistricts(d.districts)}).catch(()=>{});
fetch(siteUrl('/shaydon-buildings.json')).then(r=>r.ok?r.json():null).then(d=>{if(!cancelled&&d)setBuildingData(d)}).catch(()=>{});
fetch(siteUrl('/cavi-city.json')).then(r=>r.ok?r.json():null).then(d=>{if(!cancelled&&Array.isArray(d?.objects))setModelCity(d.objects)}).catch(()=>{});
fetch(siteUrl('/cavi-buildings.json')).then(r=>r.ok?r.json():null).then(d=>{if(!cancelled&&Array.isArray(d?.buildings))setModelBuildings(d.buildings)}).catch(()=>{});
fetch(siteUrl('/shaydon-osm-buildings.json')).then(r=>r.ok?r.json():null).then(d=>{if(!cancelled&&d)atlas.current?.setOsmBuildings(d.buildings)}).catch(()=>{});
baseLabels().then(list=>{if(!cancelled)setShippedLabels(list)}).catch(()=>{if(!cancelled)setError('Названия не загрузились. Обновите страницу.')});
if(node.current){atlas.current=createAtlasGL(node.current,setError,{plots:true});atlas.current.setBuildingDetail(readBuildingDetail());
 try{const last=JSON.parse(localStorage.getItem('atlas-view')||'null');
  if(last&&Number.isFinite(last.center?.[0])&&Number.isFinite(last.center?.[1]))
   atlas.current.map.jumpTo({center:last.center,zoom:last.zoom??15,bearing:last.bearing??0,pitch:last.pitch??0})}catch{}
 const shared=readMapUrl();if(shared)atlas.current.map.jumpTo(shared);
 else{
  // Profile settings: open in the reader's own town, and in 3D, unless a link names the spot to show.
  const prefs=readPrefs(),home=prefs.openInHomeCity&&prefs.homeCity?cityByName(prefs.homeCity):undefined;
  if(home)atlas.current.map.jumpTo({center:[home.lon,home.lat],zoom:home.zoom,bearing:0,pitch:0});
  if(prefs.start3d)atlas.current.map.jumpTo({pitch:60,zoom:Math.max(atlas.current.map.getZoom(),17)})}
 setReady(true);atlas.current.ready.catch(()=>{if(!cancelled)setError('Не удалось загрузить карту. Обновите страницу.')})}
return()=>{cancelled=true;destinationMarker.current?.remove();locationMarker.current?.remove();atlas.current?.destroy();atlas.current=null}},[]);
const openedByLink=useRef(typeof location!=='undefined'&&!!readMapUrl());
// A shared place (?p) opens as if it had been tapped. Read before the first map move rewrites the address.
const wanted=useRef<ReturnType<typeof readMapUrl>>(typeof location!=='undefined'&&new URLSearchParams(location.search).has('p')?readMapUrl():null);
useEffect(()=>{if(!ready||EMBED||!navigator.geolocation)return;
 let first=false;try{first=!localStorage.getItem('cavi:located')&&!openedByLink.current&&!readPrefs().openInHomeCity}catch{}
 const find=()=>navigator.geolocation.getCurrentPosition(position=>{const instance=atlas.current,{longitude:lon,latitude:lat}=position.coords;
  if(!instance||lon<66||lon>76.5||lat<35.5||lat>42)return;
  setHere({lat,lon});locationMarker.current?.remove();locationMarker.current=instance.marker('<span class="here-dot"></span>','here-marker','center').setLngLat([lon,lat]).addTo(instance.map);
  if(first&&!touched.current)instance.map.jumpTo({center:[lon,lat],zoom:15});
  try{localStorage.setItem('cavi:located','1')}catch{}},()=>{},{timeout:15000,maximumAge:60000});
 // Never asks on its own: the dialog comes only from a press on «Где я».
 void locationGranted().then(ok=>{if(ok)find()});
},[ready]);
// What the account put aside at sign-out comes back when it signs in again.
const {user:account}=useUser();
useEffect(()=>{if(account&&bringBack(account.uid))location.reload()},[account]);
useEffect(()=>{const restore=()=>{const shared=readMapUrl();if(shared)atlas.current?.map.jumpTo(shared)};window.addEventListener('popstate',restore);return()=>window.removeEventListener('popstate',restore)},[]);
useEffect(()=>{const parentOrigin=new URLSearchParams(location.search).get('parentOrigin');if(!ready||!parentOrigin||window.parent===window)return;
 const receive=(event:MessageEvent)=>{if(event.source!==window.parent||event.origin!==parentOrigin||event.data?.type!=='cavi:route')return;
 const coordinates=event.data.coordinates;if(!Array.isArray(coordinates)||coordinates.length<2||coordinates.length>50000||coordinates.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)||p[0]<66||p[0]>76.5||p[1]<35.5||p[1]>42))return;
 const instance=atlas.current;if(!instance)return;instance.ready.then(()=>{if(atlas.current!==instance)return;const map=instance.map,data={type:'Feature' as const,properties:{},geometry:{type:'LineString' as const,coordinates}};
 const source=map.getSource('partner-route') as import('maplibre-gl').GeoJSONSource|undefined;if(source)source.setData(data);else{map.addSource('partner-route',{type:'geojson',data});map.addLayer({id:'partner-route',type:'line',source:'partner-route',paint:{'line-color':'#2563eb','line-width':6}})}
 const bounds=coordinates.reduce((b,p)=>[Math.min(b[0],p[0]),Math.min(b[1],p[1]),Math.max(b[2],p[0]),Math.max(b[3],p[1])],[Infinity,Infinity,-Infinity,-Infinity]);map.fitBounds([[bounds[0],bounds[1]],[bounds[2],bounds[3]]],{padding:50});}).catch(()=>{});
 };window.addEventListener('message',receive);window.parent.postMessage({type:'cavi:ready'},parentOrigin);return()=>window.removeEventListener('message',receive)},[ready]);
useEffect(()=>{if(buildingData)atlas.current?.setBuildings(buildingData)},[buildingData]);
// Profile switch «Подробные здания»: windows, roofs and street trees close in.
useEffect(()=>onProfileChange(()=>atlas.current?.setBuildingDetail(readBuildingDetail())),[]);
const roadNames=useMemo(()=>Object.fromEntries(Object.values(roadEdits).filter(edit=>edit.name?.trim()).map(edit=>[edit.roadId,edit.name!.trim()])),[roadEdits]);
const districtNames=useMemo(()=>Object.fromEntries(Object.values(live.state.districts).filter(edit=>edit.name?.trim()).map(edit=>[edit.districtId,edit.name.trim()])),[live.state.districts]);
const pavedRoads=useMemo(()=>Object.values(roadEdits).filter(edit=>isLanes(edit.asphalt)).map(edit=>{const road=baseRoads.find(item=>item.id===edit.roadId);
 // Beside houses the street narrows as scripts/fit-asphalt-to-houses.mjs measured for the baked lane count.
 const baked=bakedRoads[edit.roadId] as (RoadEdit&{narrow?:number[][]})|undefined,narrow=baked?.asphalt===edit.asphalt?baked?.narrow:undefined;
 return {id:edit.roadId,asphalt:edit.asphalt as number,oneway:isOneway(road?.tags),coordinates:road?.coordinates??[],...(narrow?{narrow}:{})}}).filter(road=>road.coordinates.length>1),[roadEdits,baseRoads,bakedRoads]);
useEffect(()=>{atlas.current?.setLabels(composeLabels(shippedLabels,{roads:baseRoads,districts:baseDistricts,roadNames,districtNames,buildings:live.state.buildings}))},[shippedLabels,baseRoads,baseDistricts,roadNames,districtNames,live.state.buildings]);
useEffect(()=>{atlas.current?.setLiveRoads(pavedRoads)},[pavedRoads]);
useEffect(()=>{if(ready)atlas.current?.setRoadRoutes(roadRoutes.routes)},[ready,roadRoutes.routes]);
// Cavi Maps' own approximate models (public/cavi-buildings.json) draw under the admin's buildings; an admin edit with the same id wins.
useEffect(()=>{const own=new Set(live.state.buildings.map(b=>b.id));atlas.current?.setAdminBuildings([...modelBuildings.filter(b=>!own.has(b.id)),...live.state.buildings])},[live.state.buildings,modelBuildings]);
useEffect(()=>{atlas.current?.setBuildingInfo(live.state.buildingInfo)},[live.state.buildingInfo]);
// Cavi Maps' own landscaping (public/cavi-city.json: fences, paths, lawns) draws with the admin's objects; an admin object with the same id wins.
useEffect(()=>{const own=new Set(live.state.cityObjects.map(o=>o.id));atlas.current?.setCityObjects([...modelCity.filter(o=>!own.has(o.id)),...live.state.cityObjects])},[live.state.cityObjects,modelCity]);
useEffect(()=>{
 const refresh=(p:Place|null)=>{if(!p)return p;const business=p.id.startsWith('business:');if(business&&(!live.ready||!live.connected))return p;const fresh=allPlaces.find(item=>item.id===p.id);if(fresh){const unchanged=JSON.stringify(fresh.tags)===JSON.stringify(p.tags)&&(!business||fresh.lat===p.lat&&fresh.lon===p.lon);return unchanged?p:business?fresh:{...p,tags:fresh.tags}}return business?null:p};
 setSelected(refresh);const next=refresh(destination);if(next!==destination){setDestination(next);if(!next){setPlannerOpen(false);setNavigating(false)}}
},[allPlaces,live.ready,live.connected]);
// A town's own outline (OpenStreetMap), when the map has one: a tap on the town's name or anywhere inside it at a town-wide zoom opens the town.
function inPolygon(x:number,y:number,ring:number[][]){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i],b=ring[j];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside}return inside}
function inArea(area:SelectionGeometry,lon:number,lat:number){const polygons=area.type==='Polygon'?[area.coordinates]:area.type==='MultiPolygon'?area.coordinates:[];return polygons.some(rings=>inPolygon(lon,lat,rings[0])&&!rings.slice(1).some(ring=>inPolygon(lon,lat,ring)))}
function areaBox(area:SelectionGeometry):[[number,number],[number,number]]{const points=(area.type==='Polygon'?area.coordinates.flat():area.type==='MultiPolygon'?area.coordinates.flat(2):[]) as number[][];let w=180,s=90,e=-180,n=-90;for(const [x,y] of points){w=Math.min(w,x);e=Math.max(e,x);s=Math.min(s,y);n=Math.max(n,y)}return [[w,s],[e,n]]}
function cityPlace(name:string):Place|null{const city=cityByName(name);if(!city||!cityAreas.current[name])return null;return {id:'city:'+name,lat:city.lat,lon:city.lon,tags:{name,'name:ru':name,'atlas:type':'city','atlas:region':city.region}}}
// A town or a village is a whole area, not a door: its card starts small and the map stays in the hand.
function isSettlement(p:Place){return p.tags['atlas:type']==='city'||(p.tags['atlas:type']==='label'&&['city','town','village','hamlet'].includes(p.tags['atlas:place']))}
function cityHere(lat:number,lon:number):string|null{for(const name of Object.keys(cityAreas.current)){if(inArea(cityAreas.current[name] as SelectionGeometry,lon,lat))return name}return null}
// The zoom at which the town's whole outline fills the screen. A tap inside it opens the town only up to
// about that zoom; closer in, where its streets and quarters read, the tap is about the place itself.
function townZoom(name:string){const map=atlas.current?.map;if(!map)return 0;return map.cameraForBounds(areaBox(cityAreas.current[name] as SelectionGeometry),{padding:{top:90,left:24,right:24,bottom:Math.min(300,(map.getCanvas().clientHeight||700)*.42)}})?.zoom??0}
// The town stays above its card, which is taller with a photograph.
function fitTown(town:string,pictured:boolean){const map=atlas.current?.map,area=cityAreas.current[town] as SelectionGeometry|undefined;if(!map||!area)return;
 const h=map.getCanvas().clientHeight||700,room=window.innerWidth>700?Math.min(300,h*.42):Math.min(pictured?390:260,h*.48);
 map.fitBounds(areaBox(area),{padding:{top:90,left:24,right:24,bottom:room},maxZoom:16,duration:600})}
function choosePoint(p:Place,label?:LabelHit):boolean|void{
 // The name of a town with an outline, or a tap inside the outline from town-wide zoom: the town fits the screen with its border.
 const zoomNow=atlas.current?.map.getZoom()||16;
 const town=!label&&isSettlement(p)&&cityAreas.current[p.tags.name]?p.tags.name:null;
 if(p.id.startsWith('point:')||label||town){const named=town??(label&&label.kind!=='road'&&label.kind!=='house'&&cityAreas.current[label.name]?label.name:null),here=!named&&p.id.startsWith('point:')&&!label?cityHere(p.lat,p.lon):null,inside=here&&zoomNow<=townZoom(here)+.35?here:null,city=cityPlace(named||inside||'');
  if(city&&!pickedHome(city)&&!routePick.current?.(city)){setSheet('peek');setDestination(city);if(tab==='route'||plannerOpen||wantRoute.current){wantRoute.current=false;setTab('route');setSelected(null);setPlannerOpen(true)}else{setPlannerOpen(false);setSelected(city)}
   fitTown(city.tags.name,!!CITY_PHOTOS[city.tags.name]);return true}}
 if(label?.kind==='route'&&label.owner){const route=roadRoutes.place(label.owner,undefined,{lat:p.lat,lon:p.lon});if(route)p=route}
 else if(label&&p.id.startsWith('point:')){
  const road=label.owner?streetIndex.byId.get(label.owner):undefined,area=label.owner?districts.find(d=>d.id===label.owner):undefined,tapped={lat:p.lat,lon:p.lon},named=road?roadPlace(road,tapped):null;
  p=named||(area?districtPlace(area,tapped):{id:`label:${label.kind}:${p.lat.toFixed(5)},${p.lon.toFixed(5)}`,lat:p.lat,lon:p.lon,tags:{name:label.name,'name:ru':label.name,'atlas:type':'label','atlas:place':label.kind}});
 }
 else if(p.id.startsWith('point:')&&!saved.includes(p.id)&&(atlas.current?.map.getZoom()||16)>=12.5){const metersPerPixel=156543*Math.cos(p.lat*Math.PI/180)/2**(atlas.current?.map.getZoom()||16);const hit=streetIndex.nearest(p.lat,p.lon,Math.max(8,Math.min(45,metersPerPixel*18)));if(hit){p=roadPlace(hit.road,{lat:p.lat,lon:p.lon})!}else{const district=districtAt(districts,p.lat,p.lon);if(district)p=districtPlace(district,{lat:p.lat,lon:p.lon})}}if(!pickedHome(p)&&routePick.current?.(p))return;setSheet('peek');setDestination(p);
 // On the route tab, or while a route is being planned, a tap names point B and planning carries on.
 if(tab==='route'||plannerOpen||wantRoute.current){wantRoute.current=false;setTab('route');setSelected(null);setPlannerOpen(true)}else{setPlannerOpen(false);setSelected(p)}
 atlas.current?.reveal(p.lat,p.lon,{top:70,bottom:Math.min(260,(atlas.current.map.getCanvas().clientHeight||500)*.45)})}
pointHandler.current=choosePoint;
useEffect(()=>{if(roads.length&&selected?.id.startsWith('point:')&&!plannerOpen)choosePoint(selected)},[streetIndex]);
// A folded sheet cannot be scrolled, so it must not stay scrolled past its own search field.
useEffect(()=>{if(sheet==='peek')sheetNode.current?.querySelector('.cv-sheet-body')?.scrollTo(0,0)},[sheet]);
useEffect(()=>{sheetNode.current?.querySelector('.cv-sheet-body')?.scrollTo(0,0)},[query,cat]);
// The night filter dims the whole canvas, so the route takes colours that survive it.
useEffect(()=>{const map=atlas.current?.map;if(!ready||!map)return;
 const paint=()=>{const dark=document.documentElement.dataset.theme==='dark';for(const [id,day,night] of [['route-active','#12ad50','#00ffff'],['route-remaining','#2f6bff','#00a2ff'],['route-connector','#12ad50','#00ffff'],['route-outline','#ffffff','#000000']])if(map.getLayer(id))map.setPaintProperty(id,'line-color',dark?night:day)};
 paint();map.once('idle',paint);const watch=new MutationObserver(paint);watch.observe(document.documentElement,{attributeFilter:['data-theme']});
 return()=>{watch.disconnect();map.off('idle',paint)}},[ready]);
function beginRoute(p:Place){setSheet('peek');setDestination(p);setSelected(null);setPlannerOpen(true)}
useEffect(()=>{const instance=atlas.current;if(!ready||!instance)return;
 // Any touch on the map itself means the reader wants to see the map.
 const collapse=()=>setSheet('peek');
 const surface=instance.map.getCanvasContainer();
 surface.addEventListener('pointerdown',collapse);
 const handler=(event:any)=>{if(cardLock.current)return;const hit=instance.pick(event);
  if(hit.kind==='point'){const known=pointIndex.current.get(hit.id)??landmarkPlace(hit.id);if(known){pointHandler.current(known);return}}
  if(hit.kind==='house'){houseShape.current=hit.shape;pointHandler.current(housePlace(hit));return}
  const p:Place={id:`point:${event.lngLat.lat.toFixed(7)},${event.lngLat.lng.toFixed(7)}`,lat:event.lngLat.lat,lon:event.lngLat.lng,tags:{name:'Точка на карте'}};
  pointHandler.current(p,hit.kind==='label'?hit.label:undefined)};
 instance.map.on('click',handler);
 return()=>{instance.map.off('click',handler);surface.removeEventListener('pointerdown',collapse)}},[ready]);
// The whole town on its card needs no pin; as point B of a route it gets one like any place.
const wholeTown=destination?.tags['atlas:type']==='city'&&selected?.id===destination.id;
useEffect(()=>{destinationMarker.current?.remove();destinationMarker.current=null;
 // The place's own disc steps aside under the pin, and the pin carries its pictogram instead.
 atlas.current?.setPointFocus(destination?.id??null);
 const instance=atlas.current;if(!ready||!instance||!destination||wholeTown)return;
 const pin=instance.marker(poiPinSvg(poiStyle(destination.id,destination.tags).icon),'route-pin-wrap');
 pin.setLngLat([destination.lon,destination.lat]).addTo(instance.map);
 // A building's pin stands on its roof, not on the ground inside it.
 const lift=destination.tags['atlas:type']==='house'?Number(destination.tags['atlas:height'])||0:0;
 const follow=lift>4?()=>pin.setOffset(instance.liftOffset(destination.lon,destination.lat,lift)):null;
 if(follow){follow();instance.map.on('move',follow)}
 pin.getElement().addEventListener('click',()=>pointHandler.current(destination));
 destinationMarker.current=pin;return()=>{if(follow)instance.map.off('move',follow)}},[destination,ready,wholeTown]);
useEffect(()=>{const instance=atlas.current;if(!instance)return;
 let shape:SelectionGeometry|null=null;
 if(selected?.tags['atlas:type']==='street'){const road=streetIndex.byId.get(selected.tags['atlas:road-id']);if(road)shape={type:'LineString',coordinates:road.coordinates}}
 else if(selected?.tags['atlas:type']==='district'){const area=districts.find(item=>item.id===selected.tags['atlas:district-id']);if(area)shape=area.geometry as SelectionGeometry}
 else if(selected?.tags['atlas:type']==='city'){shape=(cityAreas.current[selected.tags.name]??null) as SelectionGeometry|null}
 else if(selected?.tags['atlas:type']==='house'){shape=houseShape.current}
 else if(selected?.tags['atlas:type']==='route'){shape=roadRoutes.shape(selected.tags['atlas:route-id'],selected.tags['atlas:route-name'])}
 // A whole road lights up along its own asphalt: the map draws each of its ways it knows lane by lane.
 const routeWays=selected?.tags['atlas:type']==='route'?roadRoutes.byId.get(selected.tags['atlas:route-id'])?.ways.filter(way=>!selected.tags['atlas:route-name']||way.name===selected.tags['atlas:route-name']).map(way=>way.id):undefined;
 const street=selected?.tags['atlas:type']==='street';
 // A street lights up on the side that was tapped; a house lights up whole, as tall as it is drawn.
 const extra=street&&selected?{at:[selected.lon,selected.lat] as [number,number]}
  :selected?.tags['atlas:type']==='house'?{height:Number(selected.tags['atlas:drawn-height'])||0}
  :routeWays?.length?{ways:routeWays}:undefined;
 instance.setSelection(shape,street?selected.tags['atlas:road-id']:undefined,extra)},[selected,ready,streetIndex,districts,roadRoutes]);
useEffect(()=>{if(window.isSecureContext&&'serviceWorker' in navigator)navigator.serviceWorker.register(siteUrl('/sw.js')).catch(()=>{})},[]);
// Every numbered footprint, searchable by street and number.
const houseIndex=useMemo(()=>{
 const data=buildingData;
 if(!data?.number?.length)return [] as {words:string[];place:Place}[];
 const [originLon,originLat]=data.origin,scale=data.scale,out:{words:string[];place:Place}[]=[];
 for(let i=0;i<data.buildings.length;i++){
  const house=data.number[i];if(!house)continue;
  const flat=data.buildings[i];let x=0,y=0,sumLon=0,sumLat=0,count=0;
  for(let j=0;j<flat.length;j+=2){x+=flat[j];y+=flat[j+1];sumLon+=originLon+x/scale;sumLat+=originLat+y/scale;count++}
  const lon=sumLon/count,lat=sumLat/count,slot=data.street?.[i]??-1;
  const street=slot>=0?data.streets?.[slot]:undefined,number=`${house}${data.letter?.[i]??''}`;
  out.push({words:terms(`${street||''} ${number}`),place:housePlace({number,street:street||'',label:'',lat,lon})});
 }
 // The houses Cavi Maps drew itself carry their own numbers.
 for(const own of modelBuildings){if(!own.number||!own.street)continue;
  const ring=own.geometry.coordinates[0].slice(0,-1),lon=ring.reduce((sum,p)=>sum+p[0],0)/ring.length,lat=ring.reduce((sum,p)=>sum+p[1],0)/ring.length;
  out.push({words:terms(`${own.street} ${own.number}`),place:housePlace({number:own.number,street:own.street,label:'',lat,lon})})}
 return out;
},[buildingData,modelBuildings]);
// Houses by street and number, for the search list and for point A of a route.
const findHouses=useCallback((text:string,limit:number)=>{
 const wanted=terms(text);
 if(!wanted.length||!houseIndex.length)return [] as Place[];
 // «Махалля 63 дом 21» means that order, not mahalla 21: a match as written comes before the others.
 const typed=` ${wanted.join(' ')} `,exact=(words:string[])=>` ${words.join(' ')} `.includes(typed)?0:1;
 return houseIndex.filter(entry=>wanted.every(part=>entry.words.some(word=>word.startsWith(part))))
  .sort((a,b)=>exact(a.words)-exact(b.words)).slice(0,limit).map(entry=>entry.place);
},[houseIndex]);
const houseMatches=useMemo(()=>findHouses(query,40),[query,findHouses]);
// Browsing lists the town on screen nearest first; a query searches the whole country, best match first.
const filtered=useMemo<Place[]>(()=>{const options={query,chip:cat,savedOnly:onlySaved?saved:null,city:viewCity===COUNTRY_NAME?null:cityByName(viewCity)??null,
 // «Рядом» is measured from where I am while the map shows my own area; looking at another town, from there.
 centre:here&&metersBetween(here,{lat:centre[1],lon:centre[0]})<30000?{lat:here.lat,lon:here.lon}:{lat:centre[1],lon:centre[0]}};
 const found=searchPlaces(searchIndex,options);
 // A chip left on from before («Еда») does not hide a school typed later: then every kind is searched.
 return !found.length&&query.trim()&&cat!=='all'?searchPlaces(searchIndex,{...options,chip:'all'}):found},[searchIndex,query,cat,viewCity,onlySaved,saved,centre,here]);
// Streets and places first, then the houses that match the same words.
const streetOnly=useMemo<Place[]>(()=>{const street=query.trim().replace(/[\s,]+\d+\s*[а-яa-z]?$/i,'');
 return filtered.length||houseMatches.length||!street||street===query.trim()?[]:searchPlaces(searchIndex,{query:street,chip:'all',savedOnly:null,city:viewCity===COUNTRY_NAME?null:cityByName(viewCity)??null,centre:{lat:centre[1],lon:centre[0]}}).filter(p=>p.tags['atlas:type']==='street')},[searchIndex,query,filtered,houseMatches,viewCity,centre]);
const results=useMemo(()=>streetOnly.length?streetOnly:houseMatches.length?[...filtered,...houseMatches]:filtered,[streetOnly,houseMatches,filtered]);
// A category picked on the map comes close to its nearest places, around me when I am in the town, without street or road numbers.
const filteredNow=useRef(filtered);filteredNow.current=filtered;
const sheetNow=useRef(sheet),hereNow=useRef(here);sheetNow.current=sheet;hereNow.current=here;
useEffect(()=>{const instance=atlas.current,map=instance?.map;if(!instance||!map)return;
 const only=cat!=='all'&&!query.trim()&&!onlySaved;
 instance.setTidy(only);
 if(!only||viewCity===COUNTRY_NAME)return;
 const town=cityByName(viewCity),area=cityAreas.current[viewCity] as SelectionGeometry|undefined;
 const pts=filteredNow.current.filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&(!town||inCity(town,p.lat,p.lon)));
 const me=hereNow.current,onSpot=!!(me&&area&&inArea(area,me.lon,me.lat));
 const centre:[number,number]|null=onSpot?[me!.lon,me!.lat]:town?[town.lon,town.lat]:pts.length?[pts[0].lon,pts[0].lat]:null;
 if(!centre)return;
 const h=map.getCanvas().clientHeight||700,bottom=sheetNow.current==='peek'?200:Math.round(h*.68),padding={top:70,bottom,left:40,right:70};
 // The view holds me (or the middle of town) and the three nearest of the town, as close as they allow.
 const near=[...pts].sort((a,b)=>Math.hypot(a.lon-centre[0],a.lat-centre[1])-Math.hypot(b.lon-centre[0],b.lat-centre[1])).slice(0,3);
 if(near.length){const lons=[centre[0],...near.map(p=>p.lon)],lats=[centre[1],...near.map(p=>p.lat)];
  const cam=map.cameraForBounds([[Math.min(...lons),Math.min(...lats)],[Math.max(...lons),Math.max(...lats)]],{padding,maxZoom:16});
  if(cam?.center){map.easeTo({center:cam.center,zoom:cam.zoom,bearing:0,pitch:0,duration:600});return}}
 // None of the kind in this town: the whole town, as the profile opens it.
 const fit=area?townZoom(viewCity):0;
 map.easeTo({center:centre,zoom:fit>=8?fit:(town?.zoom??16)-1.6,bearing:0,pitch:0,offset:[0,(padding.top-padding.bottom)/2],duration:600})},[cat,viewCity]);
useEffect(()=>{const instance=atlas.current;if(!ready||!instance)return;
 const settle=()=>{const centre=instance.map.getCenter();
  setCentre(current=>current[0]===centre.lng&&current[1]===centre.lat?current:[centre.lng,centre.lat]);
  // Far out the map shows the country, whatever town happens to be under its middle.
  const next=instance.map.getZoom()<9?COUNTRY_NAME:cityAt(centre.lat,centre.lng)?.name??COUNTRY_NAME;
  setViewCity(current=>current===next?current:next);
  const sharedUrl=new URL(location.href);sharedUrl.pathname=mapPath(centre.lat,centre.lng,next);sharedUrl.searchParams.set('z',String(Math.round(instance.map.getZoom()*100)/100));sharedUrl.searchParams.delete('p');history.replaceState(history.state,'',sharedUrl);keepUrl(sharedUrl.href);
  const parentOrigin=new URLSearchParams(location.search).get('parentOrigin');if(parentOrigin&&window.parent!==window)window.parent.postMessage({type:'cavi:view',lat:centre.lat,lon:centre.lng,zoom:instance.map.getZoom(),city:mapCitySlug(next)},parentOrigin);
  setTilted(instance.map.getPitch()>10);
  try{localStorage.setItem('atlas-view',JSON.stringify({center:[centre.lng,centre.lat],zoom:instance.map.getZoom(),bearing:instance.map.getBearing(),pitch:instance.map.getPitch()}))}catch{}};
 instance.map.on('moveend',settle);settle();
 return()=>{instance.map.off('moveend',settle)}},[ready]);
/** Tilt into the 3D view and back. Houses only stand up from zoom 15, so 3D also brings the map close enough to see them. */
function toggle3d(){const map=atlas.current?.map;if(!map)return;const flat=map.getPitch()<=10;
 map.easeTo({pitch:flat?60:0,zoom:flat?Math.max(map.getZoom(),17):map.getZoom(),duration:600})}
// Only the places around what is on screen get a disc and a name: the 300 nearest, and the nearest
// hundred important ones beyond them, so a zoomed-out view is not empty past the nearest cluster.
// Streets, districts and numbered roads are not places with a door: the map names them without a disc.
const PLAIN_ICONS=new Set(['signpost','map-pinned','route']);
const nearbyPoints=useMemo(()=>poiNearby(results,centre[0],centre[1]),[results,centre]);
useEffect(()=>{setLimit(60);pointIndex.current=new Map(results.map(p=>[p.id,p]));
 // Browsing, far-out zooms keep to the important places; a search, a chip or the saved list shows every match.
 const searching=!!query.trim()||cat!=='all'||onlySaved;
 atlas.current?.setPoints(nearbyPoints.map(p=>{const style=poiStyle(p.id,p.tags);return {id:p.id,lat:p.lat,lon:p.lon,name:name(p),category:category(p),icon:style.icon,rank:searching?0:style.rank,plain:PLAIN_ICONS.has(style.icon),plainZoom:style.icon==='signpost'?16:style.icon==='route'?14:13}}))},[results,nearbyPoints,ready,query,cat,onlySaved]);
function sheetOffset(state:Sheet,height:number){return state==='full'?0:state==='half'?height*(kb?0.22:0.34):Math.max(0,height-74)}
function gripDown(event:React.PointerEvent<HTMLElement>,capture=true){
 const element=sheetNode.current;if(!element)return;
 const height=element.getBoundingClientRect().height;
 drag.current={y:event.clientY,height,from:sheetOffset(sheet,height),moved:false};
 element.style.transition='none';if(capture)event.currentTarget.setPointerCapture(event.pointerId);
}
function gripMove(event:PointerEvent){
 const state=drag.current,element=sheetNode.current;if(!state||!element)return;
 if(Math.abs(event.clientY-state.y)>6)state.moved=true;
 if(!state.moved)return;
 const offset=Math.max(0,Math.min(state.height-90,state.from+event.clientY-state.y));
 element.style.transform=`translateY(${offset}px)`;
}
function gripUp(){
 const state=drag.current,element=sheetNode.current;if(!state||!element)return;
 drag.current=null;element.style.transition='';
 if(!state.moved){element.style.transform='';return}
 const current=new DOMMatrixReadOnly(getComputedStyle(element).transform).m42;
 const nearest=SHEET_ORDER.reduce((best,option)=>
  Math.abs(sheetOffset(option,state.height)-current)<Math.abs(sheetOffset(best,state.height)-current)?option:best,SHEET_ORDER[0]);
 element.style.transform='';setSheet(nearest);
}
useEffect(()=>{window.addEventListener('pointermove',gripMove);window.addEventListener('pointerup',gripUp);
 return()=>{window.removeEventListener('pointermove',gripMove);window.removeEventListener('pointerup',gripUp)}});
// A place with no address tags still stands on a street.
function placeAddress(p:Place){
 // A town or a village is told apart by its region, not by the street nearest to its label.
 if(p.tags['atlas:type']==='label'||p.tags['atlas:type']==='city'){const region=p.tags['atlas:region']||nearestCity(p.lat,p.lon)?.city.region;return region||`${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`}
 // A street is told from its namesakes by the town it is in, or the nearest one.
 if(p.tags['atlas:type']==='street'&&(!p.tags['addr:city']||p.tags['addr:city']==='Таджикистан')){const town=cityAt(p.lat,p.lon)?.name,near=town?null:nearestCity(p.lat,p.lon)?.city.name;if(town||near)return town||`около г. ${near}`}
 const known=address(p);
 // A building off Shaydon's numbered streets still stands on a street: its town and the nearest one.
 if(known&&(p.tags['atlas:type']!=='house'||p.tags['atlas:street']))return known;
 const hit=streetIndex.nearest(p.lat,p.lon,90);
 const street=shownRefs(hit?.road.name||hit?.road.ref||'');
 return street?[p.tags['addr:city'],street].filter(Boolean).join(', '):known||`${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`;
}
// A house or a shop comes close; a town, a road or a micro-district opens at the zoom that shows it whole.
function open(p:Place){if(choosePoint(p))return;const map=atlas.current?.map;if(!map)return;const zoom=focusZoom(p.tags);
 map.easeTo({center:[p.lon,p.lat],zoom:zoom>=17?Math.max(zoom,map.getZoom()):zoom,duration:400})}
// The lists of places arrive one after another, so the shared one is looked for as they do; a spot that
// matches nothing is opened as a point after a few seconds.
useEffect(()=>{const link=wanted.current;if(!ready||!link)return;const [lon,lat]=link.center,spot={lat,lon};
 let found:Place|undefined,near=12;for(const p of allPlaces){if(Math.abs(p.lat-lat)>.001||Math.abs(p.lon-lon)>.001)continue;const m=metersBetween(spot as Place,p);if(m<near){near=m;found=p}}
 const show=(p:Place)=>{wanted.current=null;open(p)};
 if(found&&(!isSettlement(found)||cityAreas.current[found.tags.name])){show(found);return}
 const later=setTimeout(()=>{if(wanted.current)show(found||{id:`point:${lat.toFixed(7)},${lon.toFixed(7)}`,lat,lon,tags:{name:'Точка на карте'}})},6000);
 return()=>clearTimeout(later)},[ready,allPlaces]);
// «Дом» and «Работа» from the Profile: the next place chosen (a tap on the map or a search result) becomes that address.
function pickedHome(p:Place){const slot=pickHome;if(!slot)return false;setPickHome(null);setHomePlace(slot,p);
 setNotice(`Адрес «${slot==='home'?'Дом':'Работа'}» сохранён: ${name(p)}`);return true}
/** A link to this spot on the map: the phone's share sheet, or the clipboard where there is none. */
async function share(p:Place){const url=new URL(mapPath(p.lat,p.lon,cityAt(p.lat,p.lon)?.name??COUNTRY_NAME),location.origin);url.searchParams.set('z',String(focusZoom(p.tags)));url.searchParams.set('p','1');
 try{if(navigator.share){await navigator.share({title:name(p),text:`${name(p)} — Cavi Maps`,url:url.href});return}}catch(e){if((e as Error)?.name==='AbortError')return}
 // Without the phone's own share sheet: Telegram, WhatsApp or the link, as a small sheet of our own.
 setShareTo({title:name(p),url:url.href})}
async function copyLink(href:string){
 let done=false;
 try{await navigator.clipboard.writeText(href);done=true}catch{
  // Older WebViews: copy through a hidden field.
  try{const field=document.createElement('textarea');field.value=href;field.style.cssText='position:fixed;opacity:0';document.body.appendChild(field);field.select();done=document.execCommand('copy');field.remove()}catch{}}
 if(done){setShareTo(null);setNotice('Ссылка на место скопирована')}
 else setShareTo(prev=>prev&&{...prev,manual:true});
}
useEffect(()=>{if(!notice)return;const t=setTimeout(()=>setNotice(''),6000);return()=>clearTimeout(t)},[notice]);
const hadSelected=useRef(false);
// Leaving the search tab (the bottom menu on a wide screen) puts the card away.
useEffect(()=>{if(tab!=='search')setSelected(null)},[tab]);
const update=useUpdate(navigating||plannerOpen);
// Inside the Android app: its opening screen stays up until the map is drawn here.
useEffect(()=>{if(!EMBED||!ready||window.parent===window)return;
 let told=false;const tell=()=>{if(!told){told=true;window.parent.postMessage({type:'cavi-maps-ready'},'*')}};
 // The first moment nothing is left loading; on a slow phone, five seconds is long enough to wait for it.
 atlas.current?.map.once('idle',tell);const timer=setTimeout(tell,5000);return()=>clearTimeout(timer)},[ready]);
useEffect(()=>{if(selected)hadSelected.current=true;else if(hadSelected.current){hadSelected.current=false;cardClosedAt.current=Date.now()}},[selected]);
function pushRecent(r:Recent){setRecents(cur=>{const key=(x:Recent)=>x.k+':'+(x.k==='p'?x.id:x.name.toLowerCase());const next=[r,...cur.filter(x=>key(x)!==key(r))].slice(0,8);try{localStorage.setItem(RECENTS_KEY,JSON.stringify(next))}catch{}return next})}
// The last places opened and the last searches, shown under the search field instead of the category chips (embedded view).
useEffect(()=>{if(!selected||selected.id.startsWith('point:'))return;const n=name(selected);if(n)pushRecent({k:'p',id:selected.id,name:n,place:selected})},[selected]);
// The Profile's «Недавнее» keeps the places that were opened (not bare taps on the map).
useEffect(()=>{if(selected)rememberPlace(selected)},[selected?.id]);
useEffect(()=>{const q=query.trim();if(q.length<3)return;const t=setTimeout(()=>pushRecent({k:'q',name:q}),1500);return()=>clearTimeout(t)},[query]);
function save(p:Place){const own=(id:string)=>id.startsWith('point:')||id.startsWith('house:');
 if(own(p.id)&&!places.some(item=>item.id===p.id)){const custom=[...places.filter(item=>own(item.id)),p];setPlaces(prev=>[...prev,p]);localStorage.setItem('atlas-custom-points',JSON.stringify(custom))}let next=saved.includes(p.id)?saved.filter(id=>id!==p.id):[...saved,p.id];setSaved(next);localStorage.setItem('atlas-saved',JSON.stringify(next))}
function locate(){const instance=atlas.current;if(!instance||locating)return;
 if(!navigator.geolocation){setError('Геолокация недоступна в этом браузере. Выберите точку на карте.');return}
 setLocating(true);
 navigator.geolocation.getCurrentPosition(position=>{setLocating(false);if(atlas.current!==instance)return;
  const at:[number,number]=[position.coords.longitude,position.coords.latitude];
  // Distances in the list are counted from here from now on.
  setHere({lat:at[1],lon:at[0]});
  instance.map.easeTo({center:at,zoom:Math.max(15,instance.map.getZoom()),duration:400});
  locationMarker.current?.remove();
  locationMarker.current=instance.marker('<span class="here-dot"></span>','here-marker','center').setLngLat(at).addTo(instance.map)},
  ()=>{setLocating(false);setError('Не удалось определить местоположение. Проверьте разрешение браузера. Можно выбрать точку на карте.')},
  {enableHighAccuracy:true,timeout:15000,maximumAge:30000})}
useEffect(()=>{if(!ready||!node.current)return;const observer=new ResizeObserver(()=>atlas.current?.map.resize());observer.observe(node.current);return()=>observer.disconnect()},[ready]);
const searchTab=tab==='search'&&!plannerOpen&&!navigating;
const placeOpen=!!selected&&searchTab;
const immersive=placeOpen&&immersiveId===selected!.id;
const settlement=placeOpen&&isSettlement(selected!),house=placeOpen&&selected!.tags['atlas:type']==='house';
// Towns and houses open as a small card first; it pulls up into the full one.
const kindFold=settlement||house,folds=placeOpen;
// Every place opens as the small card first on a phone; towns and houses do so on any screen.
const mini=folds&&fullId!==selected!.id&&(kindFold||(typeof window!=='undefined'&&window.innerWidth<=700));
// A town's small card rises into the full one and sinks back, instead of changing at once (phone only).
const smallHeight=useRef(290),folding=useRef(false);
const slide=(card:HTMLElement,from:number,to:number,ms:number,hold=false)=>card.animate([{transform:`translateY(${from}px)`},{transform:`translateY(${to}px)`}],{duration:ms,easing:'cubic-bezier(.22,.8,.24,1)',fill:hold?'forwards':'none'});
function expand(id:string){const card=document.querySelector<HTMLElement>('.cv-place');
 if(!card||window.innerWidth>700){setFullId(id);return}
 smallHeight.current=card.offsetHeight;flushSync(()=>setFullId(id));slide(card,Math.max(0,card.offsetHeight-smallHeight.current),0,340)}
function collapse(pulled=0){const card=document.querySelector<HTMLElement>('.cv-place');
 if(!card||window.innerWidth>700){setFullId('');return}
 if(folding.current)return;folding.current=true;
 card.querySelector('.cv-sheet-body')?.scrollTo(0,0);
 const down=slide(card,pulled,Math.max(pulled,card.offsetHeight-smallHeight.current),280,true);
 const done=()=>{if(!folding.current)return;folding.current=false;flushSync(()=>setFullId(''));down.cancel()};
 down.onfinish=done;setTimeout(done,450)}
// Photographs the administrator added. One that arrives for a town without its own picture makes the small card taller.
const uploaded=usePlacePhotos(placeOpen?photoKey(selected!):'');
useEffect(()=>{if(mini&&settlement&&uploaded.length&&selected&&!CITY_PHOTOS[selected.tags.name])fitTown(selected.tags.name,true)},[uploaded.length]);
// On a phone the top of the card is the map itself: the chosen point is kept in that window, above the card.
function framePlace(p:Place){const map=atlas.current?.map;if(!map||window.innerWidth>700||isSettlement(p))return;const zoom=focusZoom(p.tags);if(zoom<15)return;
 map.easeTo({center:[p.lon,p.lat],zoom:Math.max(zoom,map.getZoom()),pitch:0,offset:[0,130-map.getCanvas().clientHeight/2],duration:400})}
/** The compass direction of the stretch of road nearest to a point. */
function roadBearing(lines:[number,number][][],lat:number,lon:number){const k=Math.cos(lat*Math.PI/180);let best=Infinity,bearing=0;
 for(const line of lines)for(let i=1;i<line.length;i++){const [ax,ay]=line[i-1],[bx,by]=line[i],gap=Math.hypot(((ax+bx)/2-lon)*k,(ay+by)/2-lat);if(gap<best){best=gap;bearing=Math.atan2((bx-ax)*k,by-ay)*180/Math.PI}}
 return bearing}
function view3d(on:boolean){const map=atlas.current?.map;if(!selected)return;setImmersiveId(on?selected.id:'');if(!map)return;
 if(on){flatBearing.current=map.getBearing();
  // A road is looked along, so its signs face the camera.
  const way=selected.tags['atlas:type']==='route'?roadRoutes.byId.get(selected.tags['atlas:route-id'])?.ways:undefined;
  map.easeTo({center:[selected.lon,selected.lat],zoom:Math.min(19,Math.max(17.6,map.getZoom())),pitch:60,...(way?{bearing:roadBearing(way.map(w=>w.line),selected.lat,selected.lon)}:{}),duration:700})}
 else{map.stop();map.setBearing(flatBearing.current);framePlace(selected)}}
useEffect(()=>{setImmersiveId('');setFullId('');if(placeOpen&&selected)framePlace(selected)},[selected?.id,placeOpen]);
// While the card covers a phone screen the map stays on its place: no other building can be tapped or panned to.
useEffect(()=>{const instance=atlas.current;if(!ready||!instance)return;const lock=placeOpen&&!mini&&window.innerWidth<=700;cardLock.current=lock;instance.lockView(lock?(immersive?'orbit':'still'):null)},[ready,placeOpen,immersive,mini]);
// On a phone the card is pulled down to close it, from the picture of the place or from the top of its text.
useEffect(()=>{if(!placeOpen||immersive||window.innerWidth>700)return;
 const card=document.querySelector<HTMLElement>('.cv-place');if(!card)return;
 let start:{x:number;y:number;at:number}|null=null,pull=0;
 const rest=()=>{start=null;pull=0;card.style.transform='';card.style.transition=''};
 const down=(e:TouchEvent)=>{rest();const target=e.target as Element,body=target.closest('.cv-sheet-body');
  if(e.touches.length!==1||!target.closest(mini?'.cv-place':'.cv-place,.maplibregl-canvas-container')||(body&&body.scrollTop>0))return;
  start={x:e.touches[0].clientX,y:e.touches[0].clientY,at:e.timeStamp}};
 const move=(e:TouchEvent)=>{if(!start)return;if(e.touches.length!==1)return rest();
  const dx=e.touches[0].clientX-start.x,dy=e.touches[0].clientY-start.y;
  if(!pull){if(mini&&dy<0&&-dy>=Math.abs(dx)){if(e.cancelable)e.preventDefault();if(dy<-30&&-dy>Math.abs(dx)){rest();expand(selected!.id)}return}
   if(dy<-8||Math.abs(dx)>Math.max(12,dy))return rest();if(dy<12)return}
  if(e.cancelable)e.preventDefault();pull=Math.max(1,dy);card.style.transition='none';card.style.transform=`translateY(${pull}px)`};
 const up=(e:TouchEvent)=>{const close=!!start&&e.type==='touchend'&&(pull>130||(pull>50&&e.timeStamp-start.at<300)),pulled=pull;rest();if(close){if(folds&&!mini)collapse(pulled);else setSelected(null)}};
 window.addEventListener('touchstart',down,{passive:true});window.addEventListener('touchmove',move,{passive:false});
 window.addEventListener('touchend',up);window.addEventListener('touchcancel',up);
 return()=>{rest();window.removeEventListener('touchstart',down);window.removeEventListener('touchmove',move);window.removeEventListener('touchend',up);window.removeEventListener('touchcancel',up)}},[placeOpen,immersive,mini,selected?.id]);
const browsing=!query.trim()&&cat==='all'&&!onlySaved;
const [profileReset,setProfileReset]=useState(0),[loginAsk,setLoginAsk]=useState(0);
// A reload after a language change or signing out comes back to «Профиль».
useEffect(()=>{try{if(sessionStorage.getItem('cavi:back-to'))setTab('profile')}catch{}},[]);
// A folded search card shows its field, not a scrolled list.
useEffect(()=>{if(sheet==='peek')document.querySelector('.cv-search .cv-sheet-body')?.scrollTo(0,0)},[sheet]);
const NAV_TABS:Tab[]=['search','route','places','profile'];
// «Назад» on the phone steps back through what is open, newest first (lib/back.ts).
const narrow=typeof matchMedia==='function'&&matchMedia('(max-width:760px)').matches;
// While the search field has the keyboard, the bottom bar is hidden; for a moment on each change nothing animates, so the card does not slide.
const [kb,setKbState]=useState(false),[kbSnap,setKbSnap]=useState(false),kbTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),kbHold=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
function setKb(v:boolean,wait=0){if(!narrow)return;clearTimeout(kbHold.current);if(wait){kbHold.current=setTimeout(()=>setKb(v),wait);return}setKbState(v);setKbSnap(true);clearTimeout(kbTimer.current);kbTimer.current=setTimeout(()=>setKbSnap(false),500)}
useBackLayer(tab!=='search',()=>{setTab('search');setPlannerOpen(false);setSheet('peek')});
useBackLayer(plannerOpen,()=>{setPlannerOpen(false);setNavigating(false);setTab('search')});
useBackLayer(tab==='search'&&narrow&&sheet!=='peek',()=>{searchRef.current?.blur();setSheet('peek')});
useBackLayer(tab==='search'&&!browsing,()=>{setQuery('');setCat('all');setOnlySaved(false)});
useBackLayer(placeOpen,()=>setSelected(null));
useBackLayer(folds&&!mini&&narrow,()=>collapse());
useBackLayer(!!pickHome,()=>setPickHome(null));
useBackLayer(aboutOpen,()=>setAboutOpen(false));
const navTab:Tab=tab==='search'&&plannerOpen?'route':tab;
// The sheet that stands above the bottom menu: its visible height moves the locate button and the chips.
const peek=navigating?0:plannerOpen?0:tab==='profile'||tab==='places'?0:placeOpen?280:tab==='route'?260:sheet==='peek'?74:0;
const phone=selected?(selected.tags.phone||selected.tags['contact:phone']):undefined;
const siteRaw=selected?(selectedBusiness?.website||selected.tags.website||selected.tags['contact:website']):undefined,website=siteRaw&&/^https?:\/\//i.test(siteRaw)?siteRaw:undefined;
// Stars and reviews: for named places, not for a bare point, a street or an organisation that switched reviews off.
const roadLike=!!selected&&(!!selected.tags['atlas:road-id']||['street','route'].includes(selected.tags['atlas:type']));
// A town is rated under its name and rough position, so that villages sharing a name keep their own stars.
const rateKey=!selected||roadLike?'':isSettlement(selected)?`town:${(selected.tags.name||'').replace(/\//g,' ')}@${selected.lat.toFixed(1)},${selected.lon.toFixed(1)}`.slice(0,150)
 :!/^(point|label):/.test(selected.id)&&!selected.tags['atlas:road-id']&&!(selectedBusiness&&!selectedBusiness.reviewsEnabled)?selected.id.replace(/\//g,'~').slice(0,150):'';
const commentsId=selectedBusiness?selectedBusiness.id:'place:'+rateKey;
const [social,setSocial]=useState<{key:string;votes:{uid:string;rating:number}[];reviews:Review[];uid:string}>({key:'',votes:[],reviews:[],uid:''});
useEffect(()=>{if(!rateKey||!live.ready)return;return live.watchPlace(rateKey,commentsId,data=>setSocial({key:rateKey,...data}))},[rateKey,commentsId,live.ready]);
const seen=social.key===rateKey?social:{votes:[],reviews:[] as Review[],uid:''};
// Older reviews of organisations carry their own stars; they count unless the same device has rated since.
const stars=[...seen.votes.map(v=>v.rating),...seen.reviews.filter(r=>r.status==='approved'&&!seen.votes.some(v=>v.uid===r.authorUid)&&!r.businessId.startsWith('place:')).map(r=>r.rating)];
const rating=stars.length?stars.reduce((sum,n)=>sum+n,0)/stars.length:0,myRating=seen.votes.find(v=>v.uid===seen.uid)?.rating??0;
const [rankOpen,setRankOpen]=useState('');
const townRank=useTownRank(rateKey.startsWith('town:')?rateKey:'',live.ready,live,`${rateKey}:${stars.length}:${rating}`);
const cardTab=selected&&cardView.id===selected.id?cardView.tab:'info';
const nearby=selected&&cardTab==='near'?places.filter(p=>p.id!==selected.id&&(p.tags.name||p.tags['name:ru'])).map(p=>({p,m:metersBetween(selected,p)})).sort((a,b)=>a.m-b.m).slice(0,8):[];
// «Куда?» on the route tab: the next place picked becomes point B.
const wantRoute=useRef(false);
function goSearch(){setTab('search');setPlannerOpen(false);setSelected(null);setSheet('half');setTimeout(()=>searchRef.current?.focus(),80)}
return <main className={"cv-app tab-"+tab+" sheet-"+sheet+(EMBED?" embed":"")+(plannerOpen?" route-planning":"")+(navigating?" is-navigating":"")+(placeOpen?" place-open":"")+(kb?" kb-open":"")+(kbSnap?" kb-snap":"")+(sheet==='full'&&searchTab&&!placeOpen?" sheet-tall":"")} data-tab={navTab} style={{'--sheet-peek':peek+'px'} as React.CSSProperties}>
<section className="map-wrap" aria-label="Интерактивная карта"><div ref={node} className="map"/><RoutePlanner atlasRef={atlas} ready={ready} places={allPlaces} saved={saved} destination={destination} open={plannerOpen} onClose={()=>setPlannerOpen(false)} onDestinationChange={setDestination} onNavigationChange={setNavigating} pickRef={routePick} findHouses={findHouses}/></section>

{/* Map buttons: view and north at the top, zoom in the middle, «where am I» above the sheet. */}
<div className="cv-fabs"><div className="cv-fab-group">
 <button className={'cv-fab'+(tilted?' on':'')} aria-label={tilted?'Плоский вид':'Объёмный вид'} onClick={toggle3d}>{tilted?'2D':'3D'}</button>
 <button className="cv-fab" aria-label="На север, без наклона" onClick={()=>atlas.current?.map.easeTo({bearing:0,pitch:0,duration:350})}><Needle/></button>
</div></div>
<div className="cv-zoom">
 <button className="cv-zbtn" aria-label="Приблизить" onClick={()=>atlas.current?.map.zoomIn()}><Icon name="plus" size={20}/></button>
 <button className="cv-zbtn" aria-label="Отдалить" onClick={()=>atlas.current?.map.zoomOut()}><Icon name="minus" size={20}/></button>
</div>
<div className="cv-fab-group cv-locate"><button className="cv-fab" aria-label="Моё местоположение" aria-busy={locating} onClick={locate}><Icon name="locate" style={{color:'var(--cv-blue)'}}/></button></div>

{/* Categories over the map, above the search sheet. Embedded, the last places and searches take their place. */}
<div className="cv-chips" aria-label="Категории">{EMBED&&!query&&recents.length>0
 ?recents.map(r=><button className="cv-chip" key={r.k+(r.k==='p'?r.id:r.name)} onClick={()=>{if(r.k==='p')open(r.place);else{setQuery(r.name);setSheet('half')}}}><span className="dot" style={{background:'var(--cv-ink)'}}>{r.k==='p'?<MapPin size={14}/>:<Search size={14}/>}</span>{r.name}</button>)
 :cats.map(([id,label,CatIcon])=><button key={id} className={'cv-chip'+(cat===id?' on':'')} aria-pressed={cat===id} onClick={()=>{setCat(id);setQuery('');setOnlySaved(false);if(id!=='all')setSheet('half')}}><span className="dot" style={{background:CHIP_COLORS[id]}}><CatIcon size={14}/></span>{label}</button>)}</div>

{/* Search: a sheet that peeks with its field and opens over the map. */}
<section className={'cv-sheet cv-search'+(searchTab&&!placeOpen?'':' gone')+(sheet==='full'?' open':sheet==='half'?' half':'')} ref={sheetNode} aria-label="Поиск" onPointerDown={e=>{const t=e.target as HTMLElement;if(t.closest(".cv-handle"))return;if(sheet==="peek"||t.closest(".cv-search-row,.cv-cats"))gripDown(e,false)}}>
 <button className="cv-handle" aria-label="Развернуть или свернуть список" onPointerDown={gripDown} onClick={()=>setSheet(sheet==='full'?'peek':sheet==='half'?'full':'half')}/>
 <div className="cv-sheet-body">
  <div className="cv-search-row">
   {sheet!=='peek'&&<button type="button" className="cv-round-sm" aria-label="Вернуться к карте" onPointerDown={e=>e.preventDefault()} onClick={()=>{searchRef.current?.blur();setKb(false);setQuery('');setOnlySaved(false);setSheet('peek')}}><Icon name="back" size={20}/></button>}
   <label className="cv-searchbar" onPointerDown={()=>{touched.current=true}}><Icon name="search" size={19}/><input ref={searchRef} placeholder="Место, адрес или организация" value={query} onFocus={e=>{e.currentTarget.select();setKb(true);if(EMBED&&!touched.current)return;setSheet(sheet==='peek'?'half':sheet)}} onBlur={()=>{touched.current=false;setKb(false,220)}} enterKeyHint="search" onKeyDown={e=>{if(e.key==='Enter'&&results[0]){e.currentTarget.blur();open(results[0])}}} onChange={e=>{if(!query&&e.target.value){setCat('all');setOnlySaved(false)}setQuery(e.target.value);if(sheet==='peek')setSheet('half')}}/>{query&&<button type="button" className="cv-sb-btn" aria-label="Очистить поиск" onPointerDown={e=>e.preventDefault()} onClick={e=>{e.preventDefault();setQuery('');searchRef.current?.focus()}}><Icon name="x" size={17}/></button>}</label>
  </div>
  <div className="cv-cats">{cats.map(([id,label,CatIcon])=><button key={id} className={'cv-cat'+(cat===id?' on':'')} aria-pressed={cat===id} onClick={()=>{setCat(id);setQuery('');setOnlySaved(false)}}><span className="ci" style={{background:CHIP_COLORS[id]}}><CatIcon size={22}/></span>{label}</button>)}</div>
  {browsing&&recents.some(r=>r.k==='p')&&<><div className="cv-sec-h"><h3>Недавнее</h3><button onClick={()=>{setRecents([]);try{localStorage.removeItem(RECENTS_KEY)}catch{}}}>Очистить</button></div>
   <div className="cv-list">{recents.filter((r):r is Extract<Recent,{k:'p'}>=>r.k==='p').slice(0,4).map(r=><button className="cv-row" key={r.id} onClick={()=>open(r.place)}><span className="ic"><Icon name="clock" size={20}/></span><span className="tx"><b>{r.name}</b><small>{placeKind(r.place)}</small></span>{here&&<span className="end">{distanceLabel(metersBetween(here,r.place))}</span>}</button>)}</div></>}
  <div className="cv-sec-h"><h3>{onlySaved?'Избранные места':query.trim()?'Результаты поиска':'Места рядом'}</h3>{onlySaved?<button onClick={()=>setOnlySaved(false)}>Все места</button>:<span>{results.length.toLocaleString('ru-RU')} {plural(results.length,'место','места','мест')}</span>}</div>
  {streetOnly.length>0&&<p className="cv-hint">Дом с таким номером на карте не отмечен — показываем улицу.</p>}
  {(()=>{ // Nothing of the kind in this town is said aloud, so a place in another town is not taken for the shop next door.
   if(onlySaved||(!query.trim()&&cat==='all')||!results.length||results[0].tags['atlas:type']==='label'||results[0].tags['atlas:type']==='city')return null;
   const from=here??{lat:centre[1],lon:centre[0]},top=results.slice(0,40);
   const near=top.reduce((best,p)=>metersBetween(from,p)<metersBetween(from,best)?p:best,top[0]),nearest=metersBetween(from,near);
   const nearCity=cityAt(near.lat,near.lon)?.name??nearestCity(near.lat,near.lon)?.city.name;
   const inTown=viewCity===COUNTRY_NAME||top.some(p=>cityAt(p.lat,p.lon)?.name===viewCity);
   if(!inTown)return <p className="cv-hint cv-away">В городе «{viewCity}» такого нет. Ближайшее — {nearCity?`в городе ${nearCity}, `:''}{distanceLabel(nearest)}.</p>;
   return nearest>15000?<p className="cv-hint cv-away">Поблизости такого на карте нет. Ближайшее — {nearCity?`в городе ${nearCity}, `:''}{distanceLabel(nearest)}.</p>:null})()}
  {!places.length&&!error?<p className="cv-hint">Загружаем места…</p>:results.length===0?<div className="cv-empty"><div className="big"><Icon name="search" size={28}/></div><b>{onlySaved&&!query.trim()&&cat==='all'?'В избранном пока пусто':'Ничего не найдено'}</b>{onlySaved&&!query.trim()&&cat==='all'?<p>Откройте место на карте и нажмите «Сохранить».</p>:<p>Проверьте написание: поиск понимает «Рудаки» и «rudaki». Ищите по виду места — «аптека», «заправка», дорогу по номеру — «R-303», точку по координатам — «40.2824, 69.6227».</p>}<div className="cv-btn-row">{cat!=='all'&&<button className="cv-btn soft" onClick={()=>setCat('all')}>Все категории</button>}<button className="cv-btn primary" onClick={()=>{setQuery('');setCat('all');setOnlySaved(false)}}>Показать все места</button></div></div>
  :<div className="cv-list">{results.slice(0,limit).map(p=>{const c=cats.find(c=>c[0]===category(p))!;const CatIcon=c[2];
   const addr=placeAddress(p),town=cityAt(p.lat,p.lon)?.name??nearestCity(p.lat,p.lon)?.city.name,away=viewCity!==COUNTRY_NAME&&!!town&&town!==viewCity,from=here??{lat:centre[1],lon:centre[0]};
   return <button className={'cv-row'+(away?' away':'')} key={p.id} onClick={()=>open(p)}><span className="ic" style={{color:CHIP_COLORS[c[0]]}}><CatIcon size={20}/></span><span className="tx"><b>{name(p)}</b><small>{placeKind(p)} · {addr}{town&&!addr.includes(town)?` · ${town}`:''}</small></span><span className="end">{distanceLabel(metersBetween(from,p))}</span></button>})}</div>}
  {results.length>limit&&<button className="cv-btn soft cv-more" onClick={()=>setLimit(limit+60)}>Показать ещё</button>}
  {live.ready&&!live.connected&&<div className="cv-foot"><span title={live.error||''}>○ Без связи — показаны сохранённые данные</span></div>}
 </div>
</section>

{/* The chosen place. Panning, turning or zooming the map keeps it: only ✕, Escape, a swipe down or another place closes it. */}
<section className={'cv-sheet cv-place'+(placeOpen?'':' gone')+(immersive?' immersive':'')+(mini?' mini':'')} aria-label="Место" onKeyDown={e=>{if(e.key==='Escape')setSelected(null)}}>
 {selected&&(()=>{const pc=cats.find(c=>c[0]===category(selected));const PIcon=pc?pc[2]:null;const hue=pc?CHIP_COLORS[pc[0]]:'#2f6bff';
 const hours=openState(selected.tags.opening_hours),isSaved=saved.includes(selected.id),coords=`${selected.lat.toFixed(6)}, ${selected.lon.toFixed(6)}`,source=selected.tags['atlas:road-id']||(/^(node|way|relation)\//.test(selected.id)?selected.id:'');
 const copyCoords=async()=>{try{await navigator.clipboard.writeText(coords);setNotice('Координаты скопированы')}catch{setNotice(coords)}};
 const copyText=async(text:string,done:string)=>{try{await navigator.clipboard.writeText(text);setNotice(done)}catch{setNotice(text)}};
 // A town or a village is addressed from the country down; what more is known about it follows.
 const roadShieldOfCard=selected.tags['atlas:type']==='route'&&selected.tags.ref?shieldOf({ref:selected.tags.ref,cls:refClass(selected.tags.ref)}):null;
 // A town that carries its Latin or Tajik name on the map is still the town of the list, found by where it stands.
 const known=settlement?(cityByName(selected.tags.name)?selected.tags.name:(()=>{const hit=nearestCity(selected.lat,selected.lon);return hit&&hit.km<8?hit.city.name:selected.tags.name})()):undefined;
 const town=settlement?known:house?selected.tags['addr:city']:undefined;
 const facts=town?townFacts(town,selected.lat,selected.lon):undefined;
 const about=settlement&&town?townData(town,selected.lat,selected.lon):undefined;
 const fullAddress=kindFold?['Таджикистан',selected.tags['atlas:region']||nearestCity(selected.lat,selected.lon)?.city.region,facts?.district,house?town:'',name(selected)].filter(Boolean).join(', '):'';
 const copyRow=(icon:React.ReactNode,text:string,sub:string,done:string)=><button type="button" className="cv-line-item" onClick={()=>void copyText(text,done)}><span className="ci">{icon}</span><span className="tx">{text}<small>{sub} · нажмите, чтобы скопировать</small></span></button>;
 const tabs=[['info','Обзор'],['near','Рядом'],...(rateKey?[['reviews','Отзывы']]:[]),...(selectedBusiness?[['about','Меню']]:[])] as ['info'|'near'|'reviews'|'about',string][];
 const photo=settlement?CITY_PHOTOS[known!]:undefined;
 const commons=photo&&<PhotoSlider key={photo.file} alt={name(selected)} photos={[{id:photo.file,src:siteUrl('/city-photos/'+photo.file),credit:<a href={photo.page} target="_blank" rel="noreferrer">Фото: {photo.author} · {photo.license}</a>}]}/>;
 // Added photographs stand in place of the one from Wikipedia, in the order they were added. A town's full
 // card carries them at the top, where the map would be; a building keeps the map and has them below.
 const own=uploaded.length?<PhotoSlider key={'photos-'+selected.id} alt={name(selected)} photos={uploaded.map(p=>({id:p.id,src:p.data}))}/>:null;
 const cover=settlement&&!mini?(own||commons||null):null,picture=cover?null:mini?(own||commons):own;
 // A road with an official number shows its sign, large, where the map would be.
 const bigSign=!immersive&&!mini&&roadShieldOfCard&&isSignKind(roadShieldOfCard.kind)?<RoadSign kind={roadShieldOfCard.kind} text={roadShieldOfCard.text} size={200}/>:null;
 const row=(icon:React.ReactNode,title:string,sub:string,href?:string)=>{const inner=<><span className="ci">{icon}</span><span className="tx">{title}<small>{sub}</small></span></>;return href?<a className="cv-line-item" href={href}>{inner}</a>:<div className="cv-line-item">{inner}</div>};
 return <>
 <div className="cv-hero" style={{['--hero' as string]:hue}}>
  {mini&&picture&&<div className="cv-float">{picture}</div>}
  {cover&&<div className="cv-cover">{cover}</div>}
  {bigSign&&<div className="cv-cover cv-sign-cover">{bigSign}</div>}
  <button className="cv-handle" aria-label="Закрыть карточку" onPointerDown={e=>{placeDrag.current=e.clientY;e.currentTarget.setPointerCapture(e.pointerId)}} onPointerUp={e=>{const from=placeDrag.current;placeDrag.current=null;if(from===null)return;if(e.clientY-from>50)setSelected(null);else if(mini)expand(selected.id)}}/>
  <button className="cv-round close" aria-label={immersive?'Вернуться к карточке':folds&&!mini?'Свернуть':'Закрыть'} onClick={()=>{if(immersive)view3d(false);else if(folds&&!mini&&window.innerWidth<=700)collapse();else setSelected(null)}}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={immersive?'M6 15l6-6 6 6':mini?'M6 6l12 12M18 6L6 18':'M6 9l6 6 6-6'}/></svg></button>
  <details className="cv-menu" key={selected.id}><summary className="cv-round" aria-label="Ещё"><svg width="18" height="4" viewBox="0 0 18 4" aria-hidden="true"><circle cx="2" cy="2" r="1.6" fill="currentColor"/><circle cx="9" cy="2" r="1.6" fill="currentColor"/><circle cx="16" cy="2" r="1.6" fill="currentColor"/></svg></summary>
   <div onClick={e=>(e.currentTarget.parentElement as HTMLDetailsElement).open=false}><button onClick={()=>{setHomePlace('home',selected);setNotice('Адрес «Дом» сохранён')}}>Сделать домом</button><button onClick={()=>{setHomePlace('work',selected);setNotice('Адрес «Работа» сохранён')}}>Сделать работой</button>{source&&<a target="_blank" rel="noreferrer" href={'https://www.openstreetmap.org/'+source}>Данные источника ↗</a>}</div></details>
  <div className="cv-hero-tx">
   {!settlement&&!mini&&<button className="cv-iv" aria-pressed={immersive} onClick={()=>view3d(!immersive)}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M12 2.5l8.5 4.8v9.4L12 21.5l-8.5-4.8V7.3z"/><path d="M3.5 7.3L12 12l8.5-4.7M12 12v9.5"/></svg>{immersive?'Назад':'3D-вид'}</button>}
   <div className="cv-title-row"><h2 className="cv-title">{name(selected)}</h2>{townRank&&<button type="button" className="cv-rank" aria-label={`${townRank.rank}-е место в топ-10, подробнее`} onClick={()=>setRankOpen(selected.id)}>№{townRank.rank}</button>}</div>
   <div className="cv-chips-row"><span className="cv-hpill">{PIcon&&<PIcon size={15}/>}{placeKind(selected)}</span>{mini&&rateKey&&<button type="button" className="cv-hpill cv-hrate" onClick={()=>{setCardView({id:selected.id,tab:'reviews'});expand(selected.id)}}><span aria-hidden="true">{'★'.repeat(Math.round(rating))}{'☆'.repeat(5-Math.round(rating))}</span>{rating?`${rating.toFixed(1)} · ${stars.length}`:'Оценить'}</button>}{here&&rateKey&&<span className="cv-hpill">{distanceLabel(metersBetween(here,selected))}</span>}{selected.tags['atlas:naming']==='proposed'&&<span className="cv-hpill">Проектное название</span>}</div>
   {mini&&house&&<div className="cv-mini-addr">
    <button type="button" onClick={()=>void copyText(facts?`${fullAddress}, ${facts.zip}`:fullAddress,'Адрес скопирован')}>{fullAddress}{facts?`, ${facts.zip}`:''}</button>
    <button type="button" onClick={()=>void copyCoords()}>{coords}</button>
   </div>}
  </div>
 </div>
 <div className="cv-sheet-body">
  {!mini&&picture}
  <div className="cv-stats">
   {rateKey?<button className="cv-stat" onClick={()=>setCardView({id:selected.id,tab:'reviews'})}>{rating?<><b>{rating.toFixed(1)} <span className="cv-stars" aria-label={`${rating.toFixed(1)} из 5`}>{'★'.repeat(Math.round(rating))}{'☆'.repeat(5-Math.round(rating))}</span></b><small>{stars.length} {plural(stars.length,'оценка','оценки','оценок')}</small></>:<><b><span className="cv-stars none">☆☆☆☆☆</span></b><small>Оценить первым</small></>}</button>
   :roadLike&&!here?null:here?<div className="cv-stat"><b>{distanceLabel(metersBetween(here,selected))}</b><small>от вас</small></div>:<button type="button" className="cv-stat" onClick={locate}><b>—</b><small>Включить геолокацию</small></button>}
   {!roadLike&&!kindFold&&!selected.id.startsWith('point:')&&<div className="cv-stat"><b className={hours?(hours.open?'open':'closed'):'dim'}>{hours?(hours.open?'Открыто':'Закрыто'):(selected.tags.opening_hours?hoursText(selected.tags.opening_hours):'Не указаны')}</b><small>{hours?hours.note:'Часы работы'}</small></div>}
  </div>
  {category(selected)==='health'&&selected.tags.amenity!=='pharmacy'&&<a className="cv-ambulance" href="tel:103"><Icon name="phone" size={18}/>Вызвать скорую — 103</a>}
  <div className="cv-round-acts">
   {mini&&<button className="cv-ra go" onClick={()=>beginRoute(selected)}><span><Icon name="route"/></span>Маршрут</button>}
   {phone?<a className="cv-ra" href={'tel:'+phone}><span><Icon name="phone"/></span>Позвонить</a>:null}
   <button className={'cv-ra'+(isSaved?' on':'')} aria-pressed={isSaved} onClick={()=>save(selected)}><span><Icon name="bookmark"/></span>{isSaved?'Сохранено':'Сохранить'}</button>
   <button className="cv-ra" onClick={()=>void share(selected)}><span><Icon name="share"/></span>Поделиться</button>
   {website?<a className="cv-ra" href={website} target="_blank" rel="noreferrer"><span><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5" fill="#fff"/><path d="M2.5 12h19M12 2.5c-3.2 3.4-3.2 15.6 0 19M12 2.5c3.2 3.4 3.2 15.6 0 19" fill="none" stroke="#262626" strokeWidth="1.6"/></svg></span>Сайт</a>:null}
  </div>
  <nav className="cv-tabs" role="tablist">{tabs.map(([id,label])=><button key={id} role="tab" aria-selected={cardTab===id} className={cardTab===id?'on':''} onClick={()=>setCardView({id:selected.id,tab:id})}>{label}</button>)}</nav>
  {cardTab==='info'&&<div className="cv-block">
   <b className="cv-block-h">Информация</b>
   {kindFold?copyRow(<Icon name="pin" size={18}/>,fullAddress,'Адрес','Адрес скопирован'):row(<Icon name="pin" size={18}/>,placeAddress(selected),selected.tags['atlas:type']==='route'?'Страна и длина':'Адрес')}
   {roadShieldOfCard&&roadFacts(roadShieldOfCard.text)&&row(<Icon name="route" size={18}/>,roadFacts(roadShieldOfCard.text)!.course,`Куда ведёт · по перечню дорог ${roadFacts(roadShieldOfCard.text)!.km} км`)}
   {facts&&copyRow(<b aria-hidden="true">ZIP</b>,facts.zip,'Почтовый индекс','Индекс скопирован')}
   {settlement&&facts&&row(<Icon name="pin" size={18}/>,`Основан в ${facts.founded} году`,facts.status[0].toUpperCase()+facts.status.slice(1))}
   {about&&<>
    {row(<Icon name="city" size={18}/>,about.region,'Регион')}
    {about.population?row(<Icon name="user" size={18}/>,`${about.population.toLocaleString('ru-RU')} человек`,about.populationYear?`Население · ${about.populationYear} год`:'Население'):row(<Icon name="user" size={18}/>,'Нет данных','Население')}
    {!facts&&(about.founded?row(<Icon name="clock" size={18}/>,`${about.founded} год`,'Год основания'):row(<Icon name="clock" size={18}/>,'Нет данных','Год основания'))}
    {about.area?row(<Icon name="map2" size={18}/>,`${about.area.toLocaleString('ru-RU')} км²`,'Площадь'):row(<Icon name="map2" size={18}/>,'Нет данных','Площадь')}
    {about.height?row(<Icon name="navi" size={18}/>,`${about.height.toLocaleString('ru-RU')} м`,'Высота над уровнем моря'):row(<Icon name="navi" size={18}/>,'Нет данных','Высота над уровнем моря')}
    {!facts&&(about.zip?copyRow(<b aria-hidden="true">ZIP</b>,about.zip,'Почтовый индекс','Индекс скопирован'):row(<b aria-hidden="true">ZIP</b>,'Нет данных','Почтовый индекс'))}
    {about.phone?row(<Icon name="phone" size={18}/>,about.phone,'Телефонный код'):row(<Icon name="phone" size={18}/>,'Нет данных','Телефонный код')}
    <b className="cv-block-h cv-faq-h">О городе</b>
    <p>{about.about}</p>
    {(cityAreas.current[town!] as {approximate?:boolean}|undefined)?.approximate&&<p className="cv-hint">Граница на карте приблизительная — обведена по застройке.</p>}
    <p className="cv-hint">Текст и цифры: <a href={about.url} target="_blank" rel="noreferrer">Википедия «{about.title}»</a> (CC BY-SA 4.0) и Wikidata.</p>
   </>}
   {phone&&row(<Icon name="phone" size={18}/>,phone,'Телефон','tel:'+phone)}
   <button type="button" className="cv-line-item" onClick={()=>void copyCoords()}><span className="ci"><Icon name="gps" size={18}/></span><span className="tx">{coords}<small>Координаты · нажмите, чтобы скопировать</small></span></button>
   {selected.tags['atlas:ref-status']==='project'&&<span className="cv-tag a">{selected.tags.ref}: проектный номер Cavi Maps — не официальный</span>}
   {selected.tags['atlas:ref-status']==='old'&&<span className="cv-tag a">{selected.tags.ref}: обозначение Cavi Maps для прежнего номера {selected.tags['atlas:old-ref']} — не официальное</span>}
   {selected.tags['atlas:naming']==='proposed'&&<p className="cv-hint">Авторское название Cavi Maps. {selected.tags['atlas:type']==='district'?'Границы зоны приблизительные. ':''}Официальное название не подтверждено.</p>}
   {settlement&&facts&&<>
    <b className="cv-block-h cv-faq-h">Вопросы о городе</b>
    {facts.questions.map(([question,answer])=><details className="cv-faq" key={question}><summary>{question}</summary><p>{answer}</p></details>)}
    <p className="cv-hint">Проверено {facts.checked}. Источники: {facts.sources.map(([title,href],i)=><span key={href}>{i?', ':''}<a href={href} target="_blank" rel="noreferrer">{title}</a></span>)}.</p>
   </>}
  </div>}
  {cardTab==='near'&&<div className="cv-block"><b className="cv-block-h">Рядом</b>{nearby.map(({p,m})=>{const c=cats.find(c=>c[0]===category(p))!;const CatIcon=c[2];return <button className="cv-line-item" key={p.id} onClick={()=>open(p)}><span className="ci" style={{color:CHIP_COLORS[c[0]]}}><CatIcon size={18}/></span><span className="tx">{name(p)}<small>{placeKind(p)}</small></span><span className="end">{distanceLabel(m)}</span></button>})}</div>}
  {cardTab==='about'&&selectedBusiness&&<div className="cv-block"><BusinessDetails key={selectedBusiness.id} business={{...selectedBusiness,reviewsEnabled:false}} reviews={live.state.reviews} submitReview={live.submitReview}/></div>}
  {cardTab==='reviews'&&rateKey&&<div className="cv-block"><PlaceReviews key={selected.id} place={rateKey} mine={myRating} reviews={seen.reviews} uid={seen.uid} onEdit={live.editReview} onDelete={live.deleteReview} onRate={n=>live.ratePlace(rateKey,n)} onComment={(who,text,n)=>live.commentPlace(commentsId,name(selected),who,text,n)} onSignIn={()=>{setTab('profile');setSheet('peek');setLoginAsk(n=>n+1)}}/></div>}
 </div>
 <div className="cv-place-cta"><button className="cv-cta" onClick={()=>beginRoute(selected)}><svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><rect x="4.2" y="4.2" width="15.6" height="15.6" rx="3" transform="rotate(45 12 12)" fill="#fff"/><path d="M8.5 15v-3a1.5 1.5 0 0 1 1.5-1.5h5M13.2 8.4l2.4 2.1-2.4 2.1" fill="none" stroke="#1a6fe8" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"/></svg>Маршрут</button></div>
 </>})()}
</section>

{/* «Маршрут» before there is a route: where to, home, work and the last places. */}
<section className={'cv-sheet cv-small'+(tab==='route'&&!plannerOpen?'':' gone')} aria-label="Маршрут"><div className="cv-sheet-body">
 <h2 className="cv-title">Маршрут</h2>
 <button type="button" className="cv-where" onClick={()=>{wantRoute.current=true;goSearch()}}><Icon name="search" size={18}/>Куда?</button>
 <div className="cv-btn-row">{(['home','work'] as const).map(slot=>{const p=tab==='route'?homePlace(slot):null;return <button type="button" className="cv-btn soft" key={slot} onClick={()=>{if(p){beginRoute(p);return}setPickHome(slot);setTab('search');setSheet('peek')}}><Icon name={slot} size={18}/>{slot==='home'?'Дом':'Работа'}</button>})}</div>
 {destination&&<button type="button" className="cv-btn primary cv-w" onClick={()=>setPlannerOpen(true)}><Icon name="route" size={18}/>Маршрут до «{name(destination)}»</button>}
 {tab==='route'&&recentPlaces().slice(0,2).map(p=><button type="button" className="cv-row" key={p.id} onClick={()=>beginRoute(p)}><span className="ic"><Icon name="clock" size={18}/></span><span className="tx"><b>{name(p)}</b></span></button>)}
</div></section>

{pickHome&&<div className="cv-banner" role="status"><span>Адрес «{pickHome==='home'?'Дом':'Работа'}»: нажмите на карту или найдите место в поиске.</span><button onClick={()=>setPickHome(null)}>Отмена</button></div>}
{townRank&&selected&&rankOpen===selected.id&&<TownRankSheet name={name(selected)} info={townRank} close={()=>setRankOpen('')}/>}
{shareTo&&<div className="cv-share" role="dialog" aria-label="Поделиться местом" onClick={e=>{if(e.target===e.currentTarget)setShareTo(null)}}><div><b>Поделиться</b><span>{shareTo.title}</span>
 <a href={`https://t.me/share/url?url=${encodeURIComponent(shareTo.url)}&text=${encodeURIComponent(shareTo.title)}`} target="_blank" rel="noreferrer" onClick={()=>setShareTo(null)}>Telegram</a>
 <a href={`https://wa.me/?text=${encodeURIComponent(shareTo.title+' '+shareTo.url)}`} target="_blank" rel="noreferrer" onClick={()=>setShareTo(null)}>WhatsApp</a>
 {shareTo.manual?<label className="cv-share-manual">Скопируйте ссылку вручную<input readOnly value={shareTo.url} onFocus={e=>e.currentTarget.select()} autoFocus/></label>:<button onClick={()=>void copyLink(shareTo.url)}>Скопировать ссылку</button>}<button className="cancel" onClick={()=>setShareTo(null)}>Отмена</button></div></div>}
{notice&&!error&&<div role="status" className="cv-toast"><Icon name="check" size={18}/><span>{notice}</span><button onClick={()=>setNotice('')} aria-label="Закрыть сообщение"><Icon name="x" size={16}/></button></div>}
{error&&<div role="alert" className="cv-toast err"><span>{error}</span><button onClick={()=>setError('')} aria-label="Закрыть сообщение"><Icon name="x" size={16}/></button></div>}

<nav className="cv-nav" aria-label="Разделы карты">
<span className="cv-nav-pill" style={{transform:`translateX(${NAV_TABS.indexOf(navTab)*100}%)`}}/>
<button className={'cv-tab'+(navTab==='search'?' on':'')} aria-current={navTab==='search'?'page':undefined} onPointerDown={()=>{cardAtDown.current=!!selected}} onClick={()=>{
 // Embedded: the first tap shows the bare search card, a second tap in a row opens the keyboard.
 wantRoute.current=false;
 const hadCard=cardAtDown.current||Date.now()-cardClosedAt.current<1200;cardAtDown.current=false;
 if(EMBED&&tab==='search'&&!plannerOpen&&!selected&&!hadCard&&sheet==='peek'){setSheet('half');searchRef.current?.focus();return}
 setTab('search');setPlannerOpen(false);setSelected(null);if(EMBED){searchRef.current?.blur();setSheet('peek')}else setSheet(tab==='search'&&!selected&&!plannerOpen?(sheet==='peek'?'half':'peek'):'peek')}}><span className="tic"><Icon name="search" size={21}/></span>Поиск</button>
<button className={'cv-tab'+(navTab==='route'?' on':'')} aria-current={navTab==='route'?'page':undefined} onClick={()=>{setTab('route');setSheet('peek');if(destination)setPlannerOpen(true)}}><span className="tic"><Icon name="route" size={21}/></span>Маршрут</button>
<button className={'cv-tab'+(navTab==='places'?' on':'')} aria-current={navTab==='places'?'page':undefined} onClick={()=>{wantRoute.current=false;setPlannerOpen(false);setSelected(null);setTab('places');setSheet('peek')}}><span className="tic"><Icon name="bookmark" size={21}/></span>Мои места</button>
<button className={'cv-tab'+(navTab==='profile'?' on':'')} aria-current={navTab==='profile'?'page':undefined} onClick={()=>{if(tab==='profile')setProfileReset(n=>n+1);wantRoute.current=false;setTab('profile');setSheet('peek')}}><span className="tic"><Icon name="user" size={21}/></span>Профиль</button>
</nav>
<MyPlaces open={tab==='places'} saved={saved} placeById={id=>placeById.get(id)}
 onOpenPlace={p=>{setTab('search');setPlannerOpen(false);open(p)}} onRoute={p=>{setTab('route');beginRoute(p)}} onToggleSaved={save}
 onPickHome={slot=>{setPickHome(slot);setSelected(null);setPlannerOpen(false);setTab('search');setSheet('peek')}}/>
<ProfilePage update={update} embedded={EMBED} open={tab==='profile'} onClose={()=>setTab('search')} reset={profileReset} loginAsk={loginAsk}
 viewCity={viewCity} mapCentre={centre} onAbout={()=>setAboutOpen(true)} live={live}/>
<Sheet open={aboutOpen} onOpenChange={setAboutOpen}><SheetContent className="detail cv-about"><SheetHeader><SheetTitle className="detail-title">О Cavi Maps</SheetTitle><SheetDescription>Карта Таджикистана · by Hamrivo</SheetDescription></SheetHeader><div className="detail-body"><p><b>Cavi Maps</b> — карта Таджикистана от Capline Group: объёмные дома, поиск мест, улиц и дорог, маршруты и навигатор. Карта работает и без интернета.</p><p>Изображение карты рисуется в браузере из векторных данных: карту можно поворачивать двумя пальцами и наклонять, дома показаны объёмом. Карта, поиск и маршруты используют собственную копию данных. Изменения администратора поступают в реальном времени через Firebase.</p><p>Названия существующих улиц взяты из открытых данных. Проектные названия Cavi Maps и приблизительные зоны микрорайонов отмечены в карточках; они не являются официальным реестром.</p><p>Контуры зданий Шайдона — <a href="https://github.com/microsoft/GlobalMLBuildingFootprints" target="_blank" rel="noreferrer">Microsoft Global ML Building Footprints</a>, лицензия ODbL. По остальной стране дома взяты из OpenStreetMap, а где там зданий нет — из того же набора Microsoft (выпуск 3 февраля 2026 года). Это машинное распознавание по спутниковым снимкам, а не официальный кадастр: часть домов в наборе отсутствует. Высота съёмкой не измерена: дом показан условной высотой 4 м, если OpenStreetMap не указывает его высоту или этажность, а в Шайдоне — пока этажность не указал администратор. Асфальт и полосы улиц по стране тоже взяты из OpenStreetMap: асфальтом показана улица с твёрдым покрытием в данных, а магистраль без указанного покрытия считается асфальтированной; полосы — из тегов lanes, иначе по одной в каждую сторону. Администратор может изменить любую улицу. Остановки, светофоры, деревья, скамейки, фонтаны, памятники и флагштоки по стране поставлены по данным OpenStreetMap; их объёмные модели упрощённые и повёрнуты к ближайшей улице. Пешеходные дорожки, тротуары, тропы и полевые дороги вблизи тоже нарисованы в масштабе по OpenStreetMap; газоны показаны там, где они отмечены в данных, а недостающие администратор может нарисовать сам. Дорожки, площади, газоны и флагштоки рисует администратор Cavi Maps по наблюдениям на месте; это не официальная схема благоустройства. Номера домов присвоены Cavi Maps по ближайшей улице и официальным адресом не являются.</p><p>Срез данных: 6 сентября 2026 года, дома по стране — 12 сентября 2026 года. 8 002 места, 6 440 домов Шайдона, 4 730 из них с нумерацией по улицам; 133 дома добавлены из выпуска Microsoft от 3 февраля 2026 года. Покрытие и точность зависят от исходных данных.</p><p>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>. Данные распространяются по лицензии ODbL. Выгрузка: <a href="https://download.geofabrik.de/asia/tajikistan.html" target="_blank" rel="noreferrer">Geofabrik</a>.</p><p>Отрисовка: <a href="https://maplibre.org/" target="_blank" rel="noreferrer">MapLibre GL JS</a>, лицензия BSD-3-Clause. Участки карты собираются в браузере из локальных данных Cavi Maps.</p><a href={siteUrl('/atlas-data/LICENSE.txt')} target="_blank" rel="noreferrer">Лицензия данных ↗</a><p>Маршрут приблизительный: учитывает направления дорог, но не пробки и ограничения поворотов. Пешком, на велосипеде и самокате маршрут идёт по тротуарам, дорожкам и улицам, где это разрешено. Голосовые подсказки произносит сам телефон. Избранное хранится в текущем браузере.</p><p className="coords">Cavi Maps {APP_VERSION} · by Capline Group</p></div></SheetContent></Sheet></main>
}



