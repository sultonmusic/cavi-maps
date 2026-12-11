'use client';
// The Profile tab. Signed out it is the sign-in screen (SMS code or Google, lib/user-auth.ts); signed in:
// the person, their places (home, work, favourites, history), the map saved for use without internet,
// settings and help. Places, history and saved maps stay on this device (lib/profile-store.ts, lib/offline-maps.ts).
// It is a page over the map, above the bottom menu; settings open as pages sliding in from the right.
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Bike,Bus,Car,CarTaxiFront,Footprints,Scooter,type LucideIcon} from 'lucide-react';
import Icon from '@/components/cv-icons';
import {putAside} from '@/lib/account-data';
import {readTheme,writeTheme,onThemeChange,THEME_LABELS,readTextSize,writeTextSize,type Theme,type TextSize} from '@/lib/theme';
import {APP_NAME,APP_BYLINE,APP_VERSION} from '@/lib/brand.mjs';
import {CITIES,REGIONS,cityAt,cityByName} from '@/lib/cities.mjs';
import {kindLabel,PLACE_KIND_LABELS} from '@/lib/place-kinds.mjs';
import {plural,distanceLabel,type SearchPlace} from '@/lib/place-search';
import {MODES,MODE_LABELS,type Mode} from '@/lib/travel.mjs';
import {readPrefs,writePrefs,readVoice,writeVoice,readBuildingDetail,writeBuildingDetail,readMode,writeMode,recentPlaces,recentRoutes,clearHistory,homePlace,setHomePlace,onProfileChange,type HomeSlot,type Prefs,type RecentPlace,type RecentRoute,type StoredPlace} from '@/lib/profile-store';
import {offlineSupported,offlineStatus,planArea,planGraph,saveUrls,clearSavedMaps,savedAreas,rememberArea,forgetAreas,buildInfo,type OfflineStatus,type SavedArea} from '@/lib/offline-maps';
import {cityArea,viewArea,formatBytes,type OfflineArea} from '@/lib/offline-areas.mjs';
import {siteUrl,SITE_ROOT} from '@/lib/site-url';
import SupportChat from '@/components/support-chat';
import type {Update} from '@/lib/update';
import {useBackLayer} from '@/lib/back';
import {LANGS,readLang,writeLang} from '@/lib/i18n';
import {useUser,sendCode,signInWithGoogle,setName,signOutUser,signInLabel,formatLocal,authError} from '@/lib/user-auth';
import type {ConfirmationResult,User} from 'firebase/auth';

export type LiveState={connected:boolean;ready:boolean;error?:string|null};
type Props={
 /** A newer version of the site, and the way to install it. */
 update:Update;
 /** Inside the Android app: no «install» row. */
 embedded?:boolean;
 open:boolean;onClose():void;
 /** Grows when the «Профиль» tab is tapped again: back to the first page. */
 reset:number;
 /** Grows when something asks for the sign-in page. */
 loginAsk:number;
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

export function placeTitle(p:SearchPlace){return p.tags['name:ru']||p.tags.name||p.tags['name:en']||'Точка на карте'}
export function placeKind(p:SearchPlace){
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
export function placeAddress(p:SearchPlace){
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

/** One step «Назад» can take back while it is on screen. */
function BackLayer({close}:{close():void}){useBackLayer(true,close);return null}
function SwitchRow({icon,title,hint,on,disabled,onToggle}:{icon:string;title:string;hint:string;on:boolean;disabled?:boolean;onToggle(next:boolean):void}){
 return <button type="button" role="switch" aria-checked={on} disabled={disabled} className={'cv-row'+(disabled?' disabled':'')} onClick={()=>onToggle(!on)}>
  <span className="ic"><Icon name={icon} size={18}/></span><span className="tx"><b>{title}</b><small>{hint}</small></span><i className={'cv-tgl'+(on?' on':'')} aria-hidden="true"/>
 </button>;
}
type Sub='login'|'help'|'chat'|'map'|'navi'|'look'|'lang'|'offline'|'about'|'account';

/** Sign-in: phone → SMS code → name, or Google. Telegram comes later. On a dark, slowly moving background. */
function AuthView({online,checking,onBack}:{online:boolean;checking:boolean;onBack():void}){
 const [step,setStep]=useState<'phone'|'code'>('phone');
 const [phone,setPhone]=useState('');
 const [digits,setDigits]=useState<string[]>(Array(6).fill(''));
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [left,setLeft]=useState(0);
 const confirmation=useRef<ConfirmationResult|null>(null);
 const boxes=useRef<(HTMLInputElement|null)[]>([]);
 useEffect(()=>{if(left<=0)return;const t=setTimeout(()=>setLeft(left-1),1000);return()=>clearTimeout(t)},[left]);

 async function send(){
  if(busy)return;setBusy(true);setError('');
  try{confirmation.current=await sendCode(phone,'cv-send-code');setStep('code');setDigits(Array(6).fill(''));setLeft(60);setTimeout(()=>boxes.current[0]?.focus(),60)}
  catch(e){setError(authError(e))}
  finally{setBusy(false)}
 }
 async function check(code:string){
  if(!confirmation.current)return;setBusy(true);setError('');
  try{await confirmation.current.confirm(code)}
  catch(e){setError(authError(e));setDigits(Array(6).fill(''));setTimeout(()=>boxes.current[0]?.focus(),60)}
  finally{setBusy(false)}
 }
 function typeDigit(i:number,value:string){
  const clean=value.replace(/\D/g,'');
  const next=[...digits];
  if(clean.length>1){clean.slice(0,6-i).split('').forEach((d,k)=>next[i+k]=d)}else next[i]=clean;
  setDigits(next);
  const code=next.join('');
  if(code.length===6&&!next.includes('')){void check(code);return}
  if(clean)boxes.current[Math.min(5,i+Math.max(1,clean.length))]?.focus();
 }
 async function google(){
  if(busy)return;setBusy(true);setError('');
  try{await signInWithGoogle()}catch(e){setError(authError(e))}finally{setBusy(false)}
 }

 return <div className="cv-auth">
  <div className="cv-aurora" aria-hidden="true"><i/><i/><i/></div>
  <div className="cv-auth-bar"><button type="button" className="cv-round" aria-label="Назад" onClick={onBack}><Icon name="back" size={18}/></button></div>
  <div className="cv-auth-top"><div className="cv-auth-logo">CAVI MAPS</div><div className="cv-auth-sub">{APP_BYLINE}</div></div>
  {!checking&&<div className="cv-auth-card">
   {step==='phone'?<div className="cv-step" key="phone">
    <h2>Вход</h2>
    <p>Введите номер телефона — пришлём код</p>
    <label className="cv-phone"><span>🇹🇯 +992</span><input inputMode="numeric" autoComplete="tel-national" placeholder="90 123 45 67" value={phone} onChange={e=>{setPhone(formatLocal(e.target.value));setError('')}} onKeyDown={e=>{if(e.key==='Enter'&&phone.replace(/\D/g,'').length===9)void send()}} aria-label="Номер телефона"/></label>
    <button type="button" id="cv-send-code" className="cv-btn primary cv-w" disabled={busy||!online||phone.replace(/\D/g,'').length<9} onClick={()=>void send()}>{busy?'Отправляем…':'Получить код'}</button>
    <div className="cv-or"><span>или</span></div>
    <div className="cv-alt">
     <button type="button" className="cv-btn soft" disabled={busy||!online} onClick={()=>void google()}><b className="g">G</b>Google</button>
    </div>
   </div>:<div className="cv-step" key="code">
    <BackLayer close={()=>{setStep('phone');setError('')}}/>
    <button type="button" className="cv-link-back" onClick={()=>{setStep('phone');setError('')}}><Icon name="back" size={16}/>Изменить номер</button>
    <h2>Код из SMS</h2>
    <p>Отправили на +992 {phone}</p>
    <div className={'cv-otp'+(error?' err':'')}>
     {digits.map((d,i)=><input key={i} ref={el=>{boxes.current[i]=el}} inputMode="numeric" autoComplete={i===0?'one-time-code':'off'} maxLength={i===0?6:1} value={d} disabled={busy} aria-label={`Цифра ${i+1}`}
      onChange={e=>typeDigit(i,e.target.value)} onKeyDown={e=>{if(e.key==='Backspace'&&!d&&i>0)boxes.current[i-1]?.focus()}}/>)}
    </div>
    <button type="button" className="cv-resend" disabled={left>0||busy} onClick={()=>void send()}>{left>0?`Отправить снова через ${left} с`:'Отправить код снова'}</button>
   </div>}
   {!online&&<p className="cv-auth-err">Для входа нужен интернет.</p>}
   {error&&<p className="cv-auth-err" role="alert">{error}</p>}
  </div>}
  <p className="cv-terms">Продолжая, вы принимаете <a href={siteUrl('/terms.html')} target="_blank" rel="noreferrer">условия использования</a> и <a href={siteUrl('/privacy.html')} target="_blank" rel="noreferrer">политику конфиденциальности</a></p>
 </div>;
}

/** After an SMS sign-in Firebase knows only the number: ask for a name once. */
function NameStep({onDone}:{onDone():void}){
 const [name,setValue]=useState('');const [busy,setBusy]=useState(false);const [error,setError]=useState('');
 async function save(){if(!name.trim()||busy)return;setBusy(true);try{await setName(name);onDone()}catch(e){setError(authError(e));setBusy(false)}}
 return <div className="cv-auth">
  <div className="cv-aurora" aria-hidden="true"><i/><i/><i/></div>
  <div className="cv-auth-top"><div className="cv-auth-logo">CAVI MAPS</div><div className="cv-auth-sub">{APP_BYLINE}</div></div>
  <div className="cv-auth-card"><div className="cv-step">
   <h2>Как вас зовут?</h2>
   <p>Имя видно только вам</p>
   <label className="cv-phone"><input autoFocus placeholder="Имя" maxLength={30} autoComplete="given-name" value={name} onChange={e=>setValue(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')void save()}} aria-label="Имя"/></label>
   <button type="button" className="cv-btn primary cv-w" disabled={busy||!name.trim()} onClick={()=>void save()}>Готово</button>
   {error&&<p className="cv-auth-err" role="alert">{error}</p>}
  </div></div>
 </div>;
}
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

/** «Аккаунт»: the name (editable), how the person signs in, and signing out. */
// The phone's WebView often shows no confirm() dialog and answers «no»: the row asks itself, a second tap signs out.
// One stray tap on the cross must not lose a saved address: it asks first.
export function RemoveAddress({title,onRemove}:{title:string;onRemove():void}){
 const [asking,setAsking]=useState(false);
 useEffect(()=>{if(!asking)return;const t=setTimeout(()=>setAsking(false),4000);return()=>clearTimeout(t)},[asking]);
 return <button type="button" aria-label={`Удалить адрес «${title}»`} onClick={()=>{if(asking)onRemove();setAsking(!asking)}}>{asking?'Удалить?':<Icon name="x" size={14}/>}</button>;
}
function SignOutRow({label,uid}:{label:string;uid?:string}){
 const [asking,setAsking]=useState(false);
 useEffect(()=>{if(!asking)return;const t=setTimeout(()=>setAsking(false),4000);return()=>clearTimeout(t)},[asking]);
 return <button type="button" className="cv-row danger" onClick={()=>{if(!asking){setAsking(true);return}setAsking(false);void signOutUser().then(()=>{if(uid){putAside(uid);try{sessionStorage.setItem('cavi:back-to','profile')}catch{}location.reload()}})}}><span className="ic"><Icon name="logout" size={18}/></span><span className="tx"><b>{asking?'Нажмите ещё раз, чтобы выйти':label}</b></span></button>;
}
function AccountBody({user,onSaved}:{user:User;onSaved():void}){
 const [name,setValue]=useState(user.displayName??'');const [note,setNote]=useState('');
 useEffect(()=>setValue(user.displayName??''),[user.uid,user.displayName]);
 async function save(){const v=name.trim();if(!v||v===user.displayName)return;try{await setName(v);onSaved();setNote('Имя сохранено')}catch(e){setNote(authError(e))}}
 return <>
  <div className="cv-group">
   <label className="cv-row"><span className="ic"><Icon name="user" size={18}/></span><span className="tx"><small>Имя</small><input className="cv-inl" maxLength={30} value={name} onChange={e=>{setValue(e.target.value);setNote('')}} onBlur={()=>void save()} onKeyDown={e=>{if(e.key==='Enter')(e.target as HTMLInputElement).blur()}}/></span><Icon name="edit" size={16} className="chev"/></label>
   <div className="cv-row"><span className="ic"><Icon name={user.phoneNumber?'phone':'user'} size={18}/></span><span className="tx"><small>{user.phoneNumber?'Телефон':'Вход'}</small><b>{signInLabel(user)||'—'}</b></span></div>
  </div>
  {note&&<p className="cv-hint" role="status">{note}</p>}
  <p className="cv-hint">Один аккаунт для Cavi Maps и Cavi Go. Избранное, история и сохранённые карты хранятся на этом устройстве.</p>
  <div className="cv-group cv-gap12">
   <SignOutRow label="Выйти из аккаунта" uid={user.uid}/>
  </div>
 </>;
}

type Job={id:string;name:string;done:number;total:number};

export default function ProfilePage({open,onClose,reset,loginAsk,viewCity,mapCentre,onAbout,live,update,embedded}:Props){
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

 const pct=job&&job.total?Math.round(job.done/job.total*100):0;
 const busy=!!job;

 const usage=status?.usage??null,quota=status?.quota??null;
 const areaPlan=plan&&plan.id===areaFor(areaKey)?.id?plan:null;
 const planHint=!areaPlan?'Считаем размер…':areaPlan.bytes!==null?`≈ ${formatBytes(areaPlan.bytes)} · ${areaPlan.files} ${plural(areaPlan.files,'файл','файла','файлов')}`:`${areaPlan.files} ${plural(areaPlan.files,'файл','файла','файлов')}`;
 const usageText=usage!==null?formatBytes(usage):'—';
 const theme=useTheme();
 const [textSize,setTextSize]=useState<TextSize>(readTextSize);
 useEffect(()=>onThemeChange(()=>setTextSize(readTextSize())),[]);

 // Settings open as pages sliding in from the right, one over the other; «Назад» closes the top one.
 const [subs,setSubs]=useState<Sub[]>([]);
 useEffect(()=>{if(!open)setSubs([])},[open]);
 useEffect(()=>setSubs([]),[reset]);
 useEffect(()=>{if(loginAsk)setSubs(['login'])},[loginAsk]);
 // Back where the reader was before the page reloaded.
 useEffect(()=>{if(!open)return;try{const to=sessionStorage.getItem('cavi:back-to');if(!to)return;sessionStorage.removeItem('cavi:back-to');if(to==='lang')setSubs(['lang']);if(to==='chat')setSubs(['help','chat'])}catch{}},[open]);
 const openSub=(id:Sub)=>setSubs(list=>[...list.filter(x=>x!==id),id]);
 const back=()=>setSubs(list=>list.slice(0,-1));
 const [scrolled,setScrolled]=useState(false);

 const head=(title:string)=><div className="cv-pf-head"><button type="button" className="cv-round" aria-label="Назад" onClick={back}><Icon name="back" size={18}/></button><h2>{title}</h2><span style={{width:38}}/></div>;
 const sub=(id:Sub,title:string,body:ReactNode)=><section className={'cv-page cv-sub'+(subs.includes(id)?' on':'')} style={{zIndex:42+Math.max(0,subs.indexOf(id))}} aria-hidden={!subs.includes(id)} aria-label={title}>{head(title)}<div className="cv-page-in">{body}</div></section>;

 const {user,refresh}=useUser();
 const me=user??null;
 // Signing in closes the sign-in page.
 useEffect(()=>{if(me)setSubs(list=>list.filter(x=>x!=='login'))},[me?.uid]);
 const row=(id:Sub,icon:string,colour:string,title:string,hint:ReactNode)=><button type="button" className="cv-row" onClick={()=>openSub(id)}><span className={'ic '+colour}><Icon name={icon} size={18}/></span><span className="tx"><b>{title}</b><small>{hint}</small></span><Icon name="chev" size={16} className="chev"/></button>;
 return <>
  <section className={'cv-page'+(open?' on':'')+(me&&!me.displayName?' cv-page-auth':'')} aria-hidden={!open} aria-label="Профиль" onScroll={e=>setScrolled(e.currentTarget.scrollTop>4)}>
   {me&&!me.displayName?<NameStep onDone={refresh}/>:<>
   <div className={'cv-pf-head'+(scrolled?' sh':'')}><h1>Профиль</h1></div>
   <div className="cv-page-in">
    {update.available&&<div className="cv-update" role="status"><b>Доступна новая версия</b><span>Скачайте обновление: карта сразу перезапустится в новой версии.</span><button type="button" className="cv-btn primary" disabled={update.installing} onClick={()=>void update.install()}><Icon name="download" size={18}/>{update.installing?'Скачиваем…':'Скачать обновление'}</button></div>}
    {update.failed&&<p className="cv-hint" role="alert">{update.failed}</p>}
    {me?<button type="button" className="cv-me cv-me-btn" onClick={()=>openSub('account')}>
     {me.photoURL?<img className="cv-me-ava" src={me.photoURL} alt="" referrerPolicy="no-referrer"/>:<span className="cv-me-ava">{(me.displayName||'?').trim()[0].toUpperCase()}</span>}
     <span className="cv-me-tx"><b>{me.displayName}</b><small>{signInLabel(me)}</small></span>
     <Icon name="chev" size={16} className="chev"/>
    </button>
    :<div className="cv-group">{row('login','user','c-blue','Войти',user===undefined?'Проверяем…':'Имя, оценки и отзывы')}</div>}

    <div className="cv-group cv-gap12">{row('offline','download','c-amber','Карта без интернета',`${usageText} на устройстве`)}</div>
    <div className="cv-group-h">Настройки</div>
    <div className="cv-group">
     {row('map','map2','c-blue','Карта','Город, 3D, здания')}
     {row('navi','navi','c-green','Навигация','Голос, транспорт')}
     {row('look','palette','c-violet','Внешний вид',THEME_LABELS[theme])}
     {row('lang','globe','c-blue','Язык',<span data-keep="">{LANGS.find(l=>l[0]===readLang())![1]}</span>)}
    </div>
    <div className="cv-group cv-gap12">
     {row('help','help','c-green','Помощь','Чат с оператором, GPS, маршрут')}
     {row('about','info','c-gray','О приложении','Версия, обновления')}
    </div>
    <Foot/>
   </div>
   </>}
  </section>

  {subs.map(id=><BackLayer key={id} close={back}/>)}
  {sub('account','Аккаунт',me?<AccountBody user={me} onSaved={refresh}/>:null)}

  <section className={'cv-page cv-sub cv-page-auth'+(subs.includes('login')?' on':'')} style={{zIndex:42}} aria-hidden={!subs.includes('login')} aria-label="Вход">
   {subs.includes('login')&&!me&&<AuthView online={online} checking={user===undefined} onBack={back}/>}
  </section>

  {sub('chat','Чат с оператором',<SupportChat open={open&&subs.includes('chat')} name={me?.displayName||''} contact={me?signInLabel(me):''}/>)}

  {sub('help','Помощь',<>
   <div className="cv-group">{row('chat','help','c-blue','Чат с оператором','Вопрос, ошибка на карте, удаление данных')}</div>
   <div className="cv-group cv-faq cv-gap12">
    <details><summary>Как построить маршрут</summary><p>Найдите место или нажмите на него на карте, затем кнопку «Маршрут». Выберите, как поедете, и нажмите «В путь».</p></details>
    <details><summary>Как включить GPS</summary><p>Включите местоположение на телефоне и разрешите его для Cavi Maps. Под открытым небом точность появляется за несколько секунд.</p></details>
    <details><summary>Как пользоваться без интернета</summary><p>Профиль → «Карта без интернета»: сохраните свой город и «Маршруты без интернета». Делайте это по Wi‑Fi.</p></details>
    <details><summary>Как сохранить место</summary><p>Откройте карточку места и нажмите «Сохранить». Список — во вкладке «Мои места».</p></details>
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
    {MODES.filter(m=>m!=='bus'&&m!=='taxi').map(m=>{const ModeIcon=MODE_ICONS[m];return <button type="button" key={m} className={snap.mode===m?'on':''} aria-pressed={snap.mode===m} onClick={()=>writeMode(m)}><ModeIcon size={16} aria-hidden="true"/>{MODE_LABELS[m]}</button>})}
   </div></div>
  </>)}

  {sub('look','Внешний вид',<>
   <div className="cv-group"><div className="cv-seg" role="radiogroup" aria-label="Тема">
    {(['light','dark','auto'] as Theme[]).map(t=><button type="button" key={t} role="radio" aria-checked={theme===t} className={theme===t?'on':''} onClick={()=>writeTheme(t)}><Icon name={t==='light'?'sun':t==='dark'?'moon':'auto'} size={16}/>{t==='light'?'Светлая':t==='dark'?'Тёмная':'Авто'}</button>)}
   </div></div>
   <p className="cv-hint">«Авто» — как в настройках телефона. В тёмной теме карта тоже становится тёмной.</p>
   <div className="cv-group"><div className="cv-seg" role="radiogroup" aria-label="Размер текста">
    {(['normal','large'] as TextSize[]).map(t=><button type="button" key={t} role="radio" aria-checked={textSize===t} className={textSize===t?'on':''} onClick={()=>writeTextSize(t)}>{t==='normal'?'Обычный текст':'Крупный текст'}</button>)}
   </div></div>
  </>)}

  {sub('lang','Язык',<>
   <div className="cv-group" role="radiogroup" aria-label="Язык интерфейса">
    {LANGS.map(([id,label])=><button type="button" key={id} role="radio" aria-checked={readLang()===id} className="cv-row" onClick={()=>{if(id!==readLang()){try{sessionStorage.setItem('cavi:back-to','lang')}catch{}}writeLang(id)}}><span className="tx"><b data-keep="">{label}</b></span>{readLang()===id&&<Icon name="check" size={18}/>}</button>)}
   </div>
   <p className="cv-hint">Названия на карте остаются как в данных.</p>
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
     <button type="button" className="cv-pill" aria-label="Сохранить участок" disabled={busy||!online||!areaFor(areaKey)} onClick={()=>{const area=areaFor(areaKey);if(area)void saveArea(area)}}>Скачать</button></div>
    {job&&<div className="cv-row cv-job"><div className="cv-bar"><i style={{width:pct+'%'}}/></div><span className="tx"><small aria-live="polite">{job.total?`Сохраняем «${job.name}»: ${job.done} из ${job.total}…`:`Готовим «${job.name}»…`}</small></span><button type="button" className="cv-pill" onClick={()=>abort.current?.abort()}>Остановить</button></div>}
    <div className="cv-row"><span className="ic"><Icon name="route" size={18}/></span><span className="tx"><b>Маршруты без интернета</b><small>Дорожная сеть всей страны{graphPlan?.bytes!=null?` · ≈ ${formatBytes(graphPlan.bytes)}`:''}</small></span>
     {status?.graphSaved?<span className="cv-tag g"><Icon name="check" size={12}/>Готово</span>:<button type="button" className="cv-pill" disabled={busy||!online} onClick={()=>void saveGraph()}>Сохранить</button>}</div>
   </div>
   <p className={'cv-hint'+(/^(Не удалось|Часть)/.test(offlineNote)?' cv-bad':'')} aria-live="polite">{!online?'Сейчас нет интернета: новые участки сохранить не получится.':offlineNote||'Карта вдоль построенного маршрута сохраняется автоматически.'}</p>
   {snap.areas.length>0&&<><div className="cv-group-h">Сохранённые участки</div><div className="cv-group">{snap.areas.map(a=>{const area=areaOf(a);return <div className="cv-row" key={a.id}><span className="ic"><Icon name="map2" size={18}/></span><span className="tx"><b>{a.name}</b><small>{a.bytes!==null?formatBytes(a.bytes):`${a.files} ${plural(a.files,'файл','файла','файлов')}`} · {new Date(a.at).toLocaleDateString('ru-RU')}</small></span>{area&&<button type="button" className="cv-pill soft" disabled={busy||!online} onClick={()=>void saveArea(area)} aria-label={`Обновить «${a.name}»`}>Обновить</button>}</div>})}</div></>}
   {(status?.mapFiles||snap.areas.length)?<div className="cv-group cv-gap"><button type="button" className="cv-row danger" disabled={busy} onClick={()=>void clearMaps()}><span className="ic"><Icon name="trash" size={18}/></span><span className="tx"><b>Удалить сохранённые карты</b></span></button></div>:null}
  </>)}

  {sub('about','О приложении',<>
   <div className="cv-about-logo"><b>CAVI MAPS</b><small>{APP_BYLINE} · версия {APP_VERSION}</small></div>
   <div className="cv-group">
    {!update.available&&<button type="button" className="cv-row" disabled={update.checking} onClick={()=>void update.check()}><span className="ic"><Icon name="refresh" size={18}/></span><span className="tx"><b>Проверить обновление</b><small>{update.checking?'Проверяем…':'Установлена последняя версия'}</small></span></button>}
    {!standalone&&!embedded&&!('CaviNative' in window)&&<button type="button" className="cv-row" onClick={()=>void install()}><span className="ic"><Icon name="phoneApp" size={18}/></span><span className="tx"><b>Установить на телефон</b><small>{APP_NAME} на главном экране, как обычное приложение</small></span></button>}
    <button type="button" className="cv-row" onClick={()=>void share()}><span className="ic"><Icon name="share" size={18}/></span><span className="tx"><b>Поделиться картой</b><small>Отправить ссылку на {APP_NAME}</small></span></button>
    <a className="cv-row" href={siteUrl('/gps-help.html')} target="_blank" rel="noreferrer"><span className="ic"><Icon name="gps" size={18}/></span><span className="tx"><b>Как включить GPS</b><small>Если навигатор не видит местоположение</small></span><Icon name="chev" size={16} className="chev"/></a>
    <button type="button" className="cv-row" onClick={onAbout}><span className="ic"><Icon name="info" size={18}/></span><span className="tx"><b>О карте и данных</b><small>Источники, лицензии, точность</small></span><Icon name="chev" size={16} className="chev"/></button>
    <a className="cv-row" href={siteUrl('/privacy.html')} target="_blank" rel="noreferrer"><span className="ic"><Icon name="shield" size={18}/></span><span className="tx"><b>Политика конфиденциальности</b></span><Icon name="chev" size={16} className="chev"/></a>
    <a className="cv-row" href={siteUrl('/terms.html')} target="_blank" rel="noreferrer"><span className="ic"><Icon name="info" size={18}/></span><span className="tx"><b>Условия использования</b></span><Icon name="chev" size={16} className="chev"/></a>
   </div>
   {appNote&&<p className="cv-hint" role="status">{appNote}</p>}
   <Foot/>
  </>)}
 </>;

 function Foot(){
  return <p className="cv-foot-p">
   <b>CAVI MAPS</b> {APP_BYLINE}
   <br/>Версия {APP_VERSION}{build?.version?` · сборка ${build.version.slice(0,8)}`:''}
  </p>;
 }
}
