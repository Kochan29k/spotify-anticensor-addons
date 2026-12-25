'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFile}=require('node:child_process');
const {atomic,hash}=require('./store.cjs');
function command(program,args,cwd,step) {
  const env={...process.env};
  // Windows PowerShell must discover its own modules when launched from pwsh via Node.
  if(program==='powershell.exe')for(const key of Object.keys(env))if(key.toLowerCase()==='psmodulepath')delete env[key];
  return new Promise((resolve,reject)=>execFile(program,args,{cwd,env,windowsHide:true,timeout:180000,maxBuffer:8*1024*1024},
    error=>error?reject(Error('Не выполнен этап «'+step+'». Проверьте окружение и соединение.')):resolve()));
}
const files=['tools/refresh.ps1','tools/rebuild.ps1','tools/index-runtime.js','tools/index-updater.js',
  'tools/playback.js','tools/panel.js','tools/scanner/engine.js','tools/scanner/review/names.js',
  'extensions/AntiCensorScanner.js','extensions/AntiCensorBadges.js','extensions/AntiCensorIntegration.js',
  'tools/install.ps1','install.bat','tests/release.test.cjs','data/merged.json','data/index.json'];
async function build(root,stage,next) {
  function signature(){
    return hash(files.map(name=>hash(fs.readFileSync(path.join(root,name)))).join(''));
  }
  const key=signature();
  for(const name of files){
    const dest=path.join(stage,name);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.copyFileSync(path.join(root,name),dest);
  }
  fs.writeFileSync(path.join(stage,'data/spotify-matches.json'),next);
  await command('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File','tools/refresh.ps1','-NoInstall','-UseExistingIndex'],stage,'Сборка');
  await command(process.execPath,['--test','tests/release.test.cjs'],stage,'Тесты сборки');
  return {data:fs.readFileSync(path.join(stage,'extensions/AntiCensor.js')),unchanged:()=>signature()===key};
}
function installer(root){
  const cli=path.join(process.env.LOCALAPPDATA,'spicetify/spicetify.exe');
  const project=path.join(root,'extensions/AntiCensor.js');
  const installed=path.join(path.dirname(cli),'Extensions/AntiCensor.js');
  const live=path.join(process.env.APPDATA,'Spotify/Apps/xpui/extensions/AntiCensor.js');
  const apply=()=>command(cli,['--bypass-admin','apply'],root,'Применение Spicetify');
  return async(folder,next)=>{
    const targets=[project,installed];
    const old=targets.map(f=>fs.readFileSync(f));
    old.forEach((data,i)=>fs.writeFileSync(path.join(folder,['project.js','installed.js'][i]),data,{flush:true}));
    const staged=await build(root,path.join(folder,'stage'),next);
    const same=(f,b)=>hash(fs.readFileSync(f))===hash(b);
    if(!staged.unchanged()||!targets.every((f,i)=>same(f,old[i])))throw Error('Исходники или сборка изменились. Повторите проверку.');
    let written=0;
    return {
      async apply(){
        for(const file of targets){atomic(file,staged.data);written++;}
        await apply();
        if(![...targets,live].every(f=>same(f,staged.data)))throw Error('Сборки различаются');
      },
      async rollback(){
        const restart=written===2;
        for(let i=0;i<written;i++){
          if(!same(targets[i],staged.data))throw Error('Бандл изменён');
          atomic(targets[i],old[i]);
        }
        if(restart)await apply();
      }
    };
  };
}
module.exports={installer,build};
