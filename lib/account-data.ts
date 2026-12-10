// Home, work, history and favourites are kept on the phone. When someone signs out they are put aside
// under that account, so the next person on the same phone does not see them; signing in brings them back.
const PERSONAL=['atlas-home','atlas-work','atlas-recent-places','atlas-recent-routes','atlas-saved','atlas-custom-points','cavi:recents'];
const KEY='cavi:account-data:';

export function putAside(uid:string){
 try{
  const data:Record<string,string>={};
  for(const key of PERSONAL){const value=localStorage.getItem(key);if(value!==null){data[key]=value;localStorage.removeItem(key)}}
  localStorage.setItem(KEY+uid,JSON.stringify(data));
 }catch{}
}

/** True when something was brought back and the page should read it again. */
export function bringBack(uid:string):boolean{
 try{
  const raw=localStorage.getItem(KEY+uid);if(raw===null)return false;
  localStorage.removeItem(KEY+uid);
  const data=JSON.parse(raw) as Record<string,unknown>;
  let any=false;
  for(const key of PERSONAL){const value=data[key];if(typeof value==='string'){localStorage.setItem(key,value);any=true}}
  return any;
 }catch{return false}
}
