const J=(d,s=200)=>new Response(JSON.stringify(d),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
const E=(m,s=400)=>J({error:m},s);
const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
const rnd=n=>hex(crypto.getRandomValues(new Uint8Array(n)));
async function hp(pw,salt){const k=await crypto.subtle.importKey("raw",new TextEncoder().encode(pw),"PBKDF2",false,["deriveBits"]);return hex(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:new TextEncoder().encode(salt),iterations:100000},k,256))}
async function who(req,env){const t=(req.headers.get("authorization")||"").slice(7);if(!t)return null;return env.DB.prepare("select v.id,v.shop,v.name,v.phone from sessions s join vendors v on v.id=s.vendor_id where s.token=? and v.verified=1").bind(t).first()}
export default{async fetch(req,env){
const u=new URL(req.url),p=u.pathname,m=req.method;
if(!p.startsWith("/api/"))return env.ASSETS.fetch(req);
try{
const adm=!!env.ADMIN_KEY&&req.headers.get("x-admin-key")===env.ADMIN_KEY;
if(p==="/api/register"&&m==="POST"){
const b=await req.json(),shop=String(b.shop||"").trim().toUpperCase(),name=String(b.name||"").trim().slice(0,60),phone=String(b.phone||"").replace(/\D/g,""),pw=String(b.password||"");
if(!/^[A-Z0-9]{1,8}$/.test(shop))return E("Numéro de boutique invalide.");
if(!name)return E("Indiquez votre nom.");
if(phone.length<8||phone.length>15)return E("Numéro WhatsApp invalide (avec l’indicatif, ex. 237…).");
if(pw.length<6)return E("Mot de passe trop court (6 minimum).");
if(await env.DB.prepare("select 1 from vendors where shop=?").bind(shop).first())return E("Cette boutique a déjà un compte.",409);
const salt=rnd(8),code=String(100000+(crypto.getRandomValues(new Uint32Array(1))[0]%900000));
await env.DB.prepare("insert into vendors(shop,name,phone,salt,hash,code,verified,created) values(?,?,?,?,?,?,0,?)").bind(shop,name,phone,salt,await hp(pw,salt),code,Date.now()).run();
return J({code,shop,wa:env.ADMIN_WA})}
if(p==="/api/login"&&m==="POST"){
const b=await req.json(),shop=String(b.shop||"").trim().toUpperCase(),v=await env.DB.prepare("select * from vendors where shop=?").bind(shop).first();
if(!v||await hp(String(b.password||""),v.salt)!==v.hash)return E("Boutique ou mot de passe incorrect.",401);
if(!v.verified)return E("Compte en attente de confirmation par WhatsApp.",403);
const token=rnd(24);await env.DB.prepare("insert into sessions(token,vendor_id,created) values(?,?,?)").bind(token,v.id,Date.now()).run();
return J({token,me:{id:v.id,shop:v.shop,name:v.name,phone:v.phone}})}
if(p==="/api/me"){const me=await who(req,env);return me?J({me}):E("Non connecté.",401)}
if(p==="/api/ads"&&m==="GET"){
const cat=u.searchParams.get("cat")||"",q=(u.searchParams.get("q")||"").slice(0,60),b=[];
let sql="select a.id,a.vendor_id,a.title,a.price,a.category,a.descr,a.photo,v.shop,v.name vname,v.phone from ads a join vendors v on v.id=a.vendor_id where 1=1";
if(cat){sql+=" and a.category=?";b.push(cat)}
if(q){sql+=" and (a.title like ? or a.descr like ?)";b.push("%"+q+"%","%"+q+"%")}
const r=await env.DB.prepare(sql+" order by a.id desc limit 100").bind(...b).all();return J({ads:r.results})}
if(p==="/api/photo"&&m==="POST"){
if(!await who(req,env))return E("Non connecté.",401);
const buf=await req.arrayBuffer(),h=new Uint8Array(buf.slice(0,2));
if(!buf.byteLength||buf.byteLength>900000||h[0]!==255||h[1]!==216)return E("Photo invalide ou trop lourde.");
const key=rnd(12)+".jpg";await env.PHOTOS.put(key,buf,{httpMetadata:{contentType:"image/jpeg"}});return J({key})}
if(p.startsWith("/api/photo/")&&m==="GET"){
const key=p.slice(11);if(!/^[a-f0-9]{24}\.jpg$/.test(key))return E("Introuvable",404);
const o=await env.PHOTOS.get(key);if(!o)return E("Introuvable",404);
return new Response(o.body,{headers:{"content-type":"image/jpeg","cache-control":"public, max-age=31536000, immutable"}})}
if(p==="/api/ads"&&m==="POST"){
const me=await who(req,env);if(!me)return E("Non connecté.",401);
const b=await req.json(),title=String(b.title||"").trim().slice(0,80),price=Math.round(Number(b.price)),photo=String(b.photo||"");
if(!title||!(price>=0)||!/^[a-f0-9]{24}\.jpg$/.test(photo))return E("Annonce incomplète.");
await env.DB.prepare("insert into ads(vendor_id,title,price,category,descr,photo,created) values(?,?,?,?,?,?,?)").bind(me.id,title,price,String(b.category||"Autre").slice(0,30),String(b.descr||"").slice(0,500),photo,Date.now()).run();return J({ok:1})}
if(p.startsWith("/api/ads/")&&m==="DELETE"){
const me=await who(req,env);if(!me&&!adm)return E("Non connecté.",401);
const id=+p.slice(9),a=await env.DB.prepare("select vendor_id,photo from ads where id=?").bind(id).first();
if(!a)return E("Introuvable",404);if(!adm&&a.vendor_id!==me.id)return E("Interdit.",403);
await env.DB.prepare("delete from ads where id=?").bind(id).run();await env.PHOTOS.delete(a.photo);return J({ok:1})}
if(p.startsWith("/api/admin/")){
if(!adm)return E("Clé administrateur incorrecte.",401);
if(p==="/api/admin/vendors"){const r=await env.DB.prepare("select id,shop,name,phone,code,verified from vendors order by verified,id desc").all();return J({vendors:r.results})}
const id=+(await req.json()).id;
if(p==="/api/admin/verify"){await env.DB.prepare("update vendors set verified=1 where id=?").bind(id).run();return J({ok:1})}
if(p==="/api/admin/delete-vendor"){const r=await env.DB.prepare("select photo from ads where vendor_id=?").bind(id).all();
for(const a of r.results)await env.PHOTOS.delete(a.photo);
await env.DB.batch([env.DB.prepare("delete from ads where vendor_id=?").bind(id),env.DB.prepare("delete from sessions where vendor_id=?").bind(id),env.DB.prepare("delete from vendors where id=?").bind(id)]);return J({ok:1})}}
}catch(e){return E("Erreur serveur.",500)}
return E("Introuvable",404)}}
  
