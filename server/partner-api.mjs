import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {createRoutingPool} from './routing-pool.mjs';
import {createGeocodePool} from './geocode-pool.mjs';
import {createRouteService} from './route-service.mjs';
const hash=value=>createHash('sha256').update(value).digest('hex');
const error=(message,status=400)=>Object.assign(new Error(message),{status});
export function createPartnerApi({root,authenticated,body,send}) {
 const file=path.join(root,'data','api-keys.json'),pool=createRoutingPool(root),geo=createGeocodePool(root),routing=createRouteService(pool),limits=new Map();let keys=[],queue=Promise.resolve();
 const loaded=readFile(file,'utf8').then(raw=>{keys=JSON.parse(raw)}).catch(e=>{if(e.code!=='ENOENT')throw e});
 const publicKey=({digest,...key})=>key;
 function save(change){const task=queue.then(async()=>{const next=structuredClone(keys),value=change(next);await mkdir(path.dirname(file),{recursive:true});const temp=file+'.'+randomBytes(6).toString('hex');await writeFile(temp,JSON.stringify(next),{mode:0o600});await rename(temp,file);keys=next;return value});queue=task.catch(()=>{});return task}
 function limit(id,max,weight=1){const now=Date.now();for(const [k,v] of limits)if(v.until<now)limits.delete(k);const entry=limits.get(id);if(!entry){if(weight>max)throw error('Запрос превышает лимит ключа в минуту',429);limits.set(id,{count:weight,until:now+60000})}else if((entry.count+=weight)>max)throw error('Лимит запросов исчерпан',429)}
 async function admin(req){if(authenticated(req))return true;const uid=process.env.ATLAS_ADMIN_UID,projectId=process.env.ATLAS_FIREBASE_PROJECT_ID,token=req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];if(!uid||!projectId||!token)return false;
  try{const {initializeApp,getApps}=await import('firebase-admin/app');const {getAuth}=await import('firebase-admin/auth');const app=getApps().find(a=>a.name==='partner-api')||initializeApp({projectId},'partner-api');const claims=await getAuth(app).verifyIdToken(token);return claims.uid===uid}catch{return false}
 }

 const num=(value,name,min,max)=>{if(value===null||value==='')return undefined;const n=Number(value);if(!Number.isFinite(n)||n<min||n>max)throw error('Неверный параметр '+name);return n};
 async function geocode(url){const q=url.searchParams,path=url.pathname,limitOf=(def,max)=>Math.round(num(q.get('limit'),'limit',1,max)??def);
  if(path==='/api/v1/reverse'){const lat=num(q.get('lat'),'lat',-90,90),lon=num(q.get('lon'),'lon',-180,180);if(lat===undefined||lon===undefined)throw error('Укажите lat и lon');
   if(lat<35.5||lat>42||lon<66||lon>76.5)throw error('Координаты вне Таджикистана');
   return {result:await geo.reverse({lat,lon,radius:Math.round(num(q.get('radius'),'radius',10,1000)??150),limit:limitOf(5,20)})}}
  const text=(q.get('q')||'').trim();if(!text)throw error('Укажите q — текст поиска');if(text.length>200)throw error('Запрос слишком длинный');
  const lat=num(q.get('lat'),'lat',-90,90),lon=num(q.get('lon'),'lon',-180,180);if((lat===undefined)!==(lon===undefined))throw error('Укажите lat и lon вместе');
  const city=q.get('city')?.trim()||undefined,types=q.get('types')?q.get('types').split(',').map(s=>s.trim()).filter(Boolean):undefined;
  if(types&&!types.every(t=>['place','street','settlement','road','district','coordinate'].includes(t)))throw error('types: place, street, settlement, road, district, coordinate');
  const results=await geo.forward({q:text,lat,lon,city,types,limit:limitOf(path==='/api/v1/autocomplete'?8:10,path==='/api/v1/autocomplete'?10:50)});
  return {query:text,coordinatesOrder:'lat,lon',results}}
 async function handle(req,res){const url=new URL(req.url,'http://localhost');if(!url.pathname.startsWith('/api/v1/')&&!url.pathname.startsWith('/api/partner/'))return false;
 try{await loaded;
  if(url.pathname==='/api/partner/keys'){
   if(req.method==='OPTIONS'&&req.headers.origin===process.env.ATLAS_ADMIN_ORIGIN){res.writeHead(204,{'Access-Control-Allow-Origin':req.headers.origin,'Access-Control-Allow-Methods':'GET, POST, DELETE, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Vary':'Origin'});res.end();return true}
   if(!await admin(req))throw error('Войдите как администратор API',401);
   // Cookies require same-origin; Firebase bearer tokens may use the explicitly allowed console origin.
   const origin=req.headers.origin,consoleOrigin=process.env.ATLAS_ADMIN_ORIGIN;
   if(origin&&new URL(origin).host!==req.headers.host&&origin!==consoleOrigin)throw error('Источник запрещён',403);
   if(origin&&origin===consoleOrigin){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin')}
   if(req.method==='GET'){send(res,200,{keys:keys.map(publicKey)});return true}
   const input=await body(req);
   if(req.method==='POST'){
    if(keys.filter(k=>!k.revoked).length>=200)throw error('Сначала удалите неиспользуемые ключи');
    if(typeof input.name!=='string'||!input.name.trim()||input.name.length>100)throw error('Укажите название');
    if(!Array.isArray(input.origins)||input.origins.length>20)throw error('Укажите разрешённые домены');
    const origins=[...new Set(input.origins.map(value=>{const u=new URL(value);if(!['http:','https:'].includes(u.protocol)||u.origin!==value)throw error('Укажите origin, например https://taxi.example');return value}))];
    const rpm=input.rpm??60;if(!Number.isInteger(rpm)||rpm<1||rpm>600)throw error('Лимит: от 1 до 600 в минуту');
    const secret='cavi_'+randomBytes(32).toString('hex'),key={id:randomBytes(12).toString('hex'),name:input.name.trim(),origins,rpm,createdAt:Date.now(),revoked:false,digest:hash(secret)};
    await save(next=>next.push(key));send(res,201,{key:publicKey(key),secret});return true;
   }
   if(req.method==='DELETE'){const found=keys.find(k=>k.id===input.id);if(!found)throw error('Ключ не найден',404);await save(next=>{next.find(k=>k.id===input.id).revoked=true});send(res,200,{ok:true});return true}
   throw error('Метод не разрешён',405);
  }
  const GEO=['/api/v1/geocode','/api/v1/autocomplete','/api/v1/reverse'],POSTS=['/api/v1/routes','/api/v1/matrix','/api/v1/nearest'];
  if(!POSTS.includes(url.pathname)&&!GEO.includes(url.pathname))throw error('Метод API не найден',404);
  if(req.method==='OPTIONS'){
   const origin=req.headers.origin;if(!origin||!keys.some(k=>!k.revoked&&k.origins.includes(origin)))throw error('Домен не разрешён',403);
   res.writeHead(204,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Max-Age':'600','Vary':'Origin'});res.end();return true;
  }
  const token=req.headers.authorization?.match(/^Bearer (cavi_[a-f0-9]{64})$/)?.[1];if(!token)throw error('Требуется API-ключ',401);
  const digest=Buffer.from(hash(token),'hex'),key=keys.find(k=>!k.revoked&&timingSafeEqual(digest,Buffer.from(k.digest,'hex')));if(!key)throw error('API-ключ недействителен',401);
  const origin=req.headers.origin;if(origin&&!key.origins.includes(origin))throw error('Домен не разрешён',403);if(origin){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin')}
  if(GEO.includes(url.pathname)){if(req.method!=='GET')throw error('Используйте GET',405);limit(key.id+':geo',Math.min(3000,key.rpm*5));send(res,200,await geocode(url));return true}
  if(req.method!=='POST')throw error('Используйте POST',405);
  const input=await body(req);if(!input||typeof input!=='object'||Array.isArray(input))throw error('Тело запроса: JSON-объект');
  if(url.pathname==='/api/v1/matrix'){limit(key.id,key.rpm,routing.matrixWeight(input));send(res,200,await routing.matrix(input));return true}
  if(url.pathname==='/api/v1/nearest'){limit(key.id,key.rpm,routing.nearestWeight(input));send(res,200,await routing.nearest(input));return true}
  limit(key.id,key.rpm,routing.routeWeight(input));send(res,200,await routing.route(input));
 }catch(e){if(e.status===429||e.status===503)res.setHeader('Retry-After','60');send(res,e.status??400,{error:e.message||'Ошибка API'})}return true;
 }
 handle.close=()=>{pool.close();geo.close()};return handle;
}
