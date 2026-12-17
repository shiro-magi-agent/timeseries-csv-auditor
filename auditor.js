"use strict";
/* Time-Series CSV Auditor (browser edition). Runs entirely on the visitor's
   machine: no network calls, no upload, no storage. */
const TIME_HINTS=["timestamp","datetime","date_time","time","date","ts","epoch","created_at"];
function parseTime(raw){
  const s=String(raw??"").trim(); if(!s) return null;
  if(/^-?\d+(\.\d+)?$/.test(s)){
    let v=parseFloat(s);
    if(Math.abs(v)>1e14) v/=1e6; else if(Math.abs(v)>1e11) v/=1e3;
    if(v>=0&&v<=4102444800) return v*1000;
    return null;
  }
  let t=s.replace(/\//g,"-");
  if(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(t)) t=t.replace(" ","T")+"Z";
  else if(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(t)) t+="Z"; // no offset => UTC
  else if(/^\d{4}-\d{2}-\d{2}$/.test(t)) t+="T00:00:00Z";
  const d=Date.parse(t); return Number.isNaN(d)?null:d;
}
function splitCSV(text){
  const first=text.slice(0,8192);
  let delim=",",best=-1;
  for(const d of [",",";","\t","|"]){const n=first.split(d).length-1; if(n>best){best=n;delim=d;}}
  const rows=[]; let row=[],cur="",q=false;
  const s=text.replace(/^\uFEFF/,"");
  for(let i=0;i<s.length;i++){const c=s[i];
    if(q){ if(c==='"'){ if(s[i+1]==='"'){cur+='"';i++;} else q=false; } else cur+=c; }
    else if(c==='"') q=true;
    else if(c===delim){ row.push(cur); cur=""; }
    else if(c==="\n"||c==="\r"){ if(c==="\r"&&s[i+1]==="\n") i++; row.push(cur); cur=""; if(row.some(x=>x!=="")) rows.push(row); row=[]; }
    else cur+=c;
  }
  if(cur!==""||row.length){ row.push(cur); if(row.some(x=>x!=="")) rows.push(row); }
  return {rows,delim};
}
const median=xs=>{ if(!xs.length) return null; const a=[...xs].sort((x,y)=>x-y),m=a.length>>1; return a.length%2?a[m]:(a[m-1]+a[m])/2; };
const iso=ms=>new Date(ms).toISOString().replace(".000Z","Z");
const fmt=v=>Number.isInteger(v)?String(v):String(Math.round(v*1e6)/1e6);

function auditCSV(text,opts={}){
  const outlierZ=opts.outlierZ??8, flatline=opts.flatline??12;
  const {rows:all,delim}=splitCSV(text);
  if(all.length<2) throw new Error("No data rows found (a header row plus at least one data row is required).");
  const cols=all[0].map(c=>c.trim()), data=all.slice(1);
  const rows=data.map(r=>Object.fromEntries(cols.map((c,i)=>[c,r[i]??""])));
  let timeCol=opts.timeCol||null;
  if(!timeCol||!cols.includes(timeCol)){
    let bestScore=-1;
    for(const c of cols){
      const hits=rows.slice(0,50).filter(r=>parseTime(r[c])!==null).length;
      const score=hits+(TIME_HINTS.includes(c.toLowerCase())?10:0);
      if(score>bestScore){bestScore=score;timeCol=c;}
    }
  }
  const issues=[], add=(severity,kind,detail)=>issues.push({severity,kind,detail});
  const times=[],bad=[];
  rows.forEach((r,i)=>{const t=parseTime(r[timeCol]); t===null?bad.push(i+2):times.push([i+2,t]);});
  if(bad.length) add("error","unparseable_timestamp",`${bad.length} rows, first lines ${bad.slice(0,20).join(", ")}`);
  const counts=new Map(); times.forEach(([,t])=>counts.set(t,(counts.get(t)||0)+1));
  const dup=[...counts].filter(([,n])=>n>1).sort((a,b)=>a[0]-b[0]);
  if(dup.length) add("error","duplicate_timestamps",
    `${dup.length} timestamps repeated (${dup.reduce((a,[,n])=>a+n,0)-dup.length} extra rows); e.g. `+
    dup.slice(0,5).map(([t,n])=>`${iso(t)} x${n}`).join(", "));
  const back=[]; for(let i=1;i<times.length;i++) if(times[i][1]<times[i-1][1]) back.push(times[i][0]);
  if(back.length) add("warning","out_of_order",`${back.length} rows go backwards in time; first lines ${back.slice(0,20).join(", ")}`);
  const uniq=[...counts.keys()].sort((a,b)=>a-b);
  const deltas=[]; for(let i=1;i<uniq.length;i++) deltas.push((uniq[i]-uniq[i-1])/1000);
  const expected=opts.intervalSeconds||median(deltas.filter(d=>d>0));
  const gaps=[],irregular=[];
  if(expected) deltas.forEach((d,i)=>{
    if(d>expected*1.5) gaps.push({after:iso(uniq[i]),before:iso(uniq[i+1]),seconds:d,missing_slots_approx:Math.round(d/expected)-1});
    else if(d>0&&d<expected*0.5) irregular.push(iso(uniq[i+1]));
  });
  if(gaps.length) add("error","gaps",`${gaps.length} gaps larger than 1.5x the ${fmt(expected)}s cadence; ~${gaps.reduce((a,g)=>a+g.missing_slots_approx,0)} missing slots; largest ${fmt(Math.max(...gaps.map(g=>g.seconds)))}s`);
  if(irregular.length) add("warning","irregular_spacing",`${irregular.length} intervals under half the cadence; e.g. ${irregular.slice(0,5).join(", ")}`);
  if(expected&&uniq.length){
    const base=uniq[0]/1000;
    const off=uniq.filter(t=>{const r=Math.abs(((t/1000-base)%expected+expected)%expected); return r>1&&Math.abs(r-expected)>1;}).map(iso);
    if(off.length) add("warning","off_grid_timestamps",`${off.length} timestamps not aligned to the ${fmt(expected)}s grid; e.g. ${off.slice(0,5).join(", ")}`);
  }
  const columns={};
  for(const c of cols){
    if(c===timeCol) continue;
    const vals=[]; let missing=0,nonnumeric=0,nonfinite=0;
    for(const r of rows){
      const s=String(r[c]??"").trim();
      if(s===""||["null","none","nan","n/a","-"].includes(s.toLowerCase())){missing++;vals.push(null);continue;}
      const v=Number(delim!==","?s.replace(/,/g,""):s);
      if(s!==""&&Number.isNaN(v)){nonnumeric++;vals.push(null);continue;}
      if(!Number.isFinite(v)){nonfinite++;vals.push(null);continue;}
      vals.push(v);
    }
    const nums=vals.filter(v=>v!==null);
    const info={missing,non_numeric:nonnumeric,non_finite:nonfinite,numeric:nums.length};
    if(missing) add("warning","missing_values",`${c}: ${missing}/${rows.length} (${(100*missing/rows.length).toFixed(1)}%)`);
    if(nonfinite) add("error","non_finite",`${c}: ${nonfinite} inf/-inf values`);
    if(nums.length&&nonnumeric<=rows.length*0.5){
      info.min=Math.min(...nums); info.max=Math.max(...nums);
      info.mean=nums.reduce((a,b)=>a+b,0)/nums.length; info.median=median(nums);
      if(new Set(nums).size===1&&nums.length>1) add("warning","constant_column",`${c}: every value is ${fmt(nums[0])}`);
      const med=median(nums), mad=median(nums.map(v=>Math.abs(v-med)));
      if(mad){
        const out=vals.map((v,i)=>[i+2,v]).filter(([,v])=>v!==null&&Math.abs(v-med)/(1.4826*mad)>outlierZ);
        info.outliers=out.length;
        if(out.length) add("warning","outliers",`${c}: ${out.length} values beyond robust z=${fmt(outlierZ)}; e.g. `+out.slice(0,5).map(([i,v])=>`line ${i}=${fmt(v)}`).join(", "));
      }
      const runs=[]; let start=0;
      for(let i=1;i<=vals.length;i++){
        if(i===vals.length||vals[i]!==vals[start]||vals[start]===null){
          if(vals[start]!==null&&i-start>=flatline) runs.push([start+2,i-start,vals[start]]);
          start=i;
        }
      }
      info.flatline_runs=runs.length;
      if(runs.length&&new Set(nums).size>1) add("warning","flatline",`${c}: ${runs.length} stuck runs of >=${flatline} identical values; e.g. `+runs.slice(0,5).map(([i,n,v])=>`line ${i} x${n} =${fmt(v)}`).join(", "));
      if(["count","volume","qty","quantity","bytes","duration"].some(k=>c.toLowerCase().includes(k))&&info.min<0)
        add("error","negative_count",`${c}: minimum is ${fmt(info.min)}`);
    }
    columns[c]=info;
  }
  const lower=Object.fromEntries(cols.map(c=>[c.toLowerCase(),c]));
  for(const [lo,hi] of [["low","high"],["min","max"],["lower","upper"]]){
    if(lower[lo]&&lower[hi]){
      const badLines=[];
      rows.forEach((r,i)=>{const a=Number(r[lower[lo]]),b=Number(r[lower[hi]]);
        if(String(r[lower[lo]]).trim()!==""&&String(r[lower[hi]]).trim()!==""&&!Number.isNaN(a)&&!Number.isNaN(b)&&a>b) badLines.push(i+2);});
      if(badLines.length) add("error","range_inverted",`${lower[lo]} > ${lower[hi]} on ${badLines.length} rows; first lines ${badLines.slice(0,20).join(", ")}`);
    }
  }
  const errors=issues.filter(i=>i.severity==="error").length;
  let coverage=null;
  if(expected&&uniq.length>1){
    const slots=Math.round((uniq[uniq.length-1]-uniq[0])/1000/expected)+1;
    coverage=slots?Math.round(uniq.length/slots*1e6)/1e6:null;
  }
  return {tool:"timeseries-csv-auditor",edition:"browser",rows:rows.length,columns:cols,
    time_column:timeCol,range:uniq.length?[iso(uniq[0]),iso(uniq[uniq.length-1])]:null,
    cadence_seconds:expected,coverage,errors,warnings:issues.length-errors,
    issues,gaps:gaps.slice(0,200),column_stats:columns};
}
if(typeof module!=="undefined") module.exports={auditCSV,parseTime,splitCSV};
