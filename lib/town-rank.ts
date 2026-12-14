// The ten best-rated towns and villages, worked out from the stars and reviews people have left.
// The official list is made once a year: 1–5 December are for counting, from the 6th the administrator's
// panel publishes it (rankings/<year>, never changed afterwards). Until the first one the card shows
// where the town stands today, marked as preliminary.
import {useEffect,useState} from 'react';

export type TownVote={key:string;rating:number;at:number};
export type RankedTown={key:string;name:string;rank:number;average:number;votes:number;reviews:number};
export type Ranking={year:number;at:number;places:RankedTown[]};

export const FIRST_YEAR=2027;
export const OFFICIAL_DATE=(year:number)=>`6 декабря ${year}`;
/** The year whose list should exist by now, or 0 before the first one is due. */
export function dueYear(now=new Date()){const year=now.getUTCFullYear(),due=now.getUTCMonth()===11&&now.getUTCDate()>=6?year:year-1;return due>=FIRST_YEAR?due:0}
export const townName=(key:string)=>key.slice('town:'.length).replace(/@[^@]*$/,'');

const RECENT=30*24*3600_000;
/** Higher is better. The average is drawn toward 3.5 while votes are few, so one five does not beat
 *  many; then more stars, written reviews and votes in the last month lift it. Poorly rated towns get nothing. */
export function townScore(votes:TownVote[],reviews:number,now:number){
 const count=votes.length,average=(votes.reduce((sum,v)=>sum+v.rating,0)+3*3.5)/(count+3);
 const recent=votes.filter(v=>now-v.at<RECENT).length;
 return Math.max(0,average-2.5)*(1+Math.log1p(count)+0.5*Math.log1p(reviews)+0.3*Math.log1p(recent));
}

export type RankSource={townVotes():Promise<TownVote[]>;reviewCount(commentsId:string):Promise<number>;rankings():Promise<Ranking[]>};

/** The ten best towns as the stars stand now, best first. */
export async function standings(source:Pick<RankSource,'townVotes'|'reviewCount'>):Promise<RankedTown[]>{
 const now=Date.now(),towns=new Map<string,TownVote[]>();
 for(const vote of await source.townVotes())towns.set(vote.key,[...(towns.get(vote.key)||[]),vote]);
 // Reviews are counted only for those that could reach the ten.
 const near=[...towns].sort((a,b)=>townScore(b[1],0,now)-townScore(a[1],0,now)).slice(0,20);
 const scored=await Promise.all(near.map(async([key,votes])=>{const reviews=await source.reviewCount('place:'+key).catch(()=>0);
  return {key,votes:votes.length,reviews,average:Math.round(votes.reduce((sum,v)=>sum+v.rating,0)/votes.length*10)/10,score:townScore(votes,reviews,now)}}));
 return scored.filter(t=>t.score>0).sort((a,b)=>b.score-a.score).slice(0,10).map(({score,...town},index)=>({...town,name:townName(town.key),rank:index+1}));
}

export type TownRank={rank:number;town:RankedTown;official:Ranking|null;history:Ranking[]};
let known:{at:number;history:Ranking[];live:RankedTown[]}|null=null;
async function load(source:RankSource){
 if(known&&Date.now()-known.at<60_000)return known;
 const history=(await source.rankings().catch(()=>[] as Ranking[])).sort((a,b)=>a.year-b.year);
 known={at:Date.now(),history,live:history.length?[]:await standings(source)};
 return known;
}

/** The place of this town among the ten best, or null. `changed` asks again after its own stars change. */
export function useTownRank(key:string,ready:boolean,source:RankSource,changed:string):TownRank|null{
 const [found,setFound]=useState<{key:string;value:TownRank|null}>({key:'',value:null});
 useEffect(()=>{known=null},[changed]);
 useEffect(()=>{if(!key||!ready)return;let live=true;
  load(source).then(({history,live:now})=>{if(!live)return;const official=history[history.length-1]||null,town=(official?official.places:now).find(t=>t.key===key);
   setFound({key,value:town?{rank:town.rank,town,official,history}:null})}).catch(()=>{});
  return()=>{live=false}},[key,ready,changed]);
 return found.key===key?found.value:null;
}
