// This route can return a concept or a short brief, never a Studio job ID.
const model = '@cf/black-forest-labs/flux-2-klein-4b';
const writer = '@cf/mistralai/mistral-small-3.1-24b-instruct';
export const reserve = `INSERT INTO preview_usage(day,attempts) VALUES(date('now'),1)
  ON CONFLICT(day) DO UPDATE SET attempts=attempts+1 WHERE attempts<32 RETURNING attempts`;
export const configured = env => !!(env.AI?.run && env.PREVIEW_QUOTA && env.MYJERSEY_ACCESS_TOKEN && env.AI_LIMITER);
const headers = {'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const fail = (error,status) => Response.json({error},{status,headers});

async function authorized(req, key) {
  const hash = value => crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  const [a,b] = await Promise.all([hash(req.headers.get('Authorization') || ''),hash('Bearer '+key)]);
  const actual = new Uint8Array(a), expected = new Uint8Array(b);
  return actual.reduce((v,n,i)=>v | (n ^ expected[i]),0) === 0;
}

// The browser normalizes references to JPEG. Check frame dimensions before inference.
function smallJpeg(bytes) {
  if (bytes[0]!==255 || bytes[1]!==216) return false;
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  for(let i=2; i+9<bytes.length && bytes[i]===255;){
    const marker=bytes[i+1], size=data.getUint16(i+2);
    if(size<2 || i+size+2>bytes.length || marker===218) return false;
    if(marker===192 || marker===194){
      const w=data.getUint16(i+7), h=data.getUint16(i+5);
      return size>=8 && w>0 && h>0 && Math.max(w,h)<=1024;
    }
    i+=size+2;
  }
  return false;
}

export async function fallback(req,env) {
  if(!configured(env)) return fail('Cloudflare preview is not configured.',503);
  if(req.method==='GET') return new Response(page,{headers:{...headers,
    'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; img-src blob:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"}});
  if(!(await authorized(req,env.MYJERSEY_ACCESS_TOKEN))) return fail('Check your workspace key.',401);
  const len=Number(req.headers.get('content-length'));
  if(!len || len>1800000) return fail('Use a smaller reference image.',413);
  if(!req.headers.get('content-type')?.startsWith('multipart/form-data;')) return fail('Expected form data.',415);
  const data=await req.formData().catch(()=>null);
  const task=data?.get('task'), prompt=data?.get('prompt'), ref=data?.get('reference');
  if(!['brief','artwork','mockup','edit'].includes(task) || typeof prompt!=='string' ||
     !prompt.trim() || new TextEncoder().encode(prompt).length>900) return fail('Enter a short design brief.',400);
  if(task==='edit' && !ref) return fail('Choose an image to edit.',400);
  if(ref && (task==='brief'||ref.type!=='image/jpeg'||!smallJpeg(new Uint8Array(await ref.arrayBuffer()))))
    return fail('Invalid reference. Use a JPEG up to 1024 pixels per side.',400);
  try {
    const limit=await env.AI_LIMITER.limit({key:req.headers.get('CF-Connecting-IP')||'local'});
    if(!limit.success) return fail('Please wait a minute and retry.',429);
    // Atomic shared ceiling. Count even failed calls and never retry to a paid provider.
    if(!await env.PREVIEW_QUOTA.prepare(reserve).first()) return fail('Daily preview limit reached. Resets at 00:00 UTC.',429);
    if(task==='brief'){
      const r=await env.AI.run(writer,{messages:[
        {role:'system',content:'Write one compact jersey design brief covering front, back, colors and print details. No introduction.'},
        {role:'user',content:prompt}],max_tokens:220});
      const text=r?.response || r?.choices?.[0]?.message?.content || r?.choices?.[0]?.text;
      if(typeof text==='string' && text.trim()) return Response.json({text},{headers});
    } else {
      const form=new FormData();
      const directions={artwork:'Flat sports jersey front and back side by side, both fully visible, neutral background.',
        mockup:'Studio sportswear product photograph, full jersey centered, realistic fabric and soft shadows.',
        edit:'Edit the supplied jersey design as directed. Preserve all other shapes and colors.'};
      form.append('prompt',directions[task]+' '+(ref?'Use image 0 as design reference. ':'')+prompt);
      form.append('width',task==='artwork'?'1024':'768');
      form.append('height',task==='artwork'?'768':'960');
      if(ref) form.append('input_image_0',ref,'reference.jpg');
      const body=new Response(form);
      const r=await env.AI.run(model,{multipart:{body:body.body,contentType:body.headers.get('content-type')}});
      const type=r?.image?.startsWith('/9j/')?'image/jpeg':r?.image?.startsWith('iVBORw0KGgo')?'image/png':null;
      if(type) return new Response(Uint8Array.from(atob(r.image),c=>c.charCodeAt(0)),{headers:{...headers,'Content-Type':type}});
    }
    return fail('Cloudflare returned no usable result.',502);
  } catch(e) {
    if(e?.status===429 || /quota|neurons|rate limit/i.test(e?.message||'')) return fail('Workers AI quota reached.',429);
    return fail('Preview unavailable. No secondary provider was called.',503);
  }
}

const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>My Jersey · Cloudflare Preview</title>
<style>
*{box-sizing:border-box}body{margin:auto;max-width:760px;padding:5vw 20px;background:#081329;color:#edf6ff;font:16px/1.5 system-ui}a{color:#72edda}h1{font-size:clamp(28px,5vw,42px);margin:24px 0 8px}p{color:#c0d3ed}form{display:grid;gap:16px}select,textarea,input,button{display:block;width:100%;background:#102343;color:inherit;font:inherit;border:1px solid #465e84;border-radius:10px;padding:12px;margin-top:6px}button{background:#74efdb;color:#082336;font-weight:700;cursor:pointer}button:disabled{opacity:.6}img{max-width:100%;border-radius:12px}pre{white-space:pre-wrap;font:inherit}small{color:#b0c5e3}
</style><main><a href="/">← My Jersey Ecosystem</a><h1>Cloudflare preview</h1>
<p>Use this backup when the production engine is unavailable. Image previews may alter logos or lettering. EPS, print files and video require the main engines.</p>
<form id="design"><label>Output<select name="task"><option value="artwork">Front and back concept</option><option value="mockup">Product mockup</option><option value="edit">Edit reference image</option><option value="brief">Design brief</option></select></label>
<label>Design direction<textarea name="prompt" required maxlength="450" rows="3" placeholder="Emerald with gold pinstripes, navy collar and clean shoulders"></textarea></label>
<label id="upload">Reference image <input type="file" accept="image/jpeg,image/png,image/webp"></label>
<label>Workspace access key<input type="password" autocomplete="off" required></label>
<small>Cloudflare Workers AI · 32 shared attempts per UTC day. Selected images are resized in your browser and sent to Cloudflare when you generate.</small>
<button>Generate preview</button></form><p role="status"></p><section></section></main>
<script>
const form=document.querySelector('form'), task=form.elements.task, file=form.querySelector('[type=file]'), statusLine=document.querySelector('[role=status]'),out=document.querySelector('section'),btn=form.querySelector('button');
const preset=new URLSearchParams(location.search).get('task');
if([...task.options].some(o=>o.value===preset))task.value=preset;
function update(){document.getElementById('upload').hidden=task.value==='brief';file.required=task.value==='edit';btn.textContent=task.value==='brief'?'Write brief':'Generate preview'}
task.onchange=update;update();
let previous;
form.onsubmit=async event=>{
 event.preventDefault(); if(btn.disabled)return;
 const data=new FormData(form),source=file.files[0], key=form.querySelector('[type=password]').value;
 btn.disabled=true;statusLine.textContent='Preparing your request…';
 try{
 if(source&&task.value!=='brief'){
 if(source.size>10485760)throw Error('Choose an image under 10 MB.');
 const im=await createImageBitmap(source),c=document.createElement('canvas'),k=Math.min(1,1024/Math.max(im.width,im.height));
 c.width=Math.max(1,Math.round(im.width*k));c.height=Math.max(1,Math.round(im.height*k));
 const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(im,0,0,c.width,c.height);im.close();
 const blob=await new Promise(done=>c.toBlob(done,'image/jpeg',.92));data.set('reference',blob,'reference.jpg');
 }
 statusLine.textContent='Generating with Workers AI…';
 const res=await fetch('/api/preview',{method:'POST',headers:{Authorization:'Bearer '+key},body:data,signal:AbortSignal.timeout(90000)});
 if(!res.ok)throw Error((await res.json()).error||'Request failed.');
 const brief=data.get('task')==='brief',blob=brief?new Blob([(await res.json()).text],{type:'text/plain'}):await res.blob();
 const el=document.createElement(brief?'pre':'img'),link=document.createElement('a');
 if(previous)URL.revokeObjectURL(previous);previous=URL.createObjectURL(blob);
 if(brief)el.textContent=await blob.text();else{el.src=previous;el.alt='Generated jersey preview'}
 link.href=previous;link.download='MyJersey-'+data.get('task')+(brief?'.txt':blob.type==='image/png'?'.png':'.jpg');link.textContent='Download '+(brief?'brief':'preview');
 out.replaceChildren(el,document.createElement('br'),link);statusLine.textContent='Ready';out.scrollIntoView({block:'nearest'});
 }catch(e){statusLine.textContent=e.message}finally{btn.disabled=false}
};
</script></html>`;
