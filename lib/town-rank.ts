// The ten best-rated towns and villages, worked out from the stars and reviews people have left.
import {useEffect,useState} from 'react';

export type TownVote={key:string;rating:number;at:number};

const RECENT=30*24*3600_000;
/** Higher is better. The average is drawn toward 3.5 while votes are few, so one five does not beat
 *  many; then more stars, written reviews and votes in the last month lift it. Poorly rated towns get nothing. */
export function townScore(votes:TownVote[],reviews:number,now:number){
 const count=votes.length,average=(votes.reduce((sum,v)=>sum+v.rating,0)+3*3.5)/(count+3);
 const recent=votes.filter(v=>now-v.at<RECENT).length;
 return Math.max(0,average-2.5)*(1+Math.log1p(count)+0.5*Math.log1p(reviews)+0.3*Math.log1p(recent));
}

type Source={townVotes():Promise<TownVote[]>;reviewCount(commentsId:string):Promise<number>};
let known:{at:number;places:string[]}|null=null;
/** Keys of the ten best towns, best first. */
async function best(source:Source){
 if(known&&Date.now()-known.at<60_000)return known.places;
 const now=Date.now(),towns=new Map<string,TownVote[]>();
 for(const vote of await source.townVotes())towns.set(vote.key,[...(towns.get(vote.key)||[]),vote]);
 // Reviews are counted only for those that could reach the ten.
 const near=[...towns].sort((a,b)=>townScore(b[1],0,now)-townScore(a[1],0,now)).slice(0,20);
 const scored=await Promise.all(near.map(async([key,votes])=>({key,score:townScore(votes,await source.reviewCount('place:'+key).catch(()=>0),now)})));
 known={at:now,places:scored.filter(t=>t.score>0).sort((a,b)=>b.score-a.score).slice(0,10).map(t=>t.key)};
 return known.places;
}

/** The place of this town among the ten best, or 0. `changed` asks again after its own stars change. */
export function useTownRank(key:string,ready:boolean,source:Source,changed:string){
 const [found,setFound]=useState<{key:string;rank:number}>({key:'',rank:0});
 useEffect(()=>{known=null},[changed]);
 useEffect(()=>{if(!key||!ready)return;let live=true;
  best(source).then(places=>{if(live)setFound({key,rank:places.indexOf(key)+1})}).catch(()=>{});
  return()=>{live=false}},[key,ready,changed]);
 return found.key===key?found.rank:0;
}
