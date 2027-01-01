/* Shared wiki catalog and record profiles. Content comes from published records. */
(() => {
  "use strict";
  const records=window.CaeLumRecords, PAGE_SIZE=24;
  const esc=value=>String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[ch]));
  const filters={monsters:{query:"",group:"",type:"",sort:"id",page:1},spells:{query:"",group:"",type:"",sort:"id",page:1}};
  const configs={
    monsters:{title:"Monster Archive",label:"มอนสเตอร์",description:"สารานุกรมสิ่งมีชีวิตและศัตรูในโลก CaeLum ค้นหาข้อมูลตามระดับ รูปแบบการต่อสู้ และชื่อมอนสเตอร์",id:"MonsterID",name:"MonsterName",group:"MonsterTier",type:"MonsterType",route:"monster",groups:[["Normal","ธรรมดา"],["Elite","อีลิท"],["MiniBoss","มินิบอส"],["Boss","บอส"]],lore:"monsters"},
    spells:{title:"Spell Archive",label:"เวทมนตร์",description:"สารานุกรมเวทมนตร์ รวบรวมคุณสมบัติการใช้เวท ข้อมูลการต่อสู้ และเงื่อนไขการปลดล็อกไว้ในหน้าเดียว",id:"SpellID",name:"SpellName",group:"MagicCategory",type:"MagicType",route:"spell",groups:null,lore:"magic"}
  };
  const display={Normal:"ธรรมดา",Elite:"อีลิท",MiniBoss:"มินิบอส",Boss:"บอส",Melee:"ระยะประชิด",Ranged:"ระยะไกล",Hybrid:"ทั้งสองระยะ",Attack:"Attack",Debuff:"Debuff",Buff:"Buff",Mobility:"Mobility",ElementalMagic:"Elemental Magic",ClassCompletion:"เข้าเรียนตามเงื่อนไข (Class Completion)",MidtermScore:"คะแนนสอบกลางภาค (Midterm Score)",FinalExamScore:"คะแนนสอบปลายภาค (Final Exam Score)",Special:"เงื่อนไขพิเศษ (Special)"};
  const label=v=>display[v]||v;
  const blank=v=>v===undefined||v===null||String(v).trim()===""||String(v).trim()==="—";
  function safeURL(value,image=false){
    try{const u=new URL(value,location.href);if(u.protocol!=="https:"&&u.protocol!=="http:")return "";if(image&&!/^https?:$/.test(u.protocol))return "";return u.href;}catch{return "";}
  }
  function imageURL(row){const val=row.ImageURL||row.Image||row.Portrait;return val?safeURL(val,true):"";}
  function art(row,c,large=false){
    const url=imageURL(row),id=esc(row[c.id]);
    return '<div class="archive-art '+(large?" archive-art-lg":"")+' '+(c.route==="spell"?"archive-art-spell":"archive-art-monster")+'"><div class="archive-art-fallback"><span aria-hidden="true">'+(c.route==="spell"?"✧":"◇")+'</span><small>'+id+'</small></div>'+(url?'<img src="'+esc(url)+'" alt="'+esc(row[c.name])+'" loading="lazy" decoding="async">':"")+'</div>';
  }
  function bindImages(root){root.querySelectorAll(".archive-art img").forEach(img=>{img.addEventListener("error",()=>img.remove(),{once:true});if(img.complete&&!img.naturalWidth)img.remove();});}
  function chips(items){return '<div class="wiki-chips">'+items.filter(v=>!blank(v)).map(v=>'<span>'+esc(label(v))+'</span>').join("")+'</div>';}
  function textBlock(title,value){return blank(value)?"":'<section class="archive-profile-section"><h2>'+title+'</h2><p class="wiki-record-description">'+esc(value)+'</p></section>';}
  function facts(title,row,fields,includeEmpty=true){
    const rows=fields.filter(([key])=>includeEmpty||!blank(row[key]));
    return rows.length?'<section class="archive-profile-section"><h2>'+title+'</h2><dl class="archive-facts">'+rows.map(([key,title,unit,translate])=>'<div><dt>'+esc(title)+'</dt><dd>'+esc(blank(row[key])?"—":(translate?label(row[key]):row[key])+(unit?" "+unit:""))+'</dd></div>').join("")+'</dl></section>':"";
  }
  function extras(row,used){
    const fields=Object.keys(row).filter(k=>!used.has(k)&&!blank(row[k]));
    return fields.length?facts("ข้อมูลเพิ่มเติม",row,fields.map(k=>[k,k]),false):"";
  }
  function reference(row){
    if(blank(row.Reference))return "";
    const url=/^https?:\/\//i.test(row.Reference)?safeURL(row.Reference):"";
    return '<section class="archive-profile-section"><h2>แหล่งอ้างอิง</h2>'+(url?'<a class="wiki-inline-link" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">เปิดแหล่งอ้างอิง ↗</a>':'<p class="wiki-record-description">'+esc(row.Reference)+'</p>')+'</section>';
  }
  function status(st){
    if(st.status==="error")return "เชื่อมต่อ "+st.schema.label+" ไม่สำเร็จ"+(st.updatedAt?" · แสดงข้อมูลที่โหลดสำเร็จครั้งล่าสุด":"");
    if(st.status==="loading"&&!st.updatedAt)return "กำลังโหลด "+st.schema.label+"…";
    return "";
  }
  function profile(row,key){
    const c=configs[key],spell=key==="spells";
    const info=spell?[row.MagicCategory,row.MagicType]:[row.MonsterTier,row.MonsterType];
    const used=new Set([...(records.sources[key].schema.fields),"ImageURL","Image","Portrait","Lore","Notes","Reference",...(!spell?["Habitat","Behavior","Weaknesses","Weakness","Resistance"]:[])]);
    let panels=textBlock("ภาพรวม",row.Description)+textBlock("ประวัติและเรื่องราว",row.Lore);
    if(spell){
      panels+=facts("รูปแบบการใช้เวท",row,[["SpellCastType","รูปแบบการร่าย",null,true],["TargetingType","รูปแบบการเล็ง",null,true],["CastTime (s)","เวลาร่าย","วินาที"],["MaxTargetRange (m)","ระยะเป้าหมาย","ม."],["Radius (m)","รัศมี","ม."],["Duration (s)","ระยะเวลาส่งผล","วินาที"]]);
      panels+=facts("ค่าพลังและทรัพยากร",row,[["ManaCost","มานาที่ใช้"],["Cooldown (s)","คูลดาวน์","วินาที"],["BaseDamage","ความเสียหายพื้นฐาน"]]);
      const p=records.progressionFor(row.SpellID),st=records.sources.progression;
      panels+='<section class="archive-profile-section"><h2>การได้รับและปลดล็อก</h2>'+(p?'<dl class="archive-facts">'+[["UnlockCondition","เงื่อนไข"],["RequiredValue","ค่าที่ต้องการ"]].map(([k,l])=>'<div><dt>'+l+'</dt><dd>'+esc(blank(p[k])?"—":label(p[k]))+'</dd></div>').join("")+'</dl>'+(blank(p.UnlockDescription)?"":'<p class="wiki-record-description">'+esc(p.UnlockDescription)+'</p>')+((p.SpellName&&p.SpellName!==row.SpellName)||(p.MagicCategory&&p.MagicCategory!==row.MagicCategory)?'<p class="wiki-muted">ชื่อหรือหมวดหมู่ระหว่างสองชีตไม่ตรงกัน · ใช้ Spell Database เป็นข้อมูลหลัก</p>':""):'<p class="wiki-muted">'+(st.status==="ready"?"ยังไม่มีข้อมูลเงื่อนไขสำหรับเวทนี้":status(st)||"รอข้อมูลการปลดล็อก")+'</p>')+'</section>';
      if(p)panels+=extras(p,new Set(records.sources.progression.schema.fields));
    }else{
      panels+=facts("ลักษณะการต่อสู้",row,[["MovementType","รูปแบบการเคลื่อนที่",null,true],["MaxHP","HP สูงสุด"],["MoveSpeed (m/s)","ความเร็วเคลื่อนที่","ม./วินาที"],["DetectionRange (m)","ระยะตรวจจับ","ม."],["ChaseRange (m)","ระยะไล่ตาม","ม."]]);
      panels+=textBlock("พฤติกรรม",row.Behavior)+textBlock("ถิ่นอาศัย",row.Habitat)+textBlock("จุดอ่อน",row.Weakness||row.Weaknesses||"ยังไม่มีข้อมูล")+textBlock("ความต้านทาน",row.Resistance||"ยังไม่มีข้อมูล");
    }
    panels+=textBlock("หมายเหตุ",row.Notes)+extras(row,used)+reference(row);
    return '<article class="archive-profile"><header class="archive-profile-header">'+art(row,c,true)+'<div class="archive-profile-title"><p class="archive-record-id">'+esc(row[c.id])+'</p><h1>'+esc(row[c.name])+'</h1>'+chips(info)+'</div></header><div class="archive-profile-body">'+panels+'</div><p class="wiki-muted archive-profile-foot">เครื่องหมาย — หมายถึงยังไม่มีค่าระบุในแหล่งข้อมูล</p></article>';
  }
  function listCard(row,c){
    return '<a class="archive-card" href="#'+c.route+'/'+esc(encodeURIComponent(row[c.id]))+'">'+art(row,c)+'<div class="archive-card-copy"><small>'+esc(row[c.id])+'</small><strong>'+esc(row[c.name])+'</strong>'+chips([row[c.group],row[c.type]])+'</div></a>';
  }
  function options(rows,field){return [...new Set(rows.map(r=>r[field]).filter(v=>!blank(v)))].sort((a,b)=>a.localeCompare(b,"th"));}
  function results(key){
    const c=configs[key],f=filters[key],st=records.sources[key],terms=f.query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    return st.rows.filter(row=>(!f.group||row[c.group]===f.group)&&(!f.type||row[c.type]===f.type)&&terms.every(t=>[...Object.values(row),...Object.values(key==="spells"?records.progressionFor(row[c.id])||{}:{}),label(row[c.group]),label(row[c.type])].join(" ").toLocaleLowerCase().includes(t))).sort((a,b)=>(f.sort==="name"?a[c.name].localeCompare(b[c.name],"th"):a[c.id].localeCompare(b[c.id],undefined,{numeric:true}))||a[c.id].localeCompare(b[c.id]));
  }
  function settings(key){
    const keys=key==="spells"?["spells","progression"]:["monsters"];
    return '<details class="wiki-db-settings"><summary>แหล่งข้อมูลและการตั้งค่า</summary><p>ข้อมูลจะโหลดจาก CSV ที่เผยแพร่โดยทีมงาน เว็บไซต์ไม่แก้ไขข้อมูลในชีต</p>'+keys.map(k=>'<p><a class="wiki-inline-link" href="'+esc(records.sources[k].source)+'" target="_blank" rel="noopener noreferrer">'+records.sources[k].schema.label+' · CSV ↗</a></p>').join("")+(key==="monsters"?'<label for="dbSource">เปลี่ยน Published CSV URL ของ Monster Database</label><input type="url" id="dbSource" value="'+esc(records.state.source)+'"><div class="wiki-db-actions"><button class="button secondary" id="dbConnect" type="button">เชื่อมข้อมูล</button><button class="button secondary" id="dbShare" type="button">คัดลอกลิงก์พร้อมแหล่งข้อมูล</button></div>':"")+'<a class="wiki-inline-link" href="#sources">แหล่งข้อมูลทั้งหมด →</a></details>';
  }
  function makeArchive(root,key,id,actions={}){
    const c=configs[key],f=filters[key],detail=id!==null;
    root.innerHTML=detail?'<nav class="wiki-breadcrumb"><a href="#database/'+key+'">'+c.title+'</a> / '+esc(id)+'</nav><div id="archiveResults"></div><p id="archiveStatus" class="wiki-muted" role="status"></p>':'<header class="wiki-page-head archive-heading"><h1>'+c.title+'</h1><p>'+c.description+'</p><a class="wiki-inline-link" href="#section/'+c.lore+'">อ่านข้อมูล'+c.label+'ในโลก CaeLum →</a></header><div id="archiveTabs" class="archive-tabs" aria-label="หมวดหมู่"></div><div class="archive-toolbar"><input id="archiveSearch" type="search" value="'+esc(f.query)+'" placeholder="ค้นหาชื่อ, ID หรือรายละเอียด" aria-label="ค้นหา'+c.label+'"><select id="archiveType" aria-label="ประเภท"></select><select id="archiveSort" aria-label="เรียงตาม"><option value="id">เรียงตาม ID</option><option value="name" '+(f.sort==="name"?"selected":"")+'>เรียงตามชื่อ</option></select><button class="button secondary archive-refresh" id="archiveRefresh" type="button">โหลดล่าสุด</button></div><div class="archive-result-bar"><p id="archiveCount" class="wiki-muted" role="status"></p><p id="archiveStatus" class="wiki-muted" role="status"></p></div><div id="archiveResults"></div>'+settings(key);
    if(!detail){
      root.querySelector("#archiveSearch").oninput=e=>{f.query=e.target.value;f.page=1;update(root,key,id);};
      root.querySelector("#archiveType").onchange=e=>{f.type=e.target.value;f.page=1;update(root,key,id);};
      root.querySelector("#archiveSort").onchange=e=>{f.sort=e.target.value;f.page=1;update(root,key,id);};
      root.querySelector("#archiveRefresh").onclick=()=>records.refresh(key);
      if(key==="monsters"){
        root.querySelector("#dbConnect").onclick=async()=>{try{await records.configure(root.querySelector("#dbSource").value.trim());}catch(e){actions.error?.(e.message);}};
        root.querySelector("#dbShare").onclick=()=>{const url=new URL(location.href);url.searchParams.set("source",records.state.source);url.hash="database/monsters";actions.copy?.(url.href);};
      }
    }
    update(root,key,id);
  }
  function update(root,key,id){
    const area=root.querySelector("#archiveResults"),statusEl=root.querySelector("#archiveStatus");if(!area||!statusEl)return;
    const c=configs[key],st=records.sources[key],f=filters[key];
    statusEl.textContent=[status(st),key==="spells"?status(records.sources.progression):""].filter(Boolean).join(" · ");
    if(id!==null){
      const row=st.rows.find(r=>r[c.id]===id);
      area.innerHTML=row?profile(row,key):'<div class="wiki-empty">'+(st.status==="ready"?"ไม่พบข้อมูลรหัสนี้":status(st)||"กำลังโหลดข้อมูล…")+' <a href="#database/'+key+'">กลับไปคลัง'+c.label+'</a></div>';
      bindImages(area);return;
    }
    const groups=c.groups||options(st.rows,c.group).map(x=>[x,label(x)]);
    if(f.group&&!groups.some(([v])=>v===f.group)){f.group="";f.page=1;}
    const tabs=root.querySelector("#archiveTabs"),tabsHtml=[["","ทั้งหมด"],...groups].map(([value,name])=>'<button type="button" data-group="'+esc(value)+'" '+(f.group===value?'class="selected" aria-pressed="true"':'aria-pressed="false"')+'><span>'+esc(name)+'</span><small>'+(st.updatedAt?(value?st.rows.filter(r=>r[c.group]===value).length:st.rows.length):"—")+'</small></button>').join("");
    if(tabs.dataset.signature!==tabsHtml){tabs.dataset.signature=tabsHtml;tabs.innerHTML=tabsHtml;tabs.querySelectorAll("button").forEach(btn=>btn.onclick=()=>{f.group=btn.dataset.group;f.page=1;update(root,key,id);tabs.querySelector('button[aria-pressed="true"]')?.focus();});}
    const type=root.querySelector("#archiveType"),types=options(st.rows,c.type);if(f.type&&!types.includes(f.type))types.push(f.type);
    const signature=JSON.stringify(types);if(type.dataset.signature!==signature){type.innerHTML='<option value="">ทุกประเภท</option>'+types.map(v=>'<option value="'+esc(v)+'">'+esc(label(v))+'</option>').join("");type.dataset.signature=signature;type.value=f.type;}
    const list=results(key),pages=Math.max(1,Math.ceil(list.length/PAGE_SIZE));f.page=Math.min(f.page,pages);
    const start=(f.page-1)*PAGE_SIZE,end=Math.min(start+PAGE_SIZE,list.length);
    root.querySelector("#archiveCount").textContent=list.length?("แสดง "+(start+1)+"–"+end+" จาก "+list.length+" รายการ"):(st.updatedAt?"0 รายการ":"");
    area.innerHTML=list.length?'<div class="archive-grid">'+list.slice(start,end).map(row=>listCard(row,c)).join("")+'</div>'+(pages>1?'<nav class="archive-pagination" aria-label="หน้าผลลัพธ์"><button type="button" data-page="'+(f.page-1)+'" '+(f.page===1?"disabled":"")+'>ก่อนหน้า</button><span>หน้า '+f.page+' / '+pages+'</span><button type="button" data-page="'+(f.page+1)+'" '+(f.page===pages?"disabled":"")+'>ถัดไป</button></nav>':""):'<div class="wiki-empty">'+(status(st)|| (st.rows.length?"ไม่พบรายการที่ตรงกับตัวกรอง":"ยังไม่มีรายการที่ระบุชื่อในฐานข้อมูล"))+'</div>';
    area.querySelectorAll("[data-page]").forEach(btn=>btn.onclick=()=>{f.page=Number(btn.dataset.page);update(root,key,id);root.querySelector("#archiveCount").scrollIntoView({block:"start"});});
    bindImages(area);
  }
  window.CaeLumArchive={makeArchive,update,configs,results,filters,profile};
})();
