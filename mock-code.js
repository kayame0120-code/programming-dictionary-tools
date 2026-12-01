// 使い方: node mock-code.js <モックのHTML> <例え話の文> <値のJSON> <書き出すフォルダ>
// モックに例え話の文を貼り、値を入れて、作業の地図が出すコードを、ファイルごとに書き出す
const http=require('http'),fs=require('fs'),path=require('path');
let pw;try{pw=require('playwright')}catch(e){pw=require('/opt/npm-tools/node_modules/playwright')}
const [MOCK,TEXT,VALS,OUT]=process.argv.slice(2);
const vals=JSON.parse(fs.readFileSync(path.resolve(VALS),'utf8'));
(async()=>{
 const html=fs.readFileSync(path.resolve(MOCK));
 const srv=http.createServer((q,r)=>{r.setHeader('content-type','text/html; charset=utf-8');r.end(html)});
 await new Promise(ok=>srv.listen(0,ok));
 const exe=['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>fs.existsSync(p));
 const br=await pw.chromium.launch({...(exe?{executablePath:exe}:{}),args:['--no-sandbox']});
 const page=await br.newPage();
 await page.goto(`http://localhost:${srv.address().port}/`);
 await page.waitForFunction(()=>typeof runFeat==='function'&&typeof DICT==='object',null,{timeout:30000});
 const r=await page.evaluate(([text,vals])=>{
  ans=JSON.parse(JSON.stringify(vals));ovr={};saveVals();setTab('feat');inp.value=text;picked=null;runFeat(text);
  const works=[...out.querySelectorAll('.vstep')].flatMap(v=>[...v.querySelectorAll('.wk')].flatMap(w=>{const head=w.querySelector('.fileh-n');
   return [...w.querySelectorAll('.codeb')].map(b=>{let n=b.nextElementSibling;while(n&&!n.matches('.codeb,p.cmd-d.wh'))n=n.nextElementSibling;
    const p=head||(n&&n.matches('p.cmd-d.wh')?n.querySelector('code'):null);
    return {step:(v.querySelector('.sh')||{}).textContent||'',kind:(w.querySelector('.wkk')||{}).textContent||'',path:p?p.textContent:'',code:b.querySelector('pre').textContent}})}));
  return {picked:[...(picked||[])],works,asked:(DICT.questions||[]).map(q=>({key:q.key,text:q.text,type:q.type||'text',if:q.if||'',default:q.default||'',...(q.choices?{choices:q.choices.map(c=>c.v+'＝'+c.label)}:{}),...(q.cols?{cols:q.cols.map(c=>c.key+'＝'+c.label+(c.options?'（'+c.options.map(o=>o.v).join('｜')+'）':''))}:{})}))}},[TEXT,vals]);
 await br.close();srv.close();
 if(!r.picked.length){console.error('例文が選ばれない。文を確かめる');process.exit(2)}
 fs.rmSync(OUT,{recursive:true,force:true});fs.mkdirSync(OUT,{recursive:true});
 const seen={},list=[],parts=[];
 r.works.filter(w=>w.path&&w.code&&!/sanitize/.test(w.path)).forEach(w=>{
  const whole=/全部|新しい|CSS/.test(w.kind);
  if(whole){const f=w.path.replace(/（[^）]*）/g,'x');seen[f]=w.code;if(!list.includes(f))list.push(f)}
  else parts.push(w.path)});
 r.works.filter(w=>w.path&&w.code&&!/sanitize/.test(w.path)&&!/全部|新しい|CSS/.test(w.kind)).forEach((w,i)=>{const f=`一部/${i+1}-${w.path.replace(/（[^）]*）/g,'x').replace(/\//g,'_')}`;seen[f]=w.code;list.push(f)});
 const empty=[];
 list.forEach(f=>{const p=path.join(OUT,f);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,seen[f].replace(/\s+$/,'')+'\n');
  seen[f].split('\n').forEach(l=>{if(/（[^）]+）/.test(l)&&!/[ぁ-んァ-ヶ一-龥]/.test(l.replace(/（[^）]+）/g,'')))empty.push(`${f}｜${l.trim()}`)})});
 fs.writeFileSync(path.join(OUT,'files.txt'),list.join('\n')+'\n');
 fs.writeFileSync(path.join(OUT,'empty.txt'),empty.join('\n')+(empty.length?'\n':''));
 fs.writeFileSync(path.join(OUT,'questions.json'),JSON.stringify(r.asked.filter(q=>typeof q.if!=='string'||!q.if||q.if.split('|').some(i=>r.picked.includes(i))),null,1));
 console.log(`モックの形：例文 ${r.picked.join('・')}／読む物 ${list.length}本（files.txt）／うち、ファイルの一部だけのコード ${parts.length}個（一部/）／値が入っていない行 ${empty.length}（empty.txt）／このアプリで聞かれる値 ${JSON.parse(fs.readFileSync(path.join(OUT,'questions.json'))).length}個（questions.json）`);
})().catch(e=>{console.error('モックからコードを取り出せない：'+e.message);process.exit(2)});
