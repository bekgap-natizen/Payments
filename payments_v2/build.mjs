import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const here=path.dirname(fileURLToPath(import.meta.url));
const root=path.dirname(here);
const dest=path.join(here,'dist');
fs.mkdirSync(dest,{recursive:true});
for(const dir of ['core','export']){
 const base=path.join(root,'src',dir);
 const code=fs.readdirSync(base).filter(x=>/^\d\d-.*\.js$/.test(x)).sort().map(f=>fs.readFileSync(path.join(base,f),'utf8')).join('\n\n');
 fs.writeFileSync(path.join(dest,dir+'.js'),code);
}
fs.copyFileSync(path.join(root,'assets','volmax-mark.png'),path.join(dest,'volmax-mark.png'));
for(const f of fs.readdirSync(path.join(here,'web'))){
 let text=fs.readFileSync(path.join(here,'web',f),'utf8');
 if(f==='index.html'&&!process.argv.includes('--demo'))text=text.replace('data-storage="demo"','data-storage="server"');
 fs.writeFileSync(path.join(dest,f),text);
}
