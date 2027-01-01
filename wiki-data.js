/* CaeLum public CSV adapter. Sheets are authoritative; no write-back or credentials. */
(() => {
  "use strict";
  const base="https://docs.google.com/spreadsheets/d/e/2PACX-1vQpMBrJ0caIp61HDxe542Gnj6joTaF9OJ0MEE0zdpdsmbU__qqETtPyYL6tEgxaRGD0TDkjLfyTuNe0/pub?gid=";
  const definitions = {
    monsters:{gid:"225456301",label:"Monster Database",idField:"MonsterID",nameField:"MonsterName",fields:["MonsterID","MonsterName","MonsterTier","MonsterType","MovementType","MaxHP","MoveSpeed (m/s)","DetectionRange (m)","ChaseRange (m)","Description","Reference"],optionalFields:["Weakness","Resistance"]},
    spells:{gid:"225456299",label:"Spell Database",idField:"SpellID",nameField:"SpellName",fields:["SpellID","SpellName","MagicCategory","MagicType","SpellCastType","TargetingType","ManaCost","Cooldown (s)","CastTime (s)","BaseDamage","MaxTargetRange (m)","Radius (m)","Duration (s)","Description"]},
    progression:{gid:"225456300",label:"Spell Progression",idField:"SpellID",nameField:"SpellName",fields:["SpellID","SpellName","MagicCategory","UnlockCondition","RequiredValue","UnlockDescription"]}
  };
  const listeners=new Set();
  function notify(){listeners.forEach(fn=>fn());}
  function valid(value,key="monsters"){
    try{const u=new URL(value);return u.protocol==="https:"&&u.hostname==="docs.google.com"&&/^\/spreadsheets\/d\/e\/[A-Za-z0-9_-]+\/pub$/.test(u.pathname)&&u.searchParams.get("gid")===definitions[key].gid&&u.searchParams.get("output")==="csv";}catch{return false;}
  }
  function parseCSV(s,key="monsters"){
    const schema=definitions[key],result=[];let row=[],field="",quoted=false;
    s=s.replace(/^\uFEFF/,"");
    for(let i=0;i<s.length;i++){const c=s[i];if(quoted){if(c==='"'&&s[i+1]==='"'){field+='"';i++;}else if(c==='"')quoted=false;else field+=c;}else if(c==='"'&&field==="")quoted=true;else if(c===","){row.push(field);field="";}else if(c==="\n"||c==="\r"){if(c==="\r"&&s[i+1]==="\n")i++;row.push(field);result.push(row);row=[];field="";}else field+=c;}
    if(quoted)throw new Error("CSV ไม่สมบูรณ์");
    if(row.length||field){row.push(field);result.push(row);}
    const [rawHead,...data]=result,head=(rawHead||[]).map(x=>x.trim());
    if(!schema.fields.every(f=>head.includes(f)))throw new Error("หัวตารางไม่ตรงกับ "+schema.label);
    if(new Set(head.filter(Boolean)).size!==head.filter(Boolean).length)throw new Error("ชื่อคอลัมน์ซ้ำใน "+schema.label);
    const seen=new Set();
    return data.map(r=>Object.fromEntries(head.flatMap((f,i)=>f?[[f,(r[i]||"").trim()]]:[]))).filter(r=>r[schema.idField]).filter(r=>{
      const id=r[schema.idField];if(seen.has(id))throw new Error(schema.idField+" ซ้ำ: "+id);seen.add(id);
      return key==="progression"?!!(r.SpellName||r.UnlockCondition||r.RequiredValue||r.UnlockDescription):!!r[schema.nameField];
    });
  }
  const sources=Object.fromEntries(Object.entries(definitions).map(([k,schema])=>{
    schema.defaultSource=base+schema.gid+"&single=true&output=csv";
    return [k,{schema,rows:[],source:schema.defaultSource,status:"idle",error:"",updatedAt:null,generation:0,pending:null}];
  }));
  const state=sources.monsters,storageKey="caelum_monster_csv";
  let configured="";
  try{configured=new URL(location.href).searchParams.get("source")||localStorage.getItem(storageKey)||"";}catch{}
  if(valid(configured)){state.source=configured;try{localStorage.setItem(storageKey,configured);}catch{}}
  function configure(value){
    if(!valid(value))throw new Error("ใช้ Published CSV ของ Monster Database (gid 225456301) เท่านั้น");
    state.generation++;state.pending=null;state.source=value;state.rows=[];state.updatedAt=null;state.error="";state.status="idle";
    try{localStorage.setItem(storageKey,value);}catch{}
    notify();return refresh("monsters");
  }
  async function refreshOne(key){
    const st=sources[key];if(st.pending)return st.pending;
    const revision=st.generation;st.status="loading";st.error="";notify();
    st.pending=(async()=>{try{
      const url=new URL(st.source);url.searchParams.set("_",Date.now());
      const response=await fetch(url,{cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(15000)});
      if(!response.ok)throw new Error("HTTP "+response.status);
      const next=parseCSV(await response.text(),key);if(revision!==st.generation)return;
      st.rows=next;st.updatedAt=new Date();st.status="ready";
    }catch(e){if(revision===st.generation){st.status="error";st.error=e.message;}}
    finally{if(revision===st.generation){st.pending=null;notify();}}})();
    return st.pending;
  }
  function refresh(key){return Promise.all((key==="spells"?["spells","progression"]:key?[key]:Object.keys(sources)).map(refreshOne));}
  function progressionFor(id){return sources.progression.rows.find(r=>r.SpellID===id);}
  window.CaeLumRecords={schema:state.schema,state,sources,valid,parseCSV,configure,refresh,progressionFor,subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);}};
})();
