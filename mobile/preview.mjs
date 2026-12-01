import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {createReadStream,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {Readable} from 'node:stream';

const root=resolve('dist');
const upstreamUrl=new URL(process.env.FRESHNEST_PREVIEW_API||'http://127.0.0.1:4000');
const local=upstreamUrl.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(upstreamUrl.hostname);
const remote=process.env.FRESHNEST_PREVIEW_ALLOW_REMOTE==='true'&&upstreamUrl.origin==='https://freshnest-api.onrender.com';
if((!local&&!remote)||upstreamUrl.username||upstreamUrl.password||upstreamUrl.pathname!=='/'||upstreamUrl.search||upstreamUrl.hash)throw Error('Preview requires a loopback API or explicit opt-in to the FreshNest HTTPS API.');
const upstream=upstreamUrl.origin;
const port=Number(process.env.FRESHNEST_PREVIEW_PORT||8087);
const origin='http://127.0.0.1:'+port;
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json','.ico':'image/x-icon','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.css':'text/css'};
const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,origin);
    if(url.pathname.startsWith('/api/')){
      if(req.headers.origin&&req.headers.origin!==origin){res.writeHead(403).end();return;}
      const headers={Accept:'application/json'};
      for(const key of ['authorization','content-type','idempotency-key','cookie','x-freshnest-client'])if(req.headers[key])headers[key]=req.headers[key];
      if(headers['x-freshnest-client']==='browser')headers.origin=origin;
      const options={method:req.method,headers,redirect:'error',signal:AbortSignal.timeout(30000)};
      if(!['GET','HEAD'].includes(req.method)){options.body=req;options.duplex='half';}
      const upstreamResponse=await fetch(upstream+url.pathname+url.search,options);
      const cookies=upstreamResponse.headers.getSetCookie();
      res.writeHead(upstreamResponse.status,{'Content-Type':upstreamResponse.headers.get('content-type')||'application/json','Cache-Control':'no-store',...(cookies.length?{'Set-Cookie':cookies}:{})});
      if(upstreamResponse.body)Readable.fromWeb(upstreamResponse.body).pipe(res);else res.end();
      return;
    }
    const path=resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
    if(!path.startsWith(root+sep)||!statSync(path).isFile()){res.writeHead(404).end();return;}
    res.writeHead(200,{'Content-Type':types[extname(path)]||'application/octet-stream','X-Content-Type-Options':'nosniff'});
    const file=createReadStream(path);
    file.on('error',()=>res.destroy());
    file.pipe(res);
  }catch(e){if(!res.headersSent)res.writeHead(e.code==='ENOENT'?404:502,{'Content-Type':'application/json'});res.end(JSON.stringify({error:e.code==='ENOENT'?'File not found.':'Preview could not reach FreshNest.'}));}
});
server.listen(port,'127.0.0.1',()=>{
  console.log('FreshNest preview '+origin);
  if(process.argv.includes('--open')&&process.platform==='win32'){
    const browser=spawn('explorer.exe',[origin],{stdio:'ignore',windowsHide:true});
    browser.on('error',()=>console.log('Open '+origin+' in your browser.'));
  }
});
