import { geometry } from './windows.js';
import { AtlasTextures } from './textures.js';
import './coordinate-fields.js';

// The parent provides a fresh view of SQLite on each mount.
function start({works:WORKS,sites,catalog,prefs,focus,showQueue}){
const fallback = {lat:0,lon:0,name:'请设置地点',minAltitude:30,twilight:-18,efficiency:70};
const years=[...new Set(WORKS.flatMap(o=>o.times.map(t=>t[0].slice(0,4))))].sort().reverse();
const yearMenu=document.getElementById("year");
for(const year of years)yearMenu.add(new Option(year,year));
document.getElementById("yearFilter").hidden=!years.length;
const $=id=>document.getElementById(id), A=Astronomy, D=Math.PI/180, rad=x=>x/D,
 clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),mod=(n,m)=>((n%m)+m)%m, z=n=>String(n).padStart(2,'0'),
 dtstr=d=>d.getFullYear()+'-'+z(d.getMonth()+1)+'-'+z(d.getDate()),hm=d=>z(d.getHours())+':'+z(d.getMinutes()),
 stamp=d=>dtstr(d)+' '+hm(d),escapeHTML=s=>String(s).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x])),
 fmt=s=>s>=3600?Math.floor(s/3600)+'h '+Math.floor(s%3600/60)+'m'+(s%60?' '+Math.round(s%60)+'s':''):s>=60?Math.floor(s/60)+'m'+(s%60?' '+Math.round(s%60)+'s':''):Math.round(s)+'s',
 label=s=>s.replace(/^(M|NGC|IC)(\d)/,'$1 $2'),padded=d=>d.toFixed(1)+'°';
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],
 unit=a=>{let s=Math.hypot(...a)||1;return a.map(v=>v/s)},mix=(a,b,k)=>a.map((v,i)=>v+b[i]*k),
 dir=(x,y)=>[Math.cos(y*D)*Math.cos(x*D),Math.cos(y*D)*Math.sin(x*D),Math.sin(y*D)],
 coords=v=>[mod(rad(Math.atan2(v[1],v[0])),360),rad(Math.asin(clamp(v[2],-1,1)))],
 sep=(a,b)=>rad(Math.acos(clamp(dot(a,b),-1,1))),
 hms=(x,h=true)=>{let n=Math.round(Math.abs(x)*3600/(h?15:1));return (h?'':x<0?'−':'+')+z(Math.floor(n/3600)%(h?24:360))+(h?'ʰ':'°')+z(Math.floor(n/60)%60)+(h?'ᵐ':'′')+z(n%60)+(h?'ˢ':'″')},
 raDec=v=>{const [x,y]=coords(v);return hms(x)+'  '+hms(y,false)};
function load(k,def){return prefs[k]??def}
function save(k,v){prefs[k]=v;parent.postMessage({type:'setting',key:k,value:v},location.origin)}
let site,windowDef,boundary,live=true,time=new Date(),queue=load('queue',[]),observer,space,nowSun,nowMoon,model=[],active,variant=null,shown=WORKS,heat=false,focusPatch=null,target;
function useSite(next, selectedId) {
 site=next;
 const windows=site.windows?.length ? site.windows : [{id:'',name:'开阔地',kind:'open'}];
 windowDef=windows.find(w=>w.id===selectedId) || windows[0];
 boundary=geometry(windowDef,site.minAltitude);
 $('mode').replaceChildren(...windows.map(w=>new Option(w.name,w.id)));
 $('mode').value=windowDef.id;
}
function switchSite(next, id) {
 useSite(next,id);
 if(site.id)save('skySelection',{siteId:site.id,windowId:windowDef.id||null});
 jump(time,live);
}
const initial=sites.find(s=>s.id===prefs.selectedSiteId)||sites.find(s=>s.id===prefs.defaultSite)||sites[0]||fallback;
useSite(initial,initial.id===prefs.selectedSiteId?prefs.selectedWindowId:null);
// Old releases kept two independent toggles. Prefer the local grid if both were on.
const {alt,...storedLayers}=load('layers',{});
const skyLayers={lines:true,labels:true,grid:true,gridMode:'equatorial',horizon:true,window:true,work:true,frame:false,...storedLayers};
if(alt){skyLayers.grid=true;skyLayers.gridMode='zenith'}
const norm=s=>s.toUpperCase().replace(/\s/g,'');
const canonical=s=>catalog[norm(s)]?.[0]??norm(s);
const aliasList=s=>catalog[canonical(s)]??[s];
const objs=CAT.dso.map(([id,ra,dec,type,m,con,size])=>({id:m||id,other:m?id:'',ra,dec,type,con,size,
 name:aliasList(m||id).find(tag=>/[\u4e00-\u9fff]/.test(tag))||''}));
const lookup=new Map;
for(const o of objs){lookup.set(o.id,o);if(o.other)lookup.set(o.other,o)}
const worksByTarget=new Map;
const imageTags=(o,im)=>(im===o?o.mainTargets:im.targets)?.map(canonical)??o.targets.map(canonical);
function rotate(r,p){let m=r.rot;return [0,1,2].map(i=>p[0]*m[0][i]+p[1]*m[1][i]+p[2]*m[2][i])}
function horiz(p,r=space){let [az,h]=coords(rotate(r,p));return [mod(-az,360),h]}
function toEq(az,alt){return rotate(A.InverseRotation(space),dir(-az,alt))}
function body(name,t){let p=A.Equator(name,t,observer,false,true);return dir(15*p.ra,p.dec)}
function updateTime(){
 observer=new A.Observer(site.lat,site.lon,site.elevationM??0);space=A.Rotation_EQJ_HOR(time,observer);nowSun=body('Sun',time);nowMoon=body('Moon',time);
 const clock=$('time').querySelector('time');
 clock.textContent=stamp(time);clock.dateTime=time.toISOString();
 $('site').querySelector('span').textContent=site.name;
 $('site').title='观测地 · '+site.lat.toFixed(4)+'°, '+site.lon.toFixed(4)+'°';
 $('now').setAttribute('aria-pressed',String(live))
}
function mount(o,work){
 const [ra,dec]=o.sky,[w,h]=o.size,m=o.matrix;
 let v=dir(ra,dec),east=dir(ra+90,0),north=cross(v,east);
 o.world=(x,y)=>unit(mix(mix(v,east,(m[0][0]*x+m[1][0]*y+m[2][0])*D),north,(m[0][1]*x+m[1][1]*y+m[2][1])*D));
 o.pixel=p=>{let d=dot(v,p);if(d<=.98)return null;
 const ax=dot(p,east)/d/D-m[2][0],ay=dot(p,north)/d/D-m[2][1],det=m[0][0]*m[1][1]-m[0][1]*m[1][0],x=(ax*m[1][1]-ay*m[1][0])/det,y=(ay*m[0][0]-ax*m[0][1])/det;
 return x>=-.5&&x<w-.5&&y>=-.5&&y<h-.5?[(x+.5)/w,(y+.5)/h]:null};
 o.center=o.world((w-1)/2,(h-1)/2);
 o.corners=[[-.5,-.5],[w-.5,-.5],[w-.5,h-.5],[-.5,h-.5]].map(([x,y])=>o.world(x,y));
 o.extent=sep(o.corners[0],o.corners[2]);
 o.work=work;
}
for(let o of WORKS){
 for(const tag of o.tags){
  if(!worksByTarget.has(tag))worksByTarget.set(tag,[]);
  worksByTarget.get(tag).push(o);
 }
 const t=lookup.get(o.tags[0]);
 o.ra=t?.ra??o.sky[0];o.dec=t?.dec??o.sky[1];
 o.frames??=o.times.reduce((sum,r)=>sum+r[2],0);o.filters=[...new Set(o.times.map(r=>r[4]))].join(' + ');
 const observed=o.times.flatMap(t=>[t[0].slice(0,4),t[1].slice(0,4)]).sort();
 o.since=observed[0];o.until=observed.at(-1);
 mount(o,o.id);for(let u of o.variants){u.seconds??=o.seconds;mount(u,o.id)}
}
const dots=CAT.stars.map(([ra,dec,g,ci])=>[...dir(ra,dec),g,ci]);
const paths=CAT.lines.map(([id,ls])=>[id,ls.map(ps=>ps.map(([a,b])=>dir(a,b)))]);
const constNames={Cas:'仙后座',Per:'英仙座',Cyg:'天鹅座',UMa:'大熊座',UMi:'小熊座',Ori:'猎户座',And:'仙女座',Tau:'金牛座',Aur:'御夫座',Cep:'仙王座',Cam:'鹿豹座',Tri:'三角座',Lyr:'天琴座',Dra:'天龙座',Gem:'双子座',Peg:'飞马座',Sco:'天蝎座',Leo:'狮子座',Aql:'天鹰座',CMa:'大犬座',Vir:'室女座',Boo:'牧夫座',Sgr:'人马座',Cnc:'巨蟹座',Aqr:'宝瓶座',Psc:'双鱼座',Her:'武仙座',Lac:'蝎虎座'};
const chinese={Polaris:'北极星',Vega:'织女星',Sirius:'天狼星',Capella:'五车二',Deneb:'天津四',Aldebaran:'毕宿五',Altair:'牛郎星',Betelgeuse:'参宿四',Rigel:'参宿七',Castor:'北河二',Pollux:'北河三',Arcturus:'大角星',Regulus:'轩辕十四',Antares:'心宿二',Procyon:'南河三',Mirfak:'天船三'};
const cv=$('sphere'),ctx=cv.getContext('2d');
const textures=new AtlasTextures(redraw);
window.addEventListener('pagehide',()=>textures.dispose(),{once:true});
let width,height,F,R,U,K,zoom=71,px=1,drawId=0,hit=[],cursor=null,gesture=null;
// Keep the camera in the observer's horizontal frame. R is horizontal
// even at the zenith, where crossing the sightline with "up" is singular.
let viewAz=0,viewAlt=0,locked=true;
function look(az,alt){
 viewAz=mod(az,360);viewAlt=clamp(alt,-90,90);
 F=unit(toEq(viewAz,viewAlt));
 R=unit(toEq(viewAz+90,0));
 U=unit(cross(R,F));
 redraw()
}
function wideLimit(){
 // At 90° from the view center the stereographic radius is 2K.
 const side=Math.min(width,height),diameter=Math.min(width-68,height-192);
 return Math.max(192,4*rad(Math.atan(side/Math.max(side*.55,diameter))))
}
function camera(v,z){
 zoom=clamp(z,.12,wideLimit());scaleNow();
 const [az,alt]=horiz(v);
 look(Math.abs(alt)>89.99999?viewAz:az,alt)
}
function project(p,limit=0){
 const f=dot(p,F);
 if(f<-.94)return null;
 const a=2*K/(1+f),x=width/2+dot(p,R)*a,y=height/2-dot(p,U)*a;
 return x>=-limit&&x<=width+limit&&y>=-limit&&y<=height+limit?[x,y]:null
}
function inverse(x,y){
 const a=(x-width/2)/K,b=(height/2-y)/K,t=(a*a+b*b)/4;
 return F.map((n,i)=>(n*(1-t)+a*R[i]+b*U[i])/(1+t))
}
function pan(dx,dy){
 textures.moving();
 const degreesPerPixel=rad(1/K);
 const azScale=Math.max(Math.cos(viewAlt*D),Math.sin(zoom*D/2)*.6,.015);
 look(viewAz-dx*degreesPerPixel/azScale,viewAlt+(locked?0:dy*degreesPerPixel))
}
function redraw(){if(!drawId)drawId=requestAnimationFrame(draw)}
function resize(){let r=cv.getBoundingClientRect();width=r.width;height=r.height;px=Math.min(2,devicePixelRatio||1);cv.width=width*px;cv.height=height*px;ctx.setTransform(px,0,0,px,0,0);redraw()}
function scaleNow(){K=Math.min(width,height)/(4*Math.tan(zoom*D/4))}
function magnify(g,x=width/2,y=height/2){
 if(!Number.isFinite(g)||g<=0)return;
 textures.moving();
 const before=horiz(inverse(x,y));
 zoom=clamp(zoom*g,.12,wideLimit());scaleNow();
 if(locked){redraw();return}
 // Follow the cursor without introducing roll when adjusting the elevation.
 const after=horiz(inverse(x,y));
 look(viewAz,viewAlt+before[1]-after[1]);
 look(viewAz+before[0]-horiz(inverse(x,y))[0],viewAlt)
}
function drawing(o){return o===active&&variant?variant:o}
function home(){camera(dir(43,56),76)}
function locate(){
 if(active.patches&&focusPatch){camera(dir(focusPatch.ra,focusPatch.dec),2.55);return}
 if(active.path){let p=drawing(active);camera(p.center,p.extent*1.22);return}
 camera(dir(active.ra,active.dec),6)
}
function point(){
 if(focusPatch)return focusPatch;
 if(!active.path)return active;
 const im=drawing(active);
 return lookup.get(target)||{id:target,ra:im.sky[0],dec:im.sky[1]}
}
function pos(){let t=point();return dir(t.ra,t.dec)}
function countAt(o,t,frame){
 if(!t)return null;
 if(!o.grid)return fmt(o.frames*o.seconds)+' · 估算'
 const entry=textures.grid(o,frame?6:undefined);
 if(entry===null)return '曝光网格不可用';
 if(!entry){if(!frame)redraw();return '读取曝光中…'}
 const {values}=entry;
 let [w,h]=o.grid;return fmt(values[Math.floor(t[1]*h)*w+Math.floor(t[0]*w)]*o.seconds)
}
function stroke(pts,color,lw=1,dash=[]){
 ctx.beginPath();let last=null;
 for(let p of pts){let q=project(p,Math.max(width,height)*1.5);
 if(q){if(last&&Math.hypot(q[0]-last[0],q[1]-last[1])<Math.max(width,height)*2)ctx.lineTo(...q);else ctx.moveTo(...q)}last=q}
 ctx.strokeStyle=color;ctx.lineWidth=lw;ctx.setLineDash(dash);ctx.stroke();ctx.setLineDash([])
}
function txt(s,x,y,color='#b1c4dc',size=11,align='center'){
 ctx.font=size+'px "Segoe UI","Microsoft YaHei",sans-serif';ctx.textAlign=align;ctx.lineWidth=3;ctx.strokeStyle='#050912cd';ctx.strokeText(s,x,y);ctx.fillStyle=color;ctx.fillText(s,x,y)
}
// Place coordinate labels before secondary star names, keeping captions off the controls and target cards.
const mapLabels=[],directions=[];
function mapText(...args){mapLabels.push(args)}
function paintLabels(boxes,labels=mapLabels){
 for(const [s,x,y,color,size,align] of labels){
  ctx.font=size+'px "Segoe UI","Microsoft YaHei",sans-serif';
  const w=ctx.measureText(s).width,l=align==='left'?x:x-w/2,t=y-size;
  if(l<3||t<3||l+w>width-3||y>height-5||boxes.some(([a,b,c,d])=>a<l+w+4&&c>l-4&&b<y+5&&d>t-3))continue;
  boxes.push([l,t,l+w,y+2]);
  txt(s,x,y,color,size,align)
 }
 labels.length=0
}
function dotAt(x,y,r,c){ctx.fillStyle=c;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill()}
const sequence=(a,b,step,fn)=>Array.from({length:Math.floor((b-a)/step)+1},(_,i)=>fn(a+i*step));
function gridLines(zenith){
 const gap=zoom>48?15:zoom>14?5:zoom>4?2:zoom>1?.5:zoom>.3?.1:.05;
 const [lon,lat]=zenith?[viewAz,viewAlt]:coords(F);
 // Angular radius of the viewport corners. A visible pole needs a full circle.
 const span=rad(2*Math.atan(Math.hypot(width,height)/(4*K)));
 const polar=Math.abs(lat)+span>=90;
 const dx=polar?180:rad(Math.asin(Math.sin(span*D)/Math.cos(lat*D)));
 const y0=Math.max(-90,lat-span),y1=Math.min(90,lat+span),x0=lon-dx,x1=lon+dx;
 const inv=zenith?A.InverseRotation(space):null;
 const fn=zenith?((az,h)=>rotate(inv,dir(-az,h))):dir;
 const color=zenith?'#78cfc451':'#89a9d548',ink=zenith?'#90bfb9':'#9baec8';
 const number=n=>+n.toFixed(2);
 // Keep labels away from the pole, where every meridian converges.
 const labelLat=clamp(lat,-90+zoom*.34,90-zoom*.34);
 const meridian=polar?(zoom>150?30:15):gap*Math.max(1,Math.ceil(dx/gap/12));
 const labelLon=Math.abs(lat)>89.99?lon+meridian*1.5:lon;
 const steps=Math.max(90,Math.ceil(2*dx));
 for(let j=Math.ceil(y0/gap);j*gap<y1;j++){
  const h=j*gap;
  if(Math.abs(h)>=90)continue;
  stroke(sequence(0,steps,1,i=>fn(x0+2*dx*i/steps,h)),color,1);
  const at=project(fn(labelLon,h));
  if(at)mapText(zenith?'天顶距 '+number(90-h)+'°':number(h)+'°',at[0]+6,at[1]-5,ink,11,'left')
 }
 const samples=Math.max(60,Math.ceil(y1-y0));
 for(let j=Math.ceil(x0/meridian);j*meridian<x1;j++){
  const angle=j*meridian;
  stroke(sequence(0,samples,1,i=>fn(angle,y0+(y1-y0)*i/samples)),color,1);
  const at=project(fn(angle,labelLat));
  if(at)mapText(zenith?number(mod(angle,360))+'°':+mod(angle/15,24).toFixed(3)+'ʰ',at[0]+4,at[1]+14,ink,11,'left')
 }
 if(zenith){
  const top=project(fn(0,90));
  if(top){dotAt(...top,2.5,'#7de5d1');directions.push(['天顶',top[0],top[1]-10,'#7de5d1',12])}
 }
}
function windowBoundary(){
 const points=[];
 const outline=boundary.outline;
 for(let i=1;i<outline.length;i++){
  const [a,b]=outline[i-1], [c,d]=outline[i];
  const steps=Math.max(1,Math.ceil(Math.hypot(c-a,d-b)));
  for(let j=0;j<steps;j++)points.push(toEq(a+(c-a)*j/steps,b+(d-b)*j/steps))
 }
 points.push(points[0]);
 stroke(points,'#7de5d1',1.8,[7,3]);
 const visible=points.map(p=>project(p)).filter(q=>q&&q[0]>70&&q[0]<width-80&&q[1]>85&&q[1]<height-48);
 const top=visible.sort((a,b)=>a[1]-b[1])[0];
 if(top)directions.unshift([windowDef.name,top[0],top[1]-10,'#7de5d1',13]);
}
function reference(){
 if(skyLayers.grid)gridLines(skyLayers.gridMode==='zenith');
 if(skyLayers.lines&&zoom>3)for(let [id,paths] of windowPaths){
  for(let pts of paths)stroke(pts,'#638fc660',1.05)
  if(skyLayers.labels&&zoom>18&&constNames[id]){
   let pts=paths.flat(),v=unit(pts.reduce((a,p)=>mix(a,p,1),[0,0,0])),q=project(v)
   if(q)mapText(constNames[id],q[0],q[1]+18,'#788da9',12)
  }
 }
 if(skyLayers.horizon){
  stroke(sequence(0,360,1,a=>toEq(a,0)),'#51b8a3a0',1.5);
  const compass=['北','东北','东','东南','南','西南','西','西北'];
  for(const [i,name] of compass.entries()){
   const p=project(toEq(i*45,0));
   if(!p)continue;
   // In the overhead view put the compass just outside the horizon.
   const angle=(i*45-viewAz)*D,overhead=viewAlt===90&&zoom>=180;
   const dx=overhead?Math.sin(angle)*19:0,dy=overhead?Math.cos(angle)*15+4:-8;
   directions.push([name,p[0]+dx,p[1]+dy,'#82cdbc',13])
  }
 }
 if(skyLayers.window)windowBoundary();
}
const windowPaths=paths;
function stars(){
 let limit=clamp(6.1+Math.log2(80/zoom)*1.26,5.35,9.1),mag=clamp(1.1*Math.log2(84/zoom),-.5,3);
 const palette=['#acd2ff','#d1e2ff','#ebf2ff','#ffe9c6','#ffba90'];
 for(let p of dots){
  let g=p[3];if(g>limit)break;
  let d=dot(p,F);if(d<-.94)continue;
  let k=2*K/(1+d),x=width*.5+dot(p,R)*k,y=height*.5-dot(p,U)*k;
  if(x<0||y<0||x>width||y>height)continue;
  let r=clamp(.43+(limit-g)*.27,.4,3.5),c=palette[p[4]<.05?0:p[4]<.39?1:p[4]<.8?2:p[4]<1.38?3:4];
  if(g<2.55+mag*.42){dotAt(x,y,r*3.4,c+'12');dotAt(x,y,r*1.9,c+'35')}
  ctx.globalAlpha=clamp(.4+(limit-g)*.24,.4,1);
  if(r<.86){ctx.fillStyle=c;ctx.fillRect(x-r,y-r,r*2,r*2)}else dotAt(x,y,r,c);
 }
 ctx.globalAlpha=1;
 if(skyLayers.labels)for(let [id,at] of Object.entries(CAT.labels)){
  if(!chinese[id]&&zoom>40)continue;
  let p=project(dir(...at));if(p)mapText(chinese[id]||id,p[0]+8,p[1]-4,'#b2c6e0',11,'left')
 }
 for(let [v,c,id] of [[nowSun,'#ffc375','太阳'],[nowMoon,'#eee5ce','月球']]){
  let q=project(v);if(q){let r=Math.max(4,K*.00449);dotAt(...q,r,c);mapText(id,q[0]+r+5,q[1]+4,c,12,'left')}
 }
}
function palette(seconds){
 let a=[0,300,900,1800,3600],col=[[54,40,87],[56,87,187],[33,186,181],[227,198,103],[246,111,75]];
 let i=clamp(a.findIndex(s=>s>=seconds),1,4);if(seconds>=3600)i=4;
 let t=clamp((seconds-a[i-1])/(a[i]-a[i-1]),0,1);
 return col[i].map((v,j)=>Math.round(v*t+col[i-1][j]*(1-t)))
}
function heatOverlay(o,priority){
 const entry=textures.grid(o,priority);
 if(!entry)return;
 if(entry.overlay)return entry.overlay;
 const values=entry.values;
 let c=document.createElement('canvas'),[w,h]=o.grid||[64,64];c.width=w;c.height=h;
 const g=c.getContext('2d'),u=g.createImageData(w,h);
 for(let i=0;i<w*h;i++){
 const col=palette((values?values[i]:o.frames)*o.seconds);
 u.data.set([...col.map(x=>values?x:Math.round(x*((i%w+Math.floor(i/w))%10<3?.65:.9))),255],4*i)
 }g.putImageData(u,0,0);
 entry.overlay=c;return c
}
function cover(o){
 const canvas=$('coverPhoto');
 if(!canvas)return;
 const tex=textures.photo(o,Math.min(512,Math.max(canvas.clientWidth,canvas.clientHeight)*px),4);
 const source=tex&&tex.width+'x'+tex.height;
 if(!tex||canvas.dataset.source===source)return;
 const scale=Math.min(1,512/Math.max(tex.width,tex.height));
 canvas.width=Math.max(1,Math.round(tex.width*scale));canvas.height=Math.max(1,Math.round(tex.height*scale));
 canvas.getContext('2d').drawImage(tex,0,0,canvas.width,canvas.height);
 canvas.dataset.source=source
}
function photo(o){
 if(sep(o.center,F)>Math.min(168,zoom*Math.max(width,height)/Math.min(width,height)+o.extent))return;
 let coords=o.corners.map(v=>project(v,120*width));if(!coords.every(Boolean))return;
 const [a,b,c,d]=coords;
 let w=Math.hypot(a[0]-b[0],a[1]-b[1]),h=Math.hypot(a[0]-d[0],a[1]-d[1]);
 const pixels=Math.max(w,h)*px;
 if(pixels<1)return;
 const outside=margin=>coords.every(([x])=>x< -width*margin)||coords.every(([x])=>x>width*(1+margin))||
   coords.every(([,y])=>y< -height*margin)||coords.every(([,y])=>y>height*(1+margin));
 if(outside(0)){
  if(!outside(.2))textures.photo(o,64,0);
  return
 }
 const priority=drawing(active)===o?5:2;
 const tex=textures.photo(o,heat?Math.min(pixels,2048):pixels,priority);
 const overlay=heat&&heatOverlay(o,priority);
 if(!tex)return;
 // Small TAN fields under a stereographic camera, projected in a grid of triangles.
 let tw=tex.width,th=tex.height;
 let [iw,ih]=o.size;
 let steps=Math.min(8,Math.max(1,Math.ceil(Math.max(w,h)/320)));
 const xy=(i,j)=>project(o.world(i*iw/steps-.5,j*ih/steps-.5),120*width);
 ctx.save();
 function tri(p,q,r,i,j,sgn){
  let sx=(q[0]-p[0])*sgn*steps/tw,sy=(q[1]-p[1])*sgn*steps/tw,tx=(r[0]-p[0])*sgn*steps/th,ty=(r[1]-p[1])*sgn*steps/th;
  let ax=i*tw/steps,ay=j*th/steps;
  ctx.save();ctx.beginPath();let mx=(p[0]+q[0]+r[0])/3,my=(p[1]+q[1]+r[1])/3;
  for(let [x,y] of [p,q,r]){let s=1+Math.min(.12,2/Math.hypot(x-mx,y-my));ctx.lineTo(mx+(x-mx)*s,my+(y-my)*s)}
  ctx.closePath();ctx.clip();ctx.transform(sx,sy,tx,ty,p[0]-ax*sx-ay*tx,p[1]-ax*sy-ay*ty);
  ctx.drawImage(tex,0,0);
  if(overlay){ctx.globalAlpha=.77;ctx.drawImage(overlay,0,0,tw,th)}
  ctx.restore()
 }
 for(let j=0;j<steps;j++)for(let i=0;i<steps;i++){
  let p=xy(i,j),q=xy(i+1,j),r=xy(i,j+1),s=xy(i+1,j+1);
  if(![p,q,r,s].every(Boolean))continue;
  tri(p,q,r,i,j,1);tri(s,r,q,i+1,j+1,-1)
 }
 ctx.restore();
 stroke([...o.corners,o.corners[0]],drawing(active)===o?'#87dbc8bb':'#93b6c387',1)
}
function marker(v,name,id,clr,boxes,im=null){
 let p=project(v,5);if(!p)return;
 let [x,y]=p;hit.push({id,x,y});
 ctx.strokeStyle=clr;ctx.lineWidth=1.2;ctx.beginPath();ctx.arc(x,y,7,0,7);ctx.stroke();
 let h=im?35:23,w=ctx.measureText(name).width+24+(im?29:0);
 for(let [dx,dy] of [[13,-h/2],[-w-13,-h/2],[8,13],[6,-h-13],[-w+8,15],[-w+4,-h-15],[0,38],[0,-h-38]]){
 let l=x+dx,t=y+dy;if(l<3||t<4||l+w>width-5||t+h>height-45||boxes.some(a=>a[0]<l+w+2&&a[2]>l-2&&a[1]<t+h+2&&a[3]>t-2))continue;
 boxes.push([l,t,l+w,t+h]);Object.assign(hit.at(-1),{l,t,w,h});
 ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(l+w/2,t+h/2);ctx.strokeStyle=clr+'80';ctx.stroke();
 ctx.beginPath();ctx.roundRect(l,t,w,h,6);ctx.fillStyle='#18181bf5';ctx.fill();ctx.stroke();
  const icon=im&&textures.photo(im,27*px,3);
  if(icon){let s=Math.min(icon.width,icon.height);ctx.drawImage(icon,(icon.width-s)/2,(icon.height-s)/2,s,s,l+4,t+4,27,27)}
 txt(name,l+(im?38:9),t+h/2+4,clr,12,'left');return
 }
}
function draw(){
 drawId=0;if(!width||!height||!F)return;scaleNow();hit=[];
 ctx.clearRect(0,0,width,height);
 const controls=[$('level').parentElement,$('zoom'),$('mapfoot')];
 if(heat)controls.push($('legend'));
 const boxes=controls.map(el=>[el.offsetLeft-5,el.offsetTop-5,el.offsetLeft+el.offsetWidth+5,el.offsetTop+el.offsetHeight+5]);
 reference();stars();paintLabels(boxes,directions);
 // Close-up photos stay above the graticule. On wider views target cards take precedence.
 if(zoom<14)paintLabels(boxes.slice());
 const list=[...shown].sort((a,b)=>+(b===active)-+(a===active));
 if(skyLayers.work){
 if(active.path&&shown.includes(active))cover(drawing(active));
 for(let o of list.slice().reverse())photo(drawing(o));
 ctx.font='12px "Segoe UI"';
 const marked=new Set;
 for(let obj of list){
  let o=drawing(obj),rel=o.extent/zoom,sel=obj===active;
  const title=imageTags(obj,o).map(label).join(' · ');
  if(rel<.19&&!marked.has(title)){
   marked.add(title);
   marker(o.center,title+(worksByTarget.get(obj.tags[0])?.length>1&&obj.tags.length===1?' ×'+worksByTarget.get(obj.tags[0]).length:'')+(heat?' '+(o.grid?fmt(o.range[1]*o.seconds):'≈'+fmt(o.frames*o.seconds)):''),obj,sel?'#7de5d1':'#c6dbf5',boxes,heat||(!sel&&zoom>150)?null:o);
  }
  if(obj===active&&o===active&&obj.patches&&zoom<10)for(let q of obj.patches)marker(dir(q.ra,q.dec),q.id,q,q===focusPatch?'#7de5d1':'#f9ce81',boxes)
 }
 }
 if(skyLayers.frame&&zoom<14){
  let v=pos(),z=toEq(0,90),r=unit(cross(v,Math.abs(dot(v,z))>.999999?[0,0,1]:z)),u=unit(cross(r,v));
  stroke([[-1,-1],[1,-1],[1,1],[-1,1],[-1,-1]].map(([x,y])=>unit(mix(mix(v,r,x*540*2.3765*D/3600),u,y*960*2.3765*D/3600))),'#fcd670',1.35,[6,4]);
 }
 if(!active.path||!skyLayers.work||(focusPatch&&zoom>=10))marker(pos(),focusPatch?focusPatch.id:label(active.id),active,'#7de5d1',boxes);
 if(zoom>=14)paintLabels(boxes);
 if(cursor&&!$('hint').hidden)hover(...cursor,true);
 textures.commit();
 const zenith=skyLayers.gridMode==='zenith';
 const fov='视场 '+zoom.toFixed(zoom<3?2:1)+'°';
 const local='方位 '+(Math.abs(viewAlt)>89.99999?'—':padded(viewAz))+'　高度 '+padded(viewAlt);
 $('pointer').textContent=zenith?local+'　天顶距 '+padded(90-viewAlt):'J2000　'+raDec(F);
 $('scale').textContent=fov+'　'+(zenith?'J2000　'+raDec(F):local)
}
const mouse=new Map();
function xy(e){let box=cv.getBoundingClientRect();return [e.clientX-box.left,e.clientY-box.top]}
function pick(x,y){
 const marker=hit.find(p=>(x>=p.l&&x<p.l+p.w&&y>=p.t&&y<p.t+p.h)||Math.hypot(p.x-x,p.y-y)<10);
 if(marker||!skyLayers.work)return marker?.id;
 const point=inverse(x,y);
 return shown.find(o=>drawing(o).pixel(point))
}
function hover(x,y,frame=false){
 if(!frame)cursor=null;
 let p=inverse(x,y),o=pick(x,y),h=$('hint');
 cv.style.cursor=o?'pointer':'grab';
 if(!o&&!heat){h.hidden=true;return}
 let u=o?.path&&skyLayers.work?drawing(o):null,d=u&&u.pixel(p);
 if(d&&u.grid)cursor=[x,y];
 h.textContent=o?(o.name||o.id)+(d?'  ·  '+countAt(u,d,frame):''):raDec(p);
 h.hidden=false;h.style.left=clamp(x+14,5,width-h.offsetWidth-4)+'px';h.style.top=clamp(y-43,5,height-40)+'px'
}
cv.onpointerdown=e=>{cv.setPointerCapture(e.pointerId);mouse.set(e.pointerId,xy(e));gesture={start:xy(e),moved:mouse.size>1};$('hint').hidden=true};
cv.onpointermove=e=>{
 const [x,y]=xy(e),old=mouse.get(e.pointerId);
 if(!old){if(!mouse.size)hover(x,y);return}
 if(mouse.size===2){
  const q=[...mouse.entries()].find(([id])=>id!==e.pointerId)[1];
  magnify(Math.hypot(old[0]-q[0],old[1]-q[1])/Math.max(1,Math.hypot(x-q[0],y-q[1])),(x+q[0])/2,(y+q[1])/2)
 }
 if(Math.hypot(gesture.start[0]-x,gesture.start[1]-y)>4)gesture.moved=true;
 if(gesture.moved&&mouse.size<=2)pan((x-old[0])/mouse.size,(y-old[1])/mouse.size);
 mouse.set(e.pointerId,[x,y])
};
cv.onpointerup=e=>{mouse.delete(e.pointerId);if(gesture&&!gesture.moved&&!mouse.size){let [x,y]=xy(e),v=pick(x,y);if(v){if(v.goal)patch(v);else if(active===v&&zoom<5)hover(x,y);else select(v,true)}else if(heat)hover(x,y)}};
cv.onpointercancel=e=>mouse.delete(e.pointerId);cv.onpointerleave=()=>$('hint').hidden=true;
cv.onwheel=e=>{e.preventDefault();magnify(Math.exp(clamp(e.deltaY*(e.deltaMode?.045:.0018),-.65,.65)),...xy(e));$('hint').hidden=true};
cv.ondblclick=e=>{if(!pick(...xy(e)))magnify(.48,...xy(e))};
cv.onkeydown=e=>{let key=e.key;if(key==='+'||key==='-')magnify(key==='+'?.66:1.5);if(key.startsWith('Arrow')){e.preventDefault();pan(({ArrowLeft:75,ArrowRight:-75}[key]||0),({ArrowUp:75,ArrowDown:-75}[key]||0))}};
let anchor=0,vis=[],ranges=[],cacheKey='',noticeTimer;
function toast(s){$('toast').textContent=s;$('toast').hidden=false;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('toast').hidden=true,3100)}
function displayDate(t){let date=new Date(t);return (dtstr(date)==dtstr(time)?'':(date.getMonth()+1)+'/'+date.getDate()+' ')+hm(date)}
function allowed(a,h,s){return s<=site.twilight&&boundary.contains(a,h)}
function refreshModel(){
 let start=Math.floor(time.getTime()/60000)*60000;
 const key=[site.lat,site.lon,site.elevationM,start].join('/');
 if(key==cacheKey)return;
 cacheKey=key;model=[];anchor=start;
 let sun;
 for(let m=0;m<=1440;m++){
  const t=new Date(start+m*60000),r=A.Rotation_EQJ_HOR(t,observer);
  if(m%5===0)sun=body('Sun',t);
  model.push({t:+t,r,s:horiz(sun,r)[1]})
 }
}
function forecast(p){
 let series=[],slots=[],open;
 model.forEach(({t,r,s},i)=>{
 let [a,h]=horiz(p,r);let ok=allowed(a,h,s)&&i<1440;
 series.push({t,a,h,s,ok});
 if(ok){if(!open)open={start:t,peak:h,m:0};open.peak=Math.max(open.peak,h);open.m++}
 else if(open){open.end=t;slots.push(open);open=null}
 });
 return {series,slots}
}
function predict(){
 refreshModel();
 const v=pos(),[az,alt]=horiz(v);
 ({series:vis,slots:ranges}=forecast(v));
 updateTargetCoords();
 $('where').textContent='方位 '+padded(az)+'　高度 '+padded(alt)+'　月距 '+padded(sep(v,nowMoon));
 if(!site.id&&site===fallback)$('where').textContent='请设置拍摄地点，当前为零经纬度示例';
 const rule=windowDef.kind==='open'?'高度 ≥ '+boundary.floor(0)+'°':windowDef.kind==='horizon'?'地平线剖面':'局部天窗';
 $('windows').innerHTML=ranges.length?ranges.map(r=>'<div><b>'+displayDate(r.start)+' – '+displayDate(r.end)+'</b>　'+r.m+' 分 · 最高 '+Math.round(r.peak)+'°</div>').join(''):'未来 24 小时无符合条件的时段';
 $('condition').innerHTML=rule+'，太阳 ≤ '+site.twilight+'° <button class="link" id="limits">调整</button><br>按 '+site.efficiency+'% 效率可积累约 '+Math.floor(ranges.reduce((s,r)=>s+r.m,0)*site.efficiency/100)+' 分钟有效曝光';
 $('limits').onclick=siteForm;
 updatePlanButton();
 chart()
}
function chart(){
 let c=$('chart'),w=c.clientWidth,h=c.clientHeight;if(!w||!vis.length)return;
 c.width=w*px;c.height=h*px;
 let g=c.getContext('2d');g.setTransform(px,0,0,px*h/121,0,0);
 let X=i=>27+i/1440*(w-47),Y=h=>8+(90-clamp(h,0,90))*.99;
 for(let i=0;i<1440;i++){
 const v=vis[i];g.fillStyle=v.s>0?'#3a3028':v.s>site.twilight?'#262b36':v.ok?'#163f3f':'#0b1320';g.fillRect(X(i),8,(w-47)/1440+1,89)
 }
 g.font='10px Segoe UI';g.fillStyle='#93a7c0';g.textAlign='right';
 for(let y of [0,30,60,90]){g.fillText(y+'°',23,Y(y)+3);g.fillStyle='#9fb5cf32';g.fillRect(27,Y(y),w-47,.8);g.fillStyle='#93a7c0'}
 g.textAlign='center';for(let m=0;m<=1440;m+=360)g.fillText(hm(new Date(anchor+m*60000)),X(m),113);
 if(boundary.floor){
  g.setLineDash([3,4]);g.beginPath();
  vis.forEach((v,i)=>g.lineTo(X(i),Y(boundary.floor(v.a))));
  g.strokeStyle='#9ddaca85';g.stroke();g.setLineDash([])
 }
 for(let good of [false,true]){
  g.beginPath();let lasted=false;
  vis.forEach((v,i)=>{if(v.h<0||(good&&!v.ok)){lasted=false;return}
   if(lasted)g.lineTo(X(i),Y(v.h));else g.moveTo(X(i),Y(v.h));lasted=true});
  g.strokeStyle=good?'#77ebcb':'#87b2e2';g.lineWidth=good?2.8:1.45;g.stroke()
 }
}
function chartPoint(e){return vis[clamp(Math.round((e.offsetX-27)*1440/($('chart').clientWidth-47)),0,1440)]}
$('chart').onmousemove=e=>{let v=chartPoint(e);$('where').textContent=displayDate(v.t)+'　方位 '+padded(v.a)+'　高度 '+padded(v.h)+(v.ok?' · 可拍':'')};
$('chart').onmouseleave=()=>{let v=pos(),[a,h]=horiz(v);$('where').textContent='方位 '+padded(a)+'　高度 '+padded(h)+'　月距 '+padded(sep(v,nowMoon))};
$('chart').onclick=e=>jump(new Date(chartPoint(e).t));
function jump(d,realtime=false){
 if(!Number.isFinite(+d))return;
 live=realtime;time=d;updateTime();look(viewAz,viewAlt);predict()
}
const roleNames={featured:'精选',stack:'原叠',variant:'衍生',archive:'过程稿'};
function versionMenu(o,img){
 if(!o.variants.length)return '';
 const all=[o,...o.variants];
 const role=im=>im.role??(im===o?'featured':'variant');
 const quick=all.length>4?all.filter(im=>role(im)==='featured').slice(0,3):all;
 let html=quick.length?'<div class="switch versions">'+quick.map(im=>{
  const title=escapeHTML(im.label||'主图');
  return '<button title="'+title+'" data-variant="'+all.indexOf(im)+'" class="'+(im===img?'on':'')+'">'+title+'</button>'
 }).join('')+'</div>':'';
 if(all.length>4){
  const groups=new Map;
  all.forEach((im,i)=>{
   const key=im.group||roleNames[role(im)];
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push('<option value="'+i+'" '+(img===im?'selected':'')+'>'+escapeHTML(im.label||'主图')+
    ' · '+roleNames[role(im)]+(im.grid?' · 独立网格':' · 估算')+'</option>')
  });
  html+='<label class="choice">版本 '+all.length+'<select id="versionPicker" aria-label="选择版本">'+
    [...groups].map(([name,options])=>'<optgroup label="'+escapeHTML(name)+'">'+options.join('')+'</optgroup>').join('')+'</select></label>'
 }
 return html
}
function showDetail(){
 let o=active,v=point(),s='',img=drawing(o);
 if(o.path){
  let dd=img!==o,series=o.times;
  let exp=img.frames*img.seconds,kind=img.kind||img.label||(dd?'版本':'主图');
  let legend=img.grid?'网格 '+fmt(img.range[0]*img.seconds)+' – '+fmt(img.range[1]*img.seconds):'按当前图入选曝光估算';
  const related=worksByTarget.get(target)??[];
  if(related.length>1)s+='<label class="choice">作品 '+related.length+'<select id="workPicker" aria-label="同目标作品">'+
   related.map(w=>'<option value="'+w.id+'" '+(w===o?'selected':'')+'>'+escapeHTML(w.name)+' · '+w.id+'</option>').join('')+'</select></label>';
  s+='<button class="cover" id="view" title="查看原图" aria-label="查看原图"><canvas id="coverPhoto"></canvas><i>⤢</i></button>';
  const tags=imageTags(o,img);
  const filters=[...new Set(series.filter(r=>tags.includes(canonical(r[6]))).map(r=>r[4]))].join(' + ')||o.filters;
  s+='<h2 title="'+escapeHTML(o.name)+'">'+tags.map(label).map(escapeHTML).join(' · ')+'<small>'+escapeHTML(o.name)+'</small></h2>';
  if(o.tags.length>1)s+='<div class="switch targets">'+o.tags.map((tag,i)=>'<button data-target="'+i+'" class="'+(tag===target?'on':'')+'">'+escapeHTML(label(tag))+'</button>').join('')+'</div>';
  s+=versionMenu(o,img);
  s+='<div class="metrics"><div><small>当前图曝光</small><b>'+fmt(exp)+'</b></div><div><small>入选帧</small><b>'+img.frames+'</b></div><div><small>滤镜</small><b style="font-size:'+(filters.length>6?12:15)+'px">'+escapeHTML(filters)+'</b></div></div>';
  s+='<div class="sub">'+kind+'　<b>'+legend+'</b></div>';
  s+='<details><summary>整组记录 · '+series.length+' 段 · '+fmt(series.reduce((sum,r)=>sum+r[5],0))+' · '+o.since+(o.since===o.until?'':'–'+o.until)+'</summary><table class="history"><tr><th>北京时间</th><th>起止</th><th>入选 / 收到</th></tr>';
  for(let r of series)s+='<tr><td>'+r[0].slice(0,10)+'</td><td>'+r[0].slice(11,16)+'–'+(r[0].slice(0,10)===r[1].slice(0,10)?'':'次日')+r[1].slice(11,16)+'</td><td>'+r[2]+' / '+r[3]+'</td></tr>';
  s+='</table><p>整组时段每帧 '+o.seconds+' 秒，当前图每帧 '+img.seconds+' 秒。'+(img.n?' 星表匹配 '+img.n+' 星，拟合 RMS '+img.rms+' 像素。':'')+'</p></details>';
  if(o.patches&&!dd)s+='<div class="switch"><small>补拍点</small>'+[null,...o.patches].map(q=>'<button data-patch="'+(q?.id||'')+'" class="'+(q===focusPatch?'on':'')+'">'+(q?.id||'中心')+'</button>').join('')+'</div>';
  if(focusPatch)s+='<small>'+v.name+' · 建议再拍 '+fmt(v.goal)+' 有效曝光</small><br>';
 }else{s+='<h2>'+label(o.id)+'</h2><p>'+(o.name||o.other||'待拍目标')+'　'+(o.con||'')+'</p>'}
 s+='<small id="targetCoords"></small>';
 $('detail').innerHTML=s;
 if($('view'))$('view').onclick=()=>parent.postMessage({
  type:'viewPhoto',id:img.src||o.id,ids:shown.flatMap(w=>[w.id,...w.variants.map(v=>v.src)])
 },location.origin);
 const choose=i=>select(o,true,target,o.variants[i-1]?.src??o.id);
 document.querySelectorAll('[data-variant]').forEach(e=>e.onclick=()=>choose(+e.dataset.variant));
 if($('versionPicker'))$('versionPicker').onchange=e=>choose(+e.target.value);
 if($('workPicker'))$('workPicker').onchange=e=>select(WORKS.find(w=>w.id===e.target.value),true,target);
 document.querySelectorAll('[data-target]').forEach(e=>e.onclick=()=>select(o,true,o.tags[+e.dataset.target]));
 document.querySelectorAll('[data-patch]').forEach(e=>e.onclick=()=>patch(o.patches.find(a=>a.id===e.dataset.patch)||null));
}
function updateTargetCoords(){
 const v=pos();
 $('targetCoords').textContent='J2000　'+raDec(v)+(skyLayers.gridMode==='zenith'?'　天顶距 '+padded(90-horiz(v)[1]):'')
}
function patch(v){focusPatch=v;showDetail();locate();predict()}
function select(o,focus=true,tag,src){
 if(!o.path&&!o.custom&&worksByTarget.has(canonical(o.id))){
  tag=canonical(o.id);
  o=worksByTarget.get(tag)[0]
 }
 active=o;variant=null;focusPatch=null;
 if(o.path){
  if(src)variant=o.variants.find(im=>im.src===src)||null;
  else if(tag&&!imageTags(o,o).includes(tag)){
   variant=o.variants.find(im=>imageTags(o,im).includes(tag))||null
  }
  const tags=imageTags(o,drawing(o));
  target=tags.includes(tag)?tag:tags[0]
 }else target=o.id;
 if(o.path&&focus&&!skyLayers.work){skyLayers.work=true;layers()}
 if(o.path&&!shown.includes(o)){yearMenu.value='';shown=WORKS}
 showDetail();if(focus)locate();else redraw();predict();$('inspector').scrollTop=0;
}
function modal(html){
 $('inside').innerHTML=html;
 if(!$('modal').open)$('modal').showModal()
}
const closeModal=()=>$('modal').close();
function switchLayer(flag){
 heat=flag;$('photos').classList.toggle('on',!heat);$('heat').classList.toggle('on',heat);$('legend').hidden=!heat;
 if(!skyLayers.work){skyLayers.work=true;layers()}
 redraw()
}
function updateGridButtons(){
 for(const id of ['equatorial','zenith']){
  $(id).setAttribute('aria-pressed',String(skyLayers.grid&&skyLayers.gridMode===id))
 }
}
function chooseGrid(mode){
 if(skyLayers.grid&&skyLayers.gridMode===mode)return;
 skyLayers.grid=true;skyLayers.gridMode=mode;
 save('layers',skyLayers);layers();updateTargetCoords();redraw()
}
function layers(){
 updateGridButtons();
 $('layerOptions').innerHTML=Object.entries({work:'作品与补拍点',frame:'S50 竖幅取景框约 0.71° × 1.27°',lines:'星座连线',labels:'亮星与星座名',grid:'显示坐标网格',horizon:'地平线',window:'观测窗口边界'}).map(([k,s])=>'<label><input data-k="'+k+'" type="checkbox" '+(skyLayers[k]?'checked':'')+'> '+s+'</label>').join('');
 $('layerOptions').querySelectorAll('input').forEach(n=>n.onchange=()=>{skyLayers[n.dataset.k]=n.checked;save('layers',skyLayers);updateGridButtons();redraw()})
}
function siteForm(){
 const field=(id,title,value,min,max)=>'<label>'+title+'<input required id="'+id+'" type="number" min="'+min+'" max="'+max+'" step="any" value="'+value+'"></label>';
 modal('<h2>拍摄地点</h2><div class="site-choices">'+sites.map((s,i)=>
  '<button data-site="'+i+'" class="'+(s.id===site.id?'on':'')+'">'+escapeHTML(s.name)+(s.id===prefs.defaultSite?' · 默认':'')+'</button>').join('')+
  '<button id="manageSites" class="link">管理地点 ↗</button></div>'+
  '<p>选择地点立即应用本站窗口与条件。下方调整仅用于本次预演，时间按本机时区显示。</p>'+
  '<site-coordinates id="siteCoords" lat="'+site.lat+'" lon="'+site.lon+'"></site-coordinates>'+
  '<div class="row">'+field('minH','开阔地最低高度 °',windowDef.minAltitude??site.minAltitude,0,89)+
  field('eff','有效帧率 %',site.efficiency,1,100)+field('tw','太阳高度上限 °',site.twilight,-24,0)+'</div>'+
  '<button id="commit" class="primary">临时预演</button>');
 $('minH').disabled=windowDef.kind!=='open';
 $('manageSites').onclick=()=>parent.postMessage({type:'manageSites'},location.origin);
 for(const b of document.querySelectorAll('[data-site]'))b.onclick=()=>{
  const next=sites[+b.dataset.site];
  switchSite(next,next.id===site.id?windowDef.id:null);closeModal()
 };
 $('commit').onclick=()=>{
  if(![...$('inside').querySelectorAll('input')].every(el=>el.reportValidity()))return;
  site={...site,...$('siteCoords').value,efficiency:+$('eff').value,twilight:+$('tw').value,name:'临时预演'};
  if(windowDef.kind==='open')windowDef={...windowDef,minAltitude:+$('minH').value};
  boundary=geometry(windowDef,site.minAltitude);
  closeModal();jump(time,live)
 }
}
function timeForm(){
 modal('<h2>观测时间</h2><p>本机时区　'+Intl.DateTimeFormat().resolvedOptions().timeZone+'</p><input id="when" type="datetime-local" value="'+stamp(time).replace(' ','T')+'"><div class="switch"><button id="yest">前一天</button><button id="tonight">今晚 20:00</button><button id="tom">后一天</button></div><div class="row"><button id="clock">恢复实时</button><button class="primary" id="go">查看此刻</button></div>');
 let change=n=>{let d=n===0?new Date():new Date($('when').value);if(!Number.isFinite(+d))d=new Date();d.setDate(d.getDate()+n);if(!n)d.setHours(20,0);$('when').value=stamp(d).replace(' ','T')};
 $('yest').onclick=()=>change(-1);$('tom').onclick=()=>change(1);$('tonight').onclick=()=>change(0);
 $('go').onclick=()=>{let t=new Date($('when').value);if(!Number.isFinite(+t))return;closeModal();jump(t)};
 $('clock').onclick=()=>{closeModal();jump(new Date(),true)}
}
function currentPlan(){
 const key=keyOf();
 return queue.find(q=>q.key===key||(focusPatch&&q.id===active.id&&q.patch===focusPatch.id))
}
function keyOf(){
 return JSON.stringify([active.id,target,variant?.src,focusPatch?.id,active.custom?[active.ra,active.dec]:null])
}
function updatePlanButton(){
 const q=currentPlan();
 $('add').textContent=q?.completed?'已完成 · 恢复待拍':q?'查看计划':'＋ 加入计划';
 $('queue').querySelector('b').textContent=queue.filter(q=>!q.completed).length
}
function editPlan(change){parent.postMessage({type:'planEdit',change},location.origin)}
function addItem(){
 const existing=currentPlan();
 if(existing?.completed)return editPlan({key:existing.key,completed:false});
 if(existing)return planView();
 let v=point();
 editPlan({add:[{key:keyOf(),id:active.id,ra:v.ra,dec:v.dec,patch:focusPatch?.id||'',target,src:variant?.src||active.id,
  name:label(target)+(focusPatch?' '+v.id+' '+v.name:active.custom?' '+raDec(pos()):''),goal:focusPatch?.goal||1800,custom:!!active.custom}]})
}
function focusPlan(q){
 const work=WORKS.find(t=>q.id===t.id);
 const mark=work?.patches?.find(t=>t.id===q.patch);
 const o=work||lookup.get(q.id)||{id:q.id,name:q.name,ra:q.ra,dec:q.dec,custom:q.custom};
 select(o,true,q.target,mark?work.id:q.src);
 if(mark)patch(mark)
}
function planView(){
 const rs=queue.filter(q=>!q.completed).map(q=>({...q,slots:forecast(dir(q.ra,q.dec)).slots}));
 modal('<h2>拍摄计划 · 时段预演</h2><button id="managePlans">管理拍摄计划 →</button><p>'+stamp(time)+' 起 24 小时 · '+escapeHTML(site.name)+' · '+escapeHTML(windowDef.name)+' · '+site.efficiency+'% 效率</p>'+(rs.length?rs.map((q,i)=>{
 let minutes=q.slots.reduce((s,r)=>s+r.m,0);
 return '<div class="plan"><strong>'+escapeHTML(q.name)+'</strong><div class="sub">'+raDec(dir(q.ra,q.dec))+'</div><div>'+ (q.slots.map(r=>displayDate(r.start)+' – '+displayDate(r.end)).join('、')||'暂无可拍窗口')+'</div><div>可积累 '+Math.floor(minutes*site.efficiency/100)+' 分钟　<span style="color:var(--teal)">还差 '+Math.max(0,Math.ceil(q.goal/60-minutes*site.efficiency/100))+' 分钟</span></div><div class="row"><label>目标有效分钟 <input type="number" step="1" min="1" max="6000" data-goal="'+i+'" value="'+q.goal/60+'"></label><button data-find="'+i+'">定位</button><button data-remove="'+i+'">移除</button></div></div>'
 }).join('')+'<p>待拍目标的时段独立计算，可能重叠。计划随图库同步，预演使用当前地点和时间，不会向望远镜下发指令。</p><button class="primary" id="csv">导出 CSV</button>':'<p>暂无待拍目标。可在拍摄计划中加入补拍建议，或在星图中选择天体、取景中心后点击“加入计划”。</p>'));
 $('managePlans').onclick=()=>parent.postMessage({type:'managePlans'},location.origin);
 document.querySelectorAll('[data-goal]').forEach(e=>e.onchange=()=>{
  const q=rs[+e.dataset.goal], goal=60*Number(e.value);
  if(e.value&&e.reportValidity()&&goal!==q.goal)editPlan({key:q.key,goal});
  e.value=q.goal/60
 });
 document.querySelectorAll('[data-remove]').forEach(e=>e.onclick=()=>editPlan({key:rs[+e.dataset.remove].key,remove:true}));
 document.querySelectorAll('[data-find]').forEach(e=>e.onclick=()=>{closeModal();focusPlan(rs[+e.dataset.find])});
 if($('csv'))$('csv').onclick=()=>{
 const rows=[['目标','赤经J2000度','赤纬J2000度','本机时区','起始','截止','窗口分钟','最高高度','可积累秒','目标有效秒','有效帧比例','场地模式','太阳最高度','开阔地最低高度']];
 for(let q of rs)for(let s of (q.slots.length?q.slots:[null]))rows.push([q.name,q.ra,q.dec,Intl.DateTimeFormat().resolvedOptions().timeZone,s?stamp(new Date(s.start)):'',s?stamp(new Date(s.end)):'',s?.m||0,s?s.peak.toFixed(2):'',s?Math.floor(s.m*60*site.efficiency/100):0,q.goal,site.efficiency,windowDef.kind,site.twilight,windowDef.minAltitude??site.minAltitude]);
 const a=document.createElement('a');a.download='S50_'+dtstr(time)+'.csv';a.href=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n')],{type:'text/csv'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
 }
}
function search(){
 let q=$('search').value.toUpperCase().replace(/\s/g,''),box=$('matches');
 if(!q&&!WORKS.length){box.hidden=true;return}
 const match=x=>x&&norm(x).includes(q);
 const tagMatch=o=>o.tags?.find(tag=>aliasList(tag).some(match));
 const list=q?[...WORKS,...objs.filter(o=>!worksByTarget.has(o.id))]
  .filter(o=>[o.id,o.name,o.other].some(match)||tagMatch(o))
  .sort((a,b)=>Number(!!b.path)-Number(!!a.path)||Number(b.id===q)-Number(a.id===q)).slice(0,12):WORKS.slice(0,9);
 box.innerHTML=list.map((o,i)=>'<button data-result="'+i+'"><span>'+escapeHTML(label(o.id)+'　'+(o.name||o.other||''))+'</span><small>'+
  (o.path?'已拍':o.con+' · '+o.type)+'</small></button>').join('')||'<small>未找到匹配天体</small>';
 box.hidden=false;box.querySelectorAll('button').forEach(e=>e.onclick=()=>{
  const r=list[+e.dataset.result];box.hidden=true;$('search').value='';$('search').blur();select(r,true,q?tagMatch(r):undefined)
 })

}
if(!WORKS.length)$('photos').parentElement.hidden=true;
const searchInput=$('search');
const searchHint=WORKS.length?searchInput.placeholder:'查找 M / NGC / IC 天体';
new ResizeObserver(([entry])=>{
 const w=entry.contentRect.width;
 searchInput.placeholder=w>=220?searchHint:w<148?'搜索':WORKS.length?'查找作品或天体':'查找天体'
}).observe($('searchbox'));
$('search').oninput=$('search').onfocus=search;
$('search').onkeydown=e=>{if(e.key==='Enter')$('matches').querySelector('button')?.click();if(e.key==='Escape')$('matches').hidden=true};
$('layers').onclick=()=>$('layermenu').hidden=!$('layermenu').hidden;
$('level').onclick=()=>{
 locked=!locked;
 $('level').setAttribute('aria-pressed',String(locked));
 $('level').title=locked?'地平锁定，点击允许上下拖动':'可调仰角，点击锁定当前高度';
 $('level').querySelector('span').textContent=locked?'地平锁定':'可调仰角';
 toast(locked?'已锁定当前仰角，拖动只改变方位':'上下拖动调整仰角，地平线仍保持水平')
};
document.addEventListener('click',e=>{if(!e.target.closest('#searchbox'))$('matches').hidden=true;if(!e.target.closest('#layermenu,#layers'))$('layermenu').hidden=true});
$('photos').onclick=()=>switchLayer(false);$('heat').onclick=()=>{switchLayer(true);if(active.path&&zoom>8)locate()};
$('home').onclick=home;$('plus').onclick=()=>magnify(.6);$('minus').onclick=()=>magnify(1/.6);
$('equatorial').onclick=()=>chooseGrid('equatorial');
$('zenith').onclick=()=>chooseGrid('zenith');
$('overhead').onclick=()=>{
 chooseGrid('zenith');
 zoom=wideLimit();scaleNow();look(180,90)
};
$('north').onclick=()=>camera(toEq(0,51),76);$('target').onclick=$('goto').onclick=locate;
$('pin').onclick=()=>{let [ra,dec]=coords(F);select({id:'自选坐标',ra,dec,custom:true},false)};
$('mode').onchange=()=>switchSite(site,$('mode').value);
$('site').onclick=siteForm;$('time').onclick=timeForm;$('now').onclick=()=>jump(new Date(),true);
$('aheadhour').onclick=()=>jump(new Date(+time+3600000));$('backhour').onclick=()=>jump(new Date(+time-3600000));
$('queue').onclick=planView;$('add').onclick=addItem;
yearMenu.onchange=()=>{
 const y=yearMenu.value;
 shown=WORKS.filter(o=>o.times.some(s=>s[0].startsWith(y)));
 if(active.path&&!shown.includes(active)&&shown.length)select(shown[0]);else redraw()
};
$('help').onclick=()=>modal('<h2>天球使用指南</h2><p>拖动转动天球，滚轮或双指缩放。点标记放大定位，⌂ 返回总览，「北」朝向本地正北。「赤道网格」显示 J2000 赤经与赤纬。「天顶网格」按观测地和时间显示方位角与天顶距，正北为 0°，向东递增。天顶距为 90° 减去高度角。「顶」切到上北左东的天顶全景。大视场的标签是放大索引，照片底图按真实角度投影。地平线下仍可浏览历史作品。图层中的取景框按所选天体和当时的地平竖直方向估算，视场小于 14° 时显示。</p><p>切到曝光密度，悬停或轻触照片查询曝光。网格按区域平均，跨年覆盖为可用帧数上限，实际融合权重不同。斜纹按当前图入选曝光估算。在「图层」切换作品年份只筛选含该年素材的作品，不拆分合成图。</p><p>高度曲线从所选时间算起 24 小时，点击曲线可设置时间。以目标中心、几何高度和太阳高度筛选，每分钟采样。月距仅提示，不计云、月光、场旋或机械限位。窗口由拍摄地点定义，支持最低高度、循环地平线与局部天窗。</p><p>地点与窗口随图库同步，当前选择仅保存在本机。星表与算法包括 HYG、OpenNGC、Gaia DR3、D3-Celestial 和 Astronomy Engine。历史记录用北京时间，观测计划用本机时区。</p>');
updateTime();resize();home();layers();select(WORKS[0]||lookup.get('M31')||objs[0],false);
new ResizeObserver(()=>{resize();chart()}).observe($('sky'));
setInterval(()=>{if(live&&Math.floor(+time/60000)!==Math.floor(Date.now()/60000))jump(new Date(),true)},10000);
$('viewplan').onclick=()=>{$('inspector').scrollTo({top:$('inspector').scrollHeight,behavior:'smooth'});$('chart').focus({preventScroll:true})};

function focusImage(focus){
 const main=WORKS.find(o=>o.id===focus||o.variants.some(v=>v.src===focus));
 if(main)select(main,true,undefined,focus);
}
if(focus)typeof focus==='string'?focusImage(focus):focusPlan(focus);
window.addEventListener('message',event=>{
 if(event.source!==parent||event.origin!==location.origin)return;
 if(event.data?.type==='locate'&&typeof event.data.id==='string')focusImage(event.data.id);
 if(event.data?.type==='plans'&&JSON.stringify(queue)!==JSON.stringify(event.data.items)){
  queue=event.data.items;
  updatePlanButton();
  if($('modal').open&&$('managePlans'))planView()
 }
});
if(showQueue)planView();
}
function init(event) {
 if(event.origin!==location.origin || event.source!==parent || event.data?.type!=='init')return;
 window.removeEventListener('message',init);
 start(event.data);
}
window.addEventListener('message',init);
