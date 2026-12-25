'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {store,hash,atomic}=require('./store.cjs');
const {installer}=require('./install.cjs');
const PORT=47833, spotify='https://xpui.app.spotify.com';
const assets=new Set(['index.html','app.js','styles.css','collection.js','collection-ui.js','scanner-names.js',
  'scanner-engine.js','scanner-bridge.js','author.js']);
const secret=()=>crypto.randomBytes(32).toString('hex');
function issue(home,role){
  fs.mkdirSync(home,{recursive:true});
  const other=path.join(home,role==='review'?'spotify.pin':'review.pin');
  const previous=fs.existsSync(other)?JSON.parse(fs.readFileSync(other)).key:null;
  let pin;
  do{pin=String(crypto.randomInt(10000)).padStart(4,'0');}while(hash(pin)===previous);
  atomic(path.join(home,role+'.pin'),Buffer.from(JSON.stringify({key:hash(pin),until:Date.now()+300000})));
  return pin;
}
function create(storage,home,review,queue){
  const sessions=new Map(), attempts=new Map();
  const peers=()=>[...sessions.values()].some(s=>s.role==='spotify'&&Date.now()-s.last<35000);
  let touched=Date.now();
  const server=http.createServer(async(req,res)=>{
    const host='127.0.0.1:'+server.address().port,origin=req.headers.origin,route=req.url;
    const role=origin==='http://'+host?'review':origin===spotify?'spotify':null;
    const send=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj));};
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"frame-ancestors 'none'; base-uri 'none'; object-src 'none'; script-src 'self'");
    if(req.headers.host!==host)return send(403,{});
    if(req.method==='GET'){
      const file=route==='/'?'index.html':route.slice(1);
      if(!assets.has(file))return send(404,{});
      try{
        const data=fs.readFileSync(path.join(review,file));
        res.writeHead(200,{'Content-Type':(file.endsWith('js')?'text/javascript':file.endsWith('css')?'text/css':'text/html')+'; charset=utf-8'});
        return res.end(data);
      }catch{return send(404,{});}
    }
    if(!role)return send(403,{});
    res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Vary','Origin');
    if(req.method==='OPTIONS'){
      res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods','POST');
      res.setHeader('Access-Control-Allow-Private-Network','true');
      res.writeHead(204);return res.end();
    }
    if(req.method!=='POST'||req.headers['content-type']!=='application/json')return send(403,{});
    const limit=['/review','/candidates'].includes(route)?16*1024*1024:32768;
    try{
      let size=0;const parts=[];
      for await(const part of req){size+=part.length;if(size>limit)return send(413,{error:'Превышен размер запроса'});parts.push(part);}
      let body;
      try{body=JSON.parse(Buffer.concat(parts).toString());}catch{return send(400,{});}
      const now=Date.now();
      for(const [key,s] of sessions)if(s.expires<=now)sessions.delete(key);
      if(route==='/pair'){
        const f=path.join(home,role+'.pin');
        let record;
        try{record=JSON.parse(fs.readFileSync(f));}catch{}
        if(!record||record.until<=now)return send(401,{error:'Получите новый PIN через AntiCensor-Review.cmd.'});
        if(typeof body?.pin!=='string'||!/^\d{4}$/.test(body.pin)||record.key!==hash(body.pin)){
          const last=attempts.get(role);
          const count=last?.key===record.key&&last.until===record.until?last.count+1:1;
          attempts.set(role,{key:record.key,until:record.until,count});
          if(count>=5){
            fs.unlinkSync(f);
            return send(429,{error:'Пять ошибок. Запустите AntiCensor-Review.cmd для нового PIN.'});
          }
          return send(401,{error:'Неверный PIN. Осталось попыток — '+(5-count)});
        }
        fs.unlinkSync(f);
        for(const [key,s] of sessions)if(s.role===role)sessions.delete(key);
        attempts.delete(role);
        const token=secret(),expires=now+2*3600000;
        sessions.set(token,{role,expires,last:now});
        touched=now;
        return send(200,{token,expires});
      }
      const token=req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
      if(!token||sessions.get(token)?.role!==role)return send(401,{error:'Подключитесь заново по PIN'});
      sessions.get(token).last=now;
      touched=now;
      if(route==='/disconnect'){sessions.delete(token);return send(200,{});}
      if(storage.busy)return send(409,{error:'Сборка уже выполняется. Повторите позднее.'});
      if(queue&&route==='/candidates'){
        const added=queue.ingest(storage.read(),body.rows,role==='spotify'?'scanner':'review',body.tracks);
        return send(200,{added,seq:queue.revision()});
      }
      if(queue&&route==='/reject'&&role==='spotify'){
        queue.reject(storage.read(),body);
        return send(200,{seq:queue.revision()});
      }
      if(queue&&route==='/progress'&&role==='review'){
        queue.progress(storage.read(),body,role);
        return send(200,{seq:queue.revision()});
      }
      if(route==='/catalog'||route==='/updates'){
        const db=storage.read(),{revision,index,rules}=db;
        if(role==='spotify')return send(200,{revision,count:rules.length,
          ...(route==='/updates'&&body.revision!==revision?{rules:rules.map(r=>({...r,url:db.sources.get(r.yandex_id).url}))}:{})});
        if(queue&&route==='/updates')queue.refresh(db);
        if(queue&&route==='/updates'&&body.revision===revision&&body.seq===queue.revision())
          return send(200,{unchanged:true,spotify:peers()});
        return send(200,{revision,index,rules,spotify:peers(),feed:queue?.sync(db)});
      }
      if(route==='/review'&&role==='review'||route==='/single'&&role==='spotify'||route==='/install'&&role==='spotify')
        return send(200,await storage.commit(body,route.slice(1)));
      return send(403,{});
    }catch(e){
      return send(409,{error:e.code||e instanceof TypeError?'Проверьте формат данных, права и доступ к файлам.':e.message});
    }
  });
  server.requestTimeout=20000;
  const idle=setInterval(()=>{if(!storage.busy&&Date.now()-touched>3*3600000)server.close();},60000);
  idle.unref();server.on('close',()=>clearInterval(idle));
  return server;
}
if(require.main===module){
  const root=path.resolve(__dirname,'../..');
  const home=path.join(process.env.LOCALAPPDATA,'AntiCensorAuthor');
  if(process.argv[2]==='--serve'){
    const queue=require('./queue.cjs').openQueue(home,root);
    const server=create(store(root,home,installer(root)),home,path.resolve(root,'../SpotifyTrackReview'),queue);
    server.on('close',()=>queue.close());
    server.listen(PORT,'127.0.0.1');
  }else if(process.argv[2]==='--pin'){
    console.log('Track Review PIN   '+issue(home,'review'));
    console.log('Spotify PIN        '+issue(home,'spotify'));
  }
}
module.exports={create,issue,spotify};
