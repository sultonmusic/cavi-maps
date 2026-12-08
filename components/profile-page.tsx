'use client';
// The Profile tab: brand, the reader's places (home, work, favourites), recent places and routes,
// the map saved for use without internet, settings, the app and the admin link. There are no
// accounts: everything is kept on this device by lib/profile-store.ts and lib/offline-maps.ts.
// It is a page over the map, above the bottom menu; settings open as pages sliding in from the right.
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Bike,Bus,Car,CarTaxiFront,Footprints,Scooter,type LucideIcon} from 'lucide-react';
import Icon from '@/components/cv-icons';
import {readTheme,writeTheme,onThemeChange,THEME_LABELS,type Theme} from '@/lib/theme';
import {APP_NAME,APP_BYLINE,APP_VERSION} from '@/lib/brand.mjs';
import {CITIES,REGIONS,cityAt,cityByName} from '@/lib/cities.mjs';
import {kindLabel,PLACE_KIND_LABELS} from '@/lib/place-kinds.mjs';
import {plural,distanceLabel,type SearchPlace} from '@/lib/place-search';
import {MODES,MODE_LABELS,type Mode} from '@/lib/travel.mjs';
import {readPrefs,writePrefs,readVoice,writeVoice,readBuildingDetail,writeBuildingDetail,readMode,writeMode,recentPlaces,recentRoutes,clearHistory,homePlace,setHomePlace,onProfileChange,type HomeSlot,type Prefs,type RecentPlace,type RecentRoute,type StoredPlace} from '@/lib/profile-store';
import {offlineSupported,offlineStatus,planArea,planGraph,saveUrls,clearSavedMaps,savedAreas,rememberArea,forgetAreas,buildInfo,type OfflineStatus,type SavedArea} from '@/lib/offline-maps';
import {cityArea,viewArea,formatBytes,type OfflineArea} from '@/lib/offline-areas.mjs';
import {siteUrl,SITE_ROOT} from '@/lib/site-url';
import type {Update} from '@/lib/update';

export type LiveState={connected:boolean;ready:boolean;error?:string|null};
type Props={
 /** A newer version of the site, and the way to install it. */
 update:Update;
 /** Inside the Android app: no «install» row and no admin link. */
 embedded?:boolean;
 open:boolean;onClose():void;
 /** Ids of the favourites, oldest first (the page's atlas-saved). */
 saved:string[];placeById(id:string):SearchPlace|undefined;
 onOpenPlace(p:SearchPlace):void;onRoute(p:SearchPlace):void;onToggleSaved(p:SearchPlace):void;
 onShowFavourites():void;onShowHistory():void;onPickHome(slot:HomeSlot):void;
 viewCity:string;mapCentre:[lon:number,lat:number];
 onAbout():void;
 live:LiveState;
};

/** The footer line about live map updates, in words a reader understands. */
export function liveLabel(live:{connected:boolean;ready:boolean}):string{
 return live.connected?'● Карта обновляется онлайн':live.ready?'○ Без связи — показаны сохранённые данные':'Подключение…';
}

const MODE_ICONS:Record<Mode,LucideIcon>={foot:Footprints,bike:Bike,scooter:Scooter,car:Car,bus:Bus,taxi:CarTaxiFront};
/** Areas bigger than this ask before downloading: people are often on mobile data. */
const ASK_ABOVE=30*1024*1024;
const COUNTRY_REGIONS=REGIONS.filter(region=>region!=='Вся страна');

type Snapshot={prefs:Prefs;voice:boolean;detail:boolean;mode:Mode;home:StoredPlace|null;work:StoredPlace|null;places:RecentPlace[];routes:RecentRoute[];areas:SavedArea[]};
function readAll():Snapshot{
 return {prefs:readPrefs(),voice:readVoice(),detail:readBuildingDetail(),mode:readMode(),home:homePlace('home'),work:homePlace('work'),places:recentPlaces(),routes:recentRoutes(),areas:savedAreas()};
}
/** Everything the page shows from the device, re-read on every change and whenever the page opens. */
function useProfile(open:boolean){
 const [snap,setSnap]=useState(readAll);
 useEffect(()=>onProfileChange(()=>setSnap(readAll())),[]);
 useEffect(()=>{if(open)setSnap(readAll())},[open]);
 return snap;
}
function useOnline(){
 const [online,setOnline]=useState(()=>typeof navigator==='undefined'||navigator.onLine!==false);
 useEffect(()=>{const on=()=>setOnline(true),off=()=>setOnline(false);
  window.addEventListener('online',on);window.addEventListener('offline',off);
  return()=>{window.removeEventListener('online',on);window.removeEventListener('offline',off)}},[]);
 return online;
}
function isStandalone(){
 try{return window.matchMedia('(display-mode: standalone)').matches||(navigator as Navigator&{standalone?:boolean}).standalone===true}catch{return false}
}
type InstallPrompt=Event&{prompt():Promise<void>;userChoice?:Promise<{outcome:string}>};

function placeTitle(p:SearchPlace){return p.tags['name:ru']||p.tags.name||p.tags['name:en']||'Точка на карте'}
function placeKind(p:SearchPlace){
 const t=p.tags,type=t['atlas:type'];
 if(type==='label')return PLACE_KIND_LABELS[t['atlas:place']]||'Место';
 if(type==='street')return 'Улица';
 if(type==='route')return 'Дорога';
 if(type==='district')return 'Микрорайон';
 if(type==='house')return t['atlas:house']?'Дом':'Здание';
 if(p.id.startsWith('point:'))return 'Место на карте';
 if(p.id.startsWith('coord:'))return 'Координаты';
 return kindLabel(t);
}
/** The town a place is in, when it is in one. */
function placeTown(p:SearchPlace){
 const town=cityAt(p.lat,p.lon)?.name;
 if(town)return town;
 const city=p.tags['addr:city'];
 return city&&!city.startsWith('Таджикистан')?city:'';
}
function placeAddress(p:SearchPlace){
 const t=p.tags;
 const street=[t['addr:street']||t['atlas:street'],t['addr:housenumber']||t['atlas:house']].filter(Boolean).join(', ');
 return [street,placeTown(p)].filter(Boolean).join(' · ');
}
function durationLabel(seconds:number){
 const minutes=Math.max(1,Math.ceil(seconds/60));
 if(minutes<60)return `${minutes} мин`;
 const hours=Math.floor(minutes/60),rest=minutes%60;
 return rest?`${hours} ч ${rest} мин`:`${hours} ч`;
}
function dayLabel(iso:string){
 const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
 return m?`${m[3]}.${m[2]}.${m[1]}`:iso;
}

function SwitchRow({icon,title,hint,on,disabled,onToggle}:{icon:string;title:string;hint:string;on:boolean;disabled?:boolean;onToggle(next:boolean):void}){
 return <button type="button" role="switch" aria-checked={on} disabled={disabled} className={'cv-row'+(disabled?' disabled':'')} onClick={()=>onToggle(!on)}>
  <span className="ic"><Icon name={icon} size={18}/></span><span className="tx"><b>{title}</b><small>{hint}</small></span><i className={'cv-tgl'+(on?' on':'')} aria-hidden="true"/>
 </button>;
}
type Sub='settings'|'map'|'navi'|'look'|'offline'|'about';
function useTheme(){
 const [theme,setTheme]=useState<Theme>(readTheme);
 useEffect(()=>onThemeChange(()=>setTheme(readTheme())),[]);
 return theme;
}
function CityOptions(){
 return <>{COUNTRY_REGIONS.map(region=><optgroup key={region} label={region}>
  {CITIES.filter(city=>city.region===region).map(city=><option key={city.name} value={city.name}>{city.name}</option>)}
 </optgroup>)}</>;
}

type Job={id:string;name:string;done:number;total:number};

export default function ProfilePage({open,onClose,saved,placeById,onOpenPlace,onRoute,onToggleSaved,onShowFavourites,onShowHistory,onPickHome,viewCity,mapCentre,onAbout,live,update,embedded}:Props){
 const snap=useProfile(open),online=useOnline();
 const [supported]=useState(offlineSupported);
 const [status,setStatus]=useState<OfflineStatus|null>(null);
 const [build,setBuild]=useState<{version:string|null;dataDate:string|null}|null>(null);
 const [choice,setChoice]=useState<string|null>(null);
 const [plan,setPlan]=useState<{id:string;files:number;bytes:number|null}|null>(null);
 const [graphPlan,setGraphPlan]=useState<{files:number;bytes:number|null}|null>(null);
 const [job,setJob]=useState<Job|null>(null);
 const [offlineNote,setOfflineNote]=useState('');
 const [appNote,setAppNote]=useState('');
 const [standalone,setStandalone]=useState(isStandalone);
 const abort=useRef<AbortController|null>(null),installEvent=useRef<InstallPrompt|null>(null);

 // Chrome offers installing only through this event; keep it for the «Установить» row.
 useEffect(()=>{
  const capture=(event:Event)=>{event.preventDefault();installEvent.current=event as InstallPrompt};
  const installed=()=>{installEvent.current=null;setStandalone(true)};
  window.addEventListener('beforeinstallprompt',capture);window.addEventListener('appinstalled',installed);
  return()=>{window.removeEventListener('beforeinstallprompt',capture);window.removeEventListener('appinstalled',installed)};
 },[]);

 const refreshStatus=()=>{offlineStatus().then(setStatus).catch(()=>{})};
 useEffect(()=>{
  if(!open)return;
  setAppNote('');
  refreshStatus();
  if(!build)buildInfo().then(setBuild).catch(()=>{});
  if(supported&&!graphPlan)planGraph().then(p=>setGraphPlan({files:p.urls.length,bytes:p.bytes})).catch(()=>{});
 },[open]);

 const homeCity=snap.prefs.homeCity;
 const areaKey=choice??(homeCity||(viewCity!=='Таджикистан'&&cityByName(viewCity)?viewCity:'Шайдон'));
 function areaFor(key:string):OfflineArea|null{
  if(key==='view'){
   const [lon,lat]=mapCentre,town=cityAt(lat,lon)?.name;
   return {...viewArea(lon,lat),id:`view:${lat.toFixed(3)},${lon.toFixed(3)}`,name:town?`${town} · видимая часть`:`Участок ${lat.toFixed(3)}, ${lon.toFixed(3)}`};
  }
  const city=cityByName(key);
  return city&&city.r!==null?cityArea(city):null;
 }
 useEffect(()=>{
  if(!open||!supported)return;
  const area=areaFor(areaKey);
  if(!area){setPlan(null);return}
  let current=true;
  planArea(area).then(p=>{if(current)setPlan({id:area.id,files:p.urls.length,bytes:p.bytes})}).catch(()=>{if(current)setPlan(null)});
  return()=>{current=false};
 },[open,supported,areaKey,mapCentre[0],mapCentre[1]]);

 async function save(area:{id:string;name:string},urls:string[],bytes:number|null,remember:SavedArea|null){
  if(job)return;
  if(bytes!==null&&bytes>ASK_ABOVE&&!window.confirm(`Загрузить ≈ ${formatBytes(bytes)}? Лучше делать это по Wi‑Fi.`))return;
  const controller=new AbortController();abort.current=controller;
  setOfflineNote('');setJob({id:area.id,name:area.name,done:0,total:urls.length});
  try{
   const result=await saveUrls(urls,(done,total)=>setJob(current=>current&&current.id===area.id?{...current,done,total}:current),controller.signal);
   if(result.aborted)setOfflineNote('Сохранение остановлено. Уже загруженные файлы останутся на устройстве.');
   else if(result.failed.length)setOfflineNote(`Часть файлов не сохранилась (${result.failed.length}). Проверьте интернет и повторите.`);
   else setOfflineNote(`Готово: «${area.name}» сохранён на устройстве.`);
   if(remember&&!result.aborted&&result.failed.length<urls.length)rememberArea({...remember,at:Date.now()});
  }catch{setOfflineNote('Не удалось сохранить. Проверьте интернет и повторите.')}
  finally{abort.current=null;setJob(null);refreshStatus()}
 }
 async function saveArea(area:OfflineArea){
  if(job)return;
  setOfflineNote('Готовим список файлов…');
  try{
   const p=await planArea(area);
   if(!p.urls.length){setOfflineNote('Для этого места нет данных карты.');return}
   await save(area,p.urls,p.bytes,{id:area.id,name:area.name,files:p.urls.length,bytes:p.bytes,at:Date.now(),lat:area.lat,lon:area.lon,r:area.r});
  }catch{setOfflineNote('Не удалось подготовить участок. Проверьте интернет и повторите.')}
 }
 async function saveGraph(){
  if(job)return;
  try{const p=await planGraph();await save({id:'graph',name:'Маршруты без интернета'},p.urls,p.bytes,null)}
  catch{setOfflineNote('Не удалось загрузить дорожную сеть. Проверьте интернет и повторите.')}
 }
 function areaOf(saved:SavedArea):OfflineArea|null{
  if(Number.isFinite(saved.lat)&&Number.isFinite(saved.lon)&&Number.isFinite(saved.r))return {id:saved.id,name:saved.name,lat:saved.lat!,lon:saved.lon!,r:saved.r!};
  return saved.id.startsWith('city:')?areaFor(saved.id.slice(5)):null;
 }
 async function clearMaps(){
  if(job||!window.confirm('Удалить сохранённые участки карты? Приложение продолжит работать, участки загрузятся снова при наличии интернета.'))return;
  try{const removed=await clearSavedMaps();forgetAreas();setOfflineNote(`Удалено файлов: ${removed}`)}
  catch{setOfflineNote('Не удалось удалить сохранённые участки.')}
  refreshStatus();
 }

 async function install(){
  const prompt=installEvent.current;
  if(prompt){
   installEvent.current=null;
   try{await prompt.prompt();const outcome=await prompt.userChoice;if(outcome?.outcome==='accepted')setStandalone(true)}catch{}
   return;
  }
  setAppNote(/iPhone|iPad|iPod/.test(navigator.userAgent)?'В Safari нажмите «Поделиться», затем «На экран „Домой“».':'В меню браузера выберите «Установить приложение» или «Добавить на главный экран».');
 }
 async function share(){
  const url=location.origin+SITE_ROOT;
  try{if(navigator.share){await navigator.share({title:APP_NAME,text:`Карта Таджикистана — ${APP_NAME} ${APP_BYLINE}`,url});return}}
  catch(error){if((error as Error)?.name==='AbortError')return}
  try{await navigator.clipboard.writeText(url);setAppNote('Ссылка скопирована')}catch{setAppNote(`Ссылка: ${url}`)}
 }

 /** A stored place with the map's current name for it (a renamed street, an edited business). It keeps
     the point the reader chose: «Дом» picked by a tap on a street is that spot, not the street's middle.
     A business moves with the administrator's edits, as the page's own refresh does. */
 const fresh=(p:SearchPlace):SearchPlace=>{const now=placeById(p.id);if(!now)return p;return p.id.startsWith('business:')?now:{...p,tags:now.tags}};
 const favourites=saved.slice().reverse().map(id=>placeById(id)).filter((p):p is SearchPlace=>!!p).slice(0,5);
 const recent=snap.places.slice(0,5),routes=snap.routes.slice(0,3);
 const pct=job&&job.total?Math.round(job.done/job.total*100):0;
 const busy=!!job;

 const usage=status?.usage??null,quota=status?.quota??null;
 const areaPlan=plan&&plan.id===areaFor(areaKey)?.id?plan:null;
 const planHint=!areaPlan?'Считаем размер…':areaPlan.bytes!==null?`≈ ${formatBytes(areaPlan.bytes)} · ${areaPlan.files} ${plural(areaPlan.files,'файл','файла','файлов')}`:`${areaPlan.files} ${plural(areaPlan.files,'файл','файла','файлов')}`;
 const usageText=usage!==null?formatBytes(usage):'—';
 const theme=useTheme();

 // Settings open as pages sliding in from the right, one over the other; «Назад» closes the top one.
 const [subs,setSubs]=useState<Sub[]>([]);
 useEffect(()=>{if(!open)setSubs([])},[open]);
 const openSub=(id:Sub)=>setSubs(list=>[...list.filter(x=>x!==id),id]);
 const back=()=>setSubs(list=>list.slice(0,-1));
 const [scrolled,setScrolled]=useState(false);

 function tile(slot:HomeSlot,icon:string,title:string,p:StoredPlace|null){
  if(!p)return <button type="button" className="cv-tile" onClick={()=>onPickHome(slot)}><span className="pt-ic"><Icon name={icon} size={18}/></span><b>{title}</b><small className="blue">Указать</small></button>;
  return <div className="cv-tile">
   <button type="button" className="cv-tile-main" onClick={()=>onOpenPlace(fresh(p))}><span className="pt-ic"><Icon name={icon} size={18}/></span><b>{title}</b><small>{placeTitle(p)}</small></button>
   <span className="cv-tile-acts"><button type="button" onClick={()=>onRoute(fresh(p))}>Маршрут</button><button type="button" aria-label={`Удалить адрес «${title}»`} onClick={()=>setHomePlace(slot,null)}><Icon name="x" size={14}/></button></span>
  </div>;
 }
 const head=(title:string)=><div className="cv-pf-head"><button type="button" className="cv-round" aria-label="Назад" onClick={back}><Icon name="back" size={18}/></button><h2>{title}</h2><span style={{width:38}}/></div>;
 const sub=(id:Sub,title:string,body:ReactNode)=><section className={'cv-page cv-sub'+(subs.includes(id)?' on':'')} style={{zIndex:42+Math.max(0,subs.indexOf(id))}} aria-hidden={!subs.includes(id)} aria-label={title}>{head(title)}<div className="cv-page-in">{body}</div></section>;

 return <>
  <section className={'cv-page'+(open?' on':'')} aria-hidden={!open} aria-label="Профиль" onScroll={e=>setScrolled(e.currentTarget.scrollTop>4)}>
   <div className={'cv-pf-head'+(scrolled?' sh':'')}><h1>Профиль</h1><button type="button" className="cv-round" aria-label="Настройки" onClick={()=>openSub('settings')}><Icon name="gear" size={18}/></button></div>
   <div className="cv-page-in">
    {update.available&&<div className="cv-update" role="status"><b>Доступна новая версия</b><span>Скачайте обновление: карта сразу перезапустится в новой версии.</span><button type="button" className="cv-btn primary" disabled={update.installing} onClick={()=>void update.install()}><Icon name="download" size={18}/>{update.installing?'Скачиваем…':'Скачать обновление'}</button></div>}
    {update.failed&&<p className="cv-hint" role="alert">{update.failed}</p>}
    <div className="cv-brand">
     <div className="cv-brand-row"><div><div className="cv-logo">CAVI MAPS</div><div className="cv-logo-sub">{APP_BYLINE}</div></div><span className={'cv-online'+(online?'':' off')} role="status"><i/>{online?'Онлайн':'Без интернета'}</span></div>
     <div className="cv-brand-stats">
      <div><b>{saved.length.toLocaleString('ru-RU')}</b><small>в избранном</small></div>
      <div><b>{(snap.places.length+snap.routes.length).toLocaleString('ru-RU')}</b><small>недавних</small></div>
      <div><b>{usage!==null?formatBytes(usage):'—'}</b><small>на устройстве</small></div>
     </div>
     <div className="cv-brand-note"><Icon name="shield" size={14}/>Вход не нужен: избранное, история и настройки хранятся только на этом устройстве.</div>
    </div>

    <div className="cv-group-h">Мои места</div>
    <div className="cv-tiles">
     {tile('home','home','Дом',snap.home)}
     {tile('work','work','Работа',snap.work)}
     <button type="button" className="cv-tile" onClick={onShowFavourites}><span className="pt-ic"><Icon name="bookmark" size={18}/></span><b>Избранное</b><small>{saved.length} {plural(saved.length,'место','места','мест')}</small></button>
     <button type="button" className="cv-tile" onClick={onShowHistory}><span className="pt-ic"><Icon name="clock" size={18}/></span><b>История</b><small>{snap.places.length+snap.routes.length} {plural(snap.places.length+snap.routes.length,'запись','записи','записей')}</small></button>
    </div>

    {favourites.length>0&&<><div className="cv-group-h">Избранное</div><div className="cv-group">
     {favourites.map(p=><div className="cv-row" key={p.id}>
      <button type="button" className="cv-row-main" onClick={()=>onOpenPlace(p)}><span className="ic"><Icon name="bookmark" size={18}/></span><span className="tx"><b>{placeTitle(p)}</b><small>{[placeKind(p),placeTown(p)].filter(Boolean).join(' · ')}</small></span></button>
      <button type="button" className="cv-icon-btn" onClick={()=>onToggleSaved(p)} aria-label={`Убрать «${placeTitle(p)}» из избранного`}><Icon name="x" size={16}/></button>
     </div>)}
    </div></>}

    <div className="cv-group-h">Недавнее</div>
    <div className="cv-group">
     {recent.map(p=><button type="button" className="cv-row" key={'p'+p.id} onClick={()=>onOpenPlace(fresh(p))}><span className="ic"><Icon name="clock" size={18}/></span><span className="tx"><b>{placeTitle(p)}</b><small>{[placeKind(p),placeTown(p)].filter(Boolean).join(' · ')}</small></span></button>)}
     {routes.map(r=><button type="button" className="cv-row" key={'r'+r.to.id+r.mode} onClick={()=>onRoute(fresh(r.to))}><span className="ic"><Icon name="route" size={18}/></span><span className="tx"><b>До «{placeTitle(r.to)}»</b><small>{MODE_LABELS[r.mode]} · {durationLabel(r.seconds)} · {distanceLabel(r.meters)}</small></span></button>)}
     {!recent.length&&!routes.length?<p className="cv-row cv-muted">Здесь появятся места и маршруты, которые вы открывали.</p>
      :<button type="button" className="cv-row danger" onClick={()=>{if(window.confirm('Очистить историю мест и маршрутов?'))clearHistory()}}><span className="ic"><Icon name="trash" size={18}/></span><span className="tx"><b>Очистить историю</b></span></button>}
    </div>

    <div className="cv-group cv-gap">
     <button type="button" className="cv-row" onClick={()=>openSub('offline')}><span className="ic c-blue"><Icon name="download" size={18}/></span><span className="tx"><b>Карта без интернета</b><small>{usageText} на устройстве</small></span><Icon name="chev" size={16} className="chev"/></button>
     <button type="button" className="cv-row" onClick={()=>openSub('settings')}><span className="ic"><Icon name="gear" size={18}/></span><span className="tx"><b>Настройки</b><small>Город, 3D, голос, тема</small></span><Icon name="chev" size={16} className="chev"/></button>
     <button type="button" className="cv-row" onClick={()=>openSub('about')}><span className="ic c-green"><Icon name="info" size={18}/></span><span className="tx"><b>О приложении</b><small>Обновление, GPS, источники данных</small></span><Icon name="chev" size={16} className="chev"/></button>
    </div>
    {!embedded&&<div className="cv-group cv-gap"><a className="cv-row" href={siteUrl('/admin')}><span className="ic c-violet"><Icon name="shield" size={18}/></span><span className="tx"><b>Панель администратора</b><small>Управление картой (нужен вход)</small></span><Icon name="chev" size={16} className="chev"/></a></div>}
    <Foot/>
   </div>
  </section>

  {sub('settings','Настройки',<>
   <div className="cv-group">
    <button type="button" className="cv-row" onClick={()=>openSub('map')}><span className="ic c-blue"><Icon name="map2" size={18}/></span><span className="tx"><b>Карта</b><small>Город, 3D, здания</small></span><Icon name="chev" size={16} className="chev"/></button>
    <button type="button" className="cv-row" onClick={()=>openSub('navi')}><span className="ic c-green"><Icon name="navi" size={18}/></span><span className="tx"><b>Навигация</b><small>Голос, транспорт</small></span><Icon name="chev" size={16} className="chev"/></button>
    <button type="button" className="cv-row" onClick={()=>openSub('look')}><span className="ic c-violet"><Icon name="palette" size={18}/></span><span className="tx"><b>Внешний вид</b><small>{THEME_LABELS[theme]}</small></span><Icon name="chev" size={16} className="chev"/></button>
    <button type="button" className="cv-row" onClick={()=>openSub('offline')}><span className="ic c-amber"><Icon name="download" size={18}/></span><span className="tx"><b>Карта без интернета</b><small>{usageText}</small></span><Icon name="chev" size={16} className="chev"/></button>
   </div>
   <div className="cv-group cv-gap">
    <button type="button" className="cv-row" onClick={()=>openSub('about')}><span className="ic"><Icon name="info" size={18}/></span><span className="tx"><b>О приложении</b><small>Версия, GPS, обновления</small></span><Icon name="chev" size={16} className="chev"/></button>
   </div>
  </>)}

  {sub('map','Карта',<>
   <div className="cv-group">
    <label className="cv-row"><span className="ic"><Icon name="city" size={18}/></span><span className="tx"><b>Мой город</b><small>Для поиска и сохранения карты</small></span>
     <span className="cv-sel"><select value={homeCity??''} onChange={e=>{const value=e.target.value||null;writePrefs(value?{homeCity:value}:{homeCity:null,openInHomeCity:false})}}><option value="">Не выбран</option><CityOptions/></select><Icon name="chev" size={14}/></span></label>
    <SwitchRow icon="pin" title="Открывать в моём городе" hint={homeCity?`Карта откроется в г. ${homeCity}`:'Сначала выберите город'} on={!!homeCity&&snap.prefs.openInHomeCity} disabled={!homeCity} onToggle={on=>writePrefs({openInHomeCity:on})}/>
   </div>
   <div className="cv-group-h">Вид карты</div>
   <div className="cv-group">
    <SwitchRow icon="cube" title="3D при запуске" hint="Объёмные дома сразу после открытия" on={snap.prefs.start3d} onToggle={on=>writePrefs({start3d:on})}/>
    <SwitchRow icon="build" title="Подробные здания" hint="Окна, крыши и деревья вблизи. Отключите на слабом телефоне" on={snap.detail} onToggle={writeBuildingDetail}/>
   </div>
  </>)}

  {sub('navi','Навигация',<>
   <div className="cv-group"><SwitchRow icon="vol" title="Голосовые подсказки" hint="Навигатор проговаривает повороты" on={snap.voice} onToggle={writeVoice}/></div>
   <div className="cv-group-h" id="profile-mode-label">Способ передвижения по умолчанию</div>
   <div className="cv-group"><div className="cv-tmodes" role="group" aria-labelledby="profile-mode-label">
    {MODES.map(m=>{const ModeIcon=MODE_ICONS[m];return <button type="button" key={m} className={snap.mode===m?'on':''} aria-pressed={snap.mode===m} onClick={()=>writeMode(m)}><ModeIcon size={16} aria-hidden="true"/>{MODE_LABELS[m]}</button>})}
   </div></div>
  </>)}

  {sub('look','Внешний вид',<>
   <div className="cv-group"><div className="cv-seg" role="radiogroup" aria-label="Тема">
    {(['light','dark','auto'] as Theme[]).map(t=><button type="button" key={t} role="radio" aria-checked={theme===t} className={theme===t?'on':''} onClick={()=>writeTheme(t)}><Icon name={t==='light'?'sun':t==='dark'?'moon':'auto'} size={16}/>{t==='light'?'Светлая':t==='dark'?'Тёмная':'Авто'}</button>)}
   </div></div>
   <p className="cv-hint">«Авто» — как в настройках телефона. Тема меняет оформление; сама карта остаётся светлой.</p>
  </>)}

  {sub('offline','Карта без интернета',!supported?<p className="cv-hint">Сохранять карту можно, когда сайт открыт по защищённому адресу https:// — например, capline-tj-map.web.app.</p>:<>
   <div className="cv-group"><div className="cv-storage">
    <div className="st-top"><b>{usageText}</b><small>{usage!==null&&quota!==null?`свободно ≈ ${formatBytes(Math.max(0,quota-usage))}`:''}</small></div>
    <div className="cv-bar"><i style={{width:usage!==null&&quota?Math.max(2,Math.min(100,usage/quota*100))+'%':'0%'}}/></div>
    <small className="cv-muted">Файлов карты: {status?.mapFiles??0}{status?.graphSaved?' · маршруты сохранены':''}</small>
   </div></div>
   <div className="cv-group-h">Сохранить</div>
   <div className="cv-group">
    <div className="cv-row"><span className="ic"><Icon name="download" size={18}/></span><span className="tx"><b>Участок карты</b><small>{planHint}</small></span>
     <span className="cv-sel"><select aria-label="Участок карты" value={areaKey} disabled={busy} onChange={e=>setChoice(e.target.value)}><option value="view">Видимая часть</option><CityOptions/></select><Icon name="chev" size={14}/></span>
     <button type="button" className="cv-dl" aria-label="Сохранить участок" disabled={busy||!online||!areaFor(areaKey)} onClick={()=>{const area=areaFor(areaKey);if(area)void saveArea(area)}}><Icon name="download" size={16}/></button></div>
    {job&&<div className="cv-row cv-job"><div className="cv-bar"><i style={{width:pct+'%'}}/></div><span className="tx"><small aria-live="polite">{job.total?`Сохраняем «${job.name}»: ${job.done} из ${job.total}…`:`Готовим «${job.name}»…`}</small></span><button type="button" className="cv-pill" onClick={()=>abort.current?.abort()}>Остановить</button></div>}
    <div className="cv-row"><span className="ic"><Icon name="route" size={18}/></span><span className="tx"><b>Маршруты без интернета</b><small>Дорожная сеть всей страны{graphPlan?.bytes!=null?` · ≈ ${formatBytes(graphPlan.bytes)}`:''}</small></span>
     {status?.graphSaved?<span className="cv-tag g"><Icon name="check" size={12}/>Готово</span>:<button type="button" className="cv-pill" disabled={busy||!online} onClick={()=>void saveGraph()}>Сохранить</button>}</div>
   </div>
   <p className="cv-hint" aria-live="polite">{!online?'Сейчас нет интернета: новые участки сохранить не получится.':offlineNote||'Карта вдоль построенного маршрута сохраняется автоматически.'}</p>
   {snap.areas.length>0&&<><div className="cv-group-h">Сохранённые участки</div><div className="cv-group">{snap.areas.map(a=>{const area=areaOf(a);return <div className="cv-row" key={a.id}><span className="ic"><Icon name="map2" size={18}/></span><span className="tx"><b>{a.name}</b><small>{a.bytes!==null?formatBytes(a.bytes):`${a.files} ${plural(a.files,'файл','файла','файлов')}`} · {new Date(a.at).toLocaleDateString('ru-RU')}</small></span>{area&&<button type="button" className="cv-pill soft" disabled={busy||!online} onClick={()=>void saveArea(area)} aria-label={`Обновить «${a.name}»`}>Обновить</button>}</div>})}</div></>}
   {(status?.mapFiles||snap.areas.length)?<div className="cv-group cv-gap"><button type="button" className="cv-row danger" disabled={busy} onClick={()=>void clearMaps()}><span className="ic"><Icon name="trash" size={18}/></span><span className="tx"><b>Удалить сохранённые карты</b></span></button></div>:null}
  </>)}

  {sub('about','О приложении',<>
   <div className="cv-about-logo"><b>CAVI MAPS</b><small>{APP_BYLINE} · версия {APP_VERSION}</small></div>
   <div className="cv-group">
    {!update.available&&<button type="button" className="cv-row" disabled={update.checking} onClick={()=>void update.check()}><span className="ic"><Icon name="refresh" size={18}/></span><span className="tx"><b>Проверить обновление</b><small>{update.checking?'Проверяем…':'Установлена последняя версия'}</small></span></button>}
    {!standalone&&!embedded&&<button type="button" className="cv-row" onClick={()=>void install()}><span className="ic"><Icon name="phoneApp" size={18}/></span><span className="tx"><b>Установить на телефон</b><small>{APP_NAME} на главном экране, как обычное приложение</small></span></button>}
    <button type="button" className="cv-row" onClick={()=>void share()}><span className="ic"><Icon name="share" size={18}/></span><span className="tx"><b>Поделиться картой</b><small>Отправить ссылку на {APP_NAME}</small></span></button>
    <a className="cv-row" href={siteUrl('/gps-help.html')} target="_blank" rel="noreferrer"><span className="ic"><Icon name="gps" size={18}/></span><span className="tx"><b>Как включить GPS</b><small>Если навигатор не видит местоположение</small></span><Icon name="chev" size={16} className="chev"/></a>
    <button type="button" className="cv-row" onClick={onAbout}><span className="ic"><Icon name="info" size={18}/></span><span className="tx"><b>О карте и данных</b><small>Источники, лицензии, точность</small></span><Icon name="chev" size={16} className="chev"/></button>
    <a className="cv-row" href={siteUrl('/street-sources.html')} target="_blank" rel="noreferrer"><span className="ic"><Icon name="sign" size={18}/></span><span className="tx"><b>Названия улиц Шайдона</b><small>Источники и проектные названия</small></span><Icon name="chev" size={16} className="chev"/></a>
   </div>
   {appNote&&<p className="cv-hint" role="status">{appNote}</p>}
   <Foot/>
  </>)}
 </>;

 function Foot(){
  return <p className="cv-foot-p">
   <b>CAVI MAPS</b> {APP_BYLINE}
   <br/>Версия {APP_VERSION}{build?.version?` · сборка ${build.version}`:''}
   <br/>© участники OpenStreetMap, ODbL{build?.dataDate?` · срез данных ${dayLabel(build.dataDate)}`:''}
   <br/><span title={live.error||undefined}>{liveLabel(live)}</span>
  </p>;
 }
}
