import { auditProject, catalogProject, runGeneration, sampleProject, type RunCliOptions } from './cli';
import { formatTracePretty } from './trace';
import type { DeemValue } from './stdlib';

const page = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>deem inspector</title><style>
:root{font:15px/1.5 Inter,ui-sans-serif,system-ui,sans-serif;color:#17212b;background:#f6f4ef}*{box-sizing:border-box}body{margin:0}header{height:64px;padding:0 24px;background:#17212b;color:#fff;display:flex;align-items:center;gap:24px}h1{font:700 19px/1 ui-monospace,monospace;margin:0}.summary{color:#b9c2ca;font-size:13px}header nav{margin-left:auto;display:flex;gap:6px}header a{color:#cdd5db;text-decoration:none;padding:8px 12px;border-radius:6px}header a.active,header a:hover{color:white;background:#2b3945}main{display:grid;grid-template-columns:300px minmax(0,1fr);min-height:calc(100vh - 64px)}aside{padding:18px 14px;border-right:1px solid #d9d4c9;background:#eeebe4;overflow:auto}article{padding:28px;overflow:auto;max-width:1100px;width:100%}.search{width:100%;margin-bottom:14px}.section-label{margin:14px 8px 5px;color:#746e63;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em}.item{display:flex;width:100%;gap:8px;align-items:center;text-align:left;border:0;border-radius:6px;background:none;padding:8px;color:#27333d}.item:hover,.item.active{background:#fff}.kind{color:#786f61;font:11px ui-monospace,monospace}.card{background:#fff;border:1px solid #d9d4c9;border-radius:9px;padding:18px;margin:14px 0;box-shadow:0 1px 2px #17212b0a}.bad{color:#a12821}.warn{color:#8a5a00}.good{color:#25734b}.badge{display:inline-block;border-radius:999px;padding:2px 8px;background:#e9e4d9;font-size:12px}pre{background:#17212b;color:#e8edf1;border-radius:7px;padding:14px;overflow:auto;white-space:pre-wrap}button,input{font:inherit;border:1px solid #c8c1b5;border-radius:6px;padding:8px 10px}button{cursor:pointer;background:#fff}button.primary{background:#186e59;color:#fff;border-color:#186e59}.controls{display:flex;gap:9px;flex-wrap:wrap;align-items:end;margin:16px 0}.field{display:flex;flex-direction:column;gap:4px;min-width:145px}.field label{font-size:12px;color:#655f55}.inputs{display:flex;gap:9px;flex-wrap:wrap;margin:12px 0}table{border-collapse:collapse;background:#fff;width:100%}td,th{border-bottom:1px solid #e0dcd3;padding:8px;text-align:left}code{background:#e9e4d9;padding:2px 5px;border-radius:3px}.empty{color:#746e63}.issue{border-left:4px solid #c48a22}.issue.error{border-left-color:#b34038}@media(max-width:720px){header{padding:0 12px;gap:10px}.summary{display:none}main{display:block}aside{border:0;max-height:280px}article{padding:18px}}
</style></head><body><header><h1>deem inspector</h1><span class="summary" id="summary">__SUMMARY__</span><nav><a id="explorerLink" href="/">Explorer</a><a id="warningsLink" href="/warnings">Warnings</a></nav></header><main><aside id="sidebar"></aside><article id="view"></article></main>
<script>
const catalog=__CATALOG__,route='__ROUTE__',sidebar=document.querySelector('#sidebar'),view=document.querySelector('#view');
const esc=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const json=async(url,options)=>{const r=await fetch(url,options),x=await r.json();if(!r.ok)throw Error(x.error);return x};
const request=(url,body)=>json(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
const parseValue=raw=>{if(!raw.trim())return undefined;try{return JSON.parse(raw)}catch{return raw}};
function values(){const result={};document.querySelectorAll('.input-value').forEach(input=>{const value=parseValue(input.value);if(value!==undefined)result[input.dataset.name]=value});return result}
function inputs(entry){return entry.inputs.length?'<h3>Inputs</h3><div class=inputs>'+entry.inputs.map(name=>'<div class=field><label>'+esc(name)+'</label><input class=input-value data-name="'+esc(name)+'" placeholder="JSON or text"></div>').join('')+'</div>':'<p class=empty>No external inputs.</p>'}
function setActive(name){document.querySelectorAll('.item').forEach(x=>x.classList.toggle('active',x.dataset.name===name))}
function show(entry,auto=false){setActive(entry.name);let h='<span class=badge>'+entry.kind+'</span><h2>'+esc(entry.name)+'</h2>';
if(entry.kind==='template'){h+='<p><b>Outputs:</b> '+entry.outputs.map(x=>'<code>'+esc(x)+'</code>').join(' ')+'</p>'+inputs(entry)+'<div class=controls><div class=field><label>Seed</label><input id=seed value="inspect"></div><button class=primary id=generateButton>Generate + trace</button><div class=field><label>Samples</label><input id=count type=number min=1 value=100></div><button id=sampleButton>Sample distribution</button></div><details><summary>Dependencies ('+entry.dependencies.length+')</summary><pre>'+esc(JSON.stringify(entry.dependencies,null,2))+'</pre></details><div id=result></div>'}
else h+='<p>Discriminator: <code>'+esc(entry.discriminator)+'</code></p><div class=card><table><tr><th>Group</th><th>Rows</th></tr>'+entry.groups.map(g=>'<tr><td>'+esc(g.name)+'</td><td>'+g.rows+'</td></tr>').join('')+'</table></div><p>Used by: '+(entry.usedBy.map(esc).join(', ')||'nothing')+'</p>';
view.innerHTML=h;if(entry.kind==='template'){document.querySelector('#generateButton').onclick=()=>generate(entry.name);document.querySelector('#sampleButton').onclick=()=>sample(entry.name);if(auto)generate(entry.name)}}
async function generate(type){const result=document.querySelector('#result');result.innerHTML='<p class=empty>Generating…</p>';try{const x=await request('/api/generate',{type,seed:document.querySelector('#seed').value,inputs:values()});result.innerHTML='<h3>Output</h3><pre>'+esc(JSON.stringify(x.output,null,2))+'</pre><details open><summary>Decision path</summary><pre>'+esc(x.prettyTrace)+'</pre></details>'}catch(e){result.innerHTML='<div class="card bad">'+esc(e.message)+'</div>'}}
async function sample(type){const result=document.querySelector('#result');result.innerHTML='<p class=empty>Sampling…</p>';try{const x=await request('/api/sample',{type,seed:document.querySelector('#seed').value,count:Number(document.querySelector('#count').value),inputs:values()});result.innerHTML='<h3>Distributions</h3><pre>'+esc(JSON.stringify(x.distributions,null,2))+'</pre>'}catch(e){result.innerHTML='<div class="card bad">'+esc(e.message)+'</div>'}}
function markWarnings(audit){const count=audit.templates.filter(x=>!x.ok).length+catalog.issues.filter(x=>x.severity==='error').length;document.querySelector('#warningsLink').textContent='Warnings'+(count?' ('+count+')':'')}
function explorer(){document.querySelector('#explorerLink').classList.add('active');const all=[...catalog.templates,...catalog.tables];sidebar.innerHTML='<input class=search id=search placeholder="Filter templates and tables"><div id=items></div>';const draw=()=>{const q=document.querySelector('#search').value.toLowerCase(),visible=all.filter(x=>x.name.toLowerCase().includes(q));document.querySelector('#items').innerHTML=['template','table'].map(kind=>'<div class=section-label>'+kind+'s</div>'+visible.filter(x=>x.kind===kind).map(x=>'<button class=item data-name="'+esc(x.name)+'"><span class=kind>'+kind+'</span>'+esc(x.name)+'</button>').join('')).join('');document.querySelectorAll('.item').forEach(button=>button.onclick=()=>show(all.find(x=>x.name===button.dataset.name)))};document.querySelector('#search').oninput=draw;draw();if(catalog.templates[0])show(catalog.templates[0],true);json('/api/audit').then(markWarnings)}
async function warnings(){document.querySelector('#warningsLink').classList.add('active');sidebar.innerHTML='<div class=section-label>Checks</div><p>Static references and one deterministic isolated run per template.</p>';view.innerHTML='<h2>Warnings</h2><p class=empty>Running isolation audit…</p>';try{const audit=await json('/api/audit');markWarnings(audit);const failed=audit.templates.filter(x=>!x.ok),issues=catalog.issues;view.innerHTML='<h2>Warnings</h2><p><span class="badge '+(failed.length?'bad':'good')+'">'+failed.length+' isolation failures</span> <span class=badge>'+issues.length+' static findings</span></p><h3>Isolation audit</h3>'+(failed.length?failed.map(x=>'<div class="card issue error"><b>'+esc(x.template)+'</b><p>'+esc(x.error)+'</p><code>'+esc(x.seed)+'</code></div>').join(''):'<div class="card good">Every template generated successfully in isolation.</div>')+'<h3>Static findings</h3>'+(issues.length?issues.map(x=>'<div class="card issue '+esc(x.severity)+'"><b>'+esc(x.code)+'</b><p>'+esc(x.message)+'</p></div>').join(''):'<div class="card good">No static findings.</div>')}catch(e){view.innerHTML='<h2>Warnings</h2><div class="card bad">'+esc(e.message)+'</div>'}}
route==='warnings'?warnings():explorer();
</script></body></html>`;

const response = (payload: unknown, status = 200): Response => Response.json(payload, { status });
const renderPage = (catalog: ReturnType<typeof catalogProject>, route: 'explorer' | 'warnings'): string => {
  const summary = `${catalog.templates.length} templates · ${catalog.tables.length} tables`;
  const embedded = JSON.stringify(catalog).replace(/</g, '\\u003c');
  return page.replace('__SUMMARY__', summary).replace('__CATALOG__', embedded).replace('__ROUTE__', route);
};

type BrowserRequest = { type?: string; seed?: string; count?: number; inputs?: Record<string, DeemValue> };
export const createInspectorHandler = (
  baseOptions: RunCliOptions = {},
) => async (request: Request): Promise<Response> => {
  const url = new URL(request.url);
  try {
    if (url.pathname === '/' || url.pathname === '/warnings') {
      return new Response(renderPage(catalogProject(baseOptions), url.pathname === '/warnings' ? 'warnings' : 'explorer'),
        { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }
    if (url.pathname === '/api/catalog') { return response(catalogProject(baseOptions)); }
    if (url.pathname === '/api/audit') { return response(auditProject(baseOptions)); }
    const body = request.method === 'POST' ? await request.json() as BrowserRequest : {};
    const type = body.type ?? url.searchParams.get('type') ?? baseOptions.type;
    const seed = body.seed ?? url.searchParams.get('seed') ?? baseOptions.seed ?? 'inspect';
    const inputs = body.inputs;
    if (url.pathname === '/api/generate') {
      const generated = runGeneration({ ...baseOptions, type, seed, inputs, count: 1, trace: true });
      return response({ ...generated, prettyTrace: formatTracePretty(generated.trace) });
    }
    if (url.pathname === '/api/sample') {
      const samples = body.count ?? Number.parseInt(url.searchParams.get('count') ?? '100', 10);
      const result = sampleProject({ ...baseOptions, type, seed, inputs, samples });
      return response({ seed: result.seed, samples: result.samples, distributions: result.distributions });
    }
    return response({ error: 'Not found' }, 404);
  } catch (error) { return response({ error: error instanceof Error ? error.message : String(error) }, 400); }
};

export const startInspector = (options: RunCliOptions & { port?: number; hostname?: string } = {}) => {
  return Bun.serve({ port: options.port ?? 3210, hostname: options.hostname ?? '127.0.0.1',
    fetch: createInspectorHandler(options) });
};
