// One local scan. The generated extension is staged in ignored results/.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const [id, count] = process.argv.slice(2);
if (!/^[A-Za-z0-9]{22}$/.test(id || '')) throw Error('Pass the 22-character playlist ID');
const expected = Number(count || 0);
if (!Number.isSafeInteger(expected) || expected<0) throw Error('Invalid expected track count');
const dir = path.join(__dirname, 'results');
fs.mkdirSync(dir, {recursive:true});
const route = '/' + randomUUID();
const server = http.createServer((req,res) => {
  const origin = req.headers.origin;
  if (req.url !== route || !['https://xpui.app.spotify.com','https://xpui.app.spotify.com:443'].includes(origin)) {
    console.log('Ignored request',req.method, origin === 'null' ? 'null' : 'unrecognized');
    res.writeHead(403).end(); return;
  }
  res.setHeader('Access-Control-Allow-Origin',origin);
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods','POST');
    res.setHeader('Access-Control-Allow-Private-Network','true');
    res.writeHead(204).end(); return;
  }
  if (req.method !== 'POST') return res.writeHead(405).end();
  let body = '';
  req.setEncoding('utf8');
  req.on('data',p => {body += p; if (body.length > 18000000) req.destroy();});
  req.on('end',() => {
    try {
      const data = JSON.parse(body);
      if (data.error) console.log('Scan failed', data.name, data.status);
      else {
        if (data.playlist_id !== id || data.format !== 'anticensor-scanner-v1' ||
            !Array.isArray(data.rows) || !data.rows.length) throw Error('No playlist rows');
        const dest = path.join(dir, id + '-' + Date.now() + '.json');
        fs.writeFileSync(dest,body,{flag:'wx'});
        console.log('Saved',path.basename(dest),data.rows.length,'IDs',data.rows.filter(t=>t.spotify_id).length,
          'Unplayable',data.rows.filter(t=>t.playable===false).length,data.pages,data.sample_keys);
      }
      res.writeHead(204).end();
      server.close();
    } catch(e) { console.error(e.message); res.writeHead(400).end(); }
  });
});
server.listen(0,'127.0.0.1',() => {
  const endpoint = 'http://127.0.0.1:' + server.address().port + route;
  const src = fs.readFileSync(path.join(__dirname,'../../extensions/AntiCensorScanner.js'),'utf8');
  const job = JSON.stringify({id, expected, endpoint});
  fs.writeFileSync(path.join(dir,'AntiCensorScanner.js'),src.replace('null; // LOCAL_JOB',job+';'));
  console.log('Ready for a single playlist on loopback');
});
setTimeout(()=>server.close(),240000).unref();
