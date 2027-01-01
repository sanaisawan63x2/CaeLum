/* CaeLum connected records: public CSV sources only. No spreadsheet credentials. */
(() => {
  "use strict";
  const storageKey = "caelum_monster_csv";
  const defaultSource = "https://docs.google.com/spreadsheets/d/e/2PACX-1vQpMBrJ0calp61HDxe542Gnj6joTaF9OJ0MEE0zdpdsmbU__qqETtPyYL6tEgxaRGD0TDkjLfyTuNe0/pub?gid=225456301&single=true&output=csv";
  const fields = ["MonsterID","MonsterName","MonsterTier","MonsterType","MovementType","MaxHP","MoveSpeed (m/s)","DetectionRange (m)","ChaseRange (m)","Description","Reference"];
  // Registry is the extension point for other explicitly published tabs.
  const schema = {id:"monsters",label:"มอนสเตอร์",title:"Monster Archive",gid:"225456301",idField:"MonsterID",nameField:"MonsterName",fields,storageKey,defaultSource};
  const state = { rows:[],source:"",status:"idle",error:"",updatedAt:null };
  let generation = 0, pending = null;
  const listeners = new Set();
  function notify(){listeners.forEach(fn=>fn());}
  function valid(value){
    try { const u=new URL(value);return u.protocol==="https:"&&u.hostname==="docs.google.com"&&/^\/spreadsheets\/d\/e\/[A-Za-z0-9_-]+\/pub$/.test(u.pathname)&&u.searchParams.get("gid")===schema.gid&&u.searchParams.get("output")==="csv"; } catch {return false;}
  }
  function parseCSV(s){
    const result=[];let row=[],field="",quoted=false;
    s=s.replace(/^\uFEFF/,"");
    for(let i=0;i<s.length;i++){const c=s[i];if(quoted){if(c==='"'&&s[i+1]==='"'){field+='"';i++;}else if(c==='"')quoted=false;else field+=c;}else if(c==='"'&&field==="")quoted=true;else if(c===","){row.push(field);field="";}else if(c==="\n"||c==="\r"){if(c==="\r"&&s[i+1]==="\n")i++;row.push(field);result.push(row);row=[];field="";}else field+=c;}
    if(quoted)throw new Error("CSV ไม่สมบูรณ์");
    if(row.length||field){row.push(field);result.push(row);}
    const [head,...data]=result;
    if(!head||!fields.every(f=>head.includes(f)))throw new Error("หัวตารางไม่ตรงกับ Monster Database");
    const seen=new Set();
    return data.map(row=>Object.fromEntries(fields.map(f=>[f,(row[head.indexOf(f)]||"").trim()]))).filter(r=>r.MonsterID).filter(r=>{
      if(seen.has(r.MonsterID))throw new Error("MonsterID ซ้ำ: "+r.MonsterID);seen.add(r.MonsterID);
      // Empty reserved ID rows are not yet published monster profiles.
      return !!r.MonsterName;
    });
  }
  function configure(value){
    if(!valid(value))throw new Error("ใช้ Published CSV ของ Monster Database (gid 225456301) เท่านั้น");
    generation++;pending=null;state.source=value;state.rows=[];state.updatedAt=null;state.error="";state.status="idle";
    try{localStorage.setItem(storageKey,value);}catch{}
    notify();return refresh();
  }
  async function refresh(){
    if(pending)return pending;
    if(!state.source)return;
    const revision=generation; state.status="loading";state.error="";notify();
    pending=(async()=>{try{
      const url=new URL(state.source);url.searchParams.set("_",Date.now());
      const response=await fetch(url,{cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(15000)});
      if(!response.ok)throw new Error("HTTP "+response.status);
      const next=parseCSV(await response.text());if(revision!==generation)return;
      state.rows=next;state.updatedAt=new Date();state.status="ready";
    }catch(e){if(revision===generation){state.status="error";state.error=e.message;}}
    finally{if(revision===generation){pending=null;notify();}}})();
    return pending;
  }
  let configured="";
  try{configured=new URL(location.href).searchParams.get("source")||localStorage.getItem(storageKey)||"";}catch{}
  state.source=valid(configured)?configured:defaultSource;
  if(valid(configured))try{localStorage.setItem(storageKey,configured);}catch{}
  const api={schema,state,valid,parseCSV,configure,refresh,subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);}};
  window.CaeLumRecords=api;
})();
