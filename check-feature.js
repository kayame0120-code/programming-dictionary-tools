// 使い方: node check-feature.js <システムのフォルダ> <dictのフォルダ（束を足した物）> <アプリのフォルダ> feature.json [束を足す前のdictのフォルダ]
// feature.json = { "vals": {アプリの値}, "ovr": {（省ける）名前の決まり方で決まる値の代わりに入れる値}, "files": [本人が手を入れたファイル], "texts": [ { "text": "貼る例え話の文", "app": "（省ける）その機能まで作った時点のアプリのフォルダ" } ] }
// check-feat-tr.txt の行：「コード → 訳」・「［項目］項目の訳」・「［部品］部品のコード → 部品の意味」（地図のコードを翻訳に貼り直した時の画面と同じ物）
const http=require('http'),fs=require('fs'),path=require('path');
const OUTS=['check-feat.txt','check-feat-tr.txt','check-feat-diff.txt','check-feat-broken.txt','check-feat-result.json'];
OUTS.forEach(f=>{if(fs.existsSync(f))fs.unlinkSync(f)});
const START=new Date().toISOString();
let pw;try{pw=require('playwright')}catch(e){pw=require('/opt/npm-tools/node_modules/playwright')}
const [SYS,DICTDIR,APP,CONF,BEFORE]=process.argv.slice(2).map(p=>path.resolve(p));
const conf=JSON.parse(fs.readFileSync(CONF,'utf8'));
if(!(conf.texts||[]).length){console.error('feature.json の texts に、貼る例え話の文が1つも無い');process.exit(2)}
const mime=p=>p.endsWith('.js')?'text/javascript':p.endsWith('.json')?'application/json':p.endsWith('.css')?'text/css':'text/html';
// 値を入れていない時に、名前の抜けたコードが出ていないか（物差しの0章の形）
const BAD=[/(?<![\w-])__(?![\w-])/,/create__/,/add__/,/_to_(\s|$|\.|')/,/'\/\//,/"\/\//,/\('\./,/'_id'/,/class (Request|Controller|Seeder|Factory) extends/,/\[Controller::class/,/-m ""/,/feature\/(\s|$|")/];
// 崩れの形：地図の日本語の文（対応表・手順の見出し・コマンドの説明・確かめる手順・質問）に当てる。当たった行は、AI が読んで崩れかどうかを決める
const BROKEN=[
 ['動詞のすぐ後ろに「を」が来る',/(?<![近多遠早遅0-9０-９一二三四五六七八九十])[うくぐすつぬぶむる]を/],
 ['空白が2つ続く',/[ 　]{2,}/],
 ['「の」の後ろで文が切れる',/の[ 　]*$|の[ 　]+[をにがはへ、。]/],
 ['数字の無い「文字まで」',/(^|[^0-9０-９ 　])[ 　]*文字まで/],
 ['文のつなぎ目に「。」が無い',/[るたいす][A-Z]/],
 ['見出しだけで中身が空',/^【[^】]*】[ 　]*$/],
 ['日本語の字と字の間に空白がある',/[ぁ-んァ-ヶ一-龥ー][ 　]+[ぁ-んァ-ヶ一-龥ー]/],
 ['言い換えが無く、名前のまま出た',/「([^」（）]+)」（\1）/],
 ['コードの名前のすぐ後ろに「を・が・に・へ」が来る',/[A-Za-z0-9_-][をがにへ]/]
];
// 別の行に出る文（画面で改行される所）は「 ⏎ 」で区切ってあるので、区切りごとに当てる。最後の形だけは、「」の中（コードから入った文言）を除いてから当てる
const PART=BROKEN[BROKEN.length-1][1];
const hitRe=(re,s)=>String(s).split(/\n| ⏎ /).some(p=>re.test(re===PART?p.replace(/「[^」]*」/g,''):p));
// 束の記録にある「崩れでないと決めた行」。作業フォルダの not-broken.txt に、check-broken.txt の行の形のまま1行ずつ書く。同じ行は数から外す
const NOTB=new Set(fs.existsSync('not-broken.txt')?fs.readFileSync('not-broken.txt','utf8').split('\n').map(s=>s.trim()).filter(Boolean):[]);
const walk=(d,b='')=>fs.existsSync(d)?fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?(/^(vendor|node_modules|storage|\.git)$/.test(e.name)?[]:walk(path.join(d,e.name),b+e.name+'/')):[b+e.name]):[];
const find=(app,p)=>{if(fs.existsSync(path.join(app,p)))return p;if(!/（.+?）/.test(p))return null;
 const re=new RegExp('^'+p.split(/（.+?）/).map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('.+')+'$');return walk(app).find(f=>re.test(f))||null};
const norm=s=>s.split('\n').map(l=>l.trim()).filter(l=>l&&!/^(\/\/|\/\*|\*|<!--|\{\{--)/.test(l));
async function run(dictDir){
 const srv=http.createServer((q,r)=>{let u=decodeURIComponent(q.url.split('?')[0]);
  const p=u.startsWith('/dict/')?path.join(dictDir,u.slice(6)):path.join(SYS,u);
  fs.readFile(p,(e,b)=>{if(e){r.statusCode=404;r.end();return}r.setHeader('content-type',mime(p));r.end(b)})});
 await new Promise(ok=>srv.listen(0,ok));
 const exe=['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>fs.existsSync(p));
 const br=await pw.chromium.launch({...(exe?{executablePath:exe}:{}),args:['--no-sandbox']});
 const page=await br.newPage();const logs=[];page.on('pageerror',e=>logs.push(e.message));
 await page.goto(`http://localhost:${srv.address().port}/index.html`);
 await page.waitForFunction(()=>window.__ready,null,{timeout:30000});
 // 辞書が足りなくてシステムが動き始めていない時は、帯の文を全部出して止まる（スクリプトの故障と取り違えないため）
 const dead=await page.evaluate(()=>typeof DICT==='undefined'?[...((typeof DICT_LOAD==='object'&&DICT_LOAD.errs)||[]),...((typeof DICT_LOAD==='object'&&DICT_LOAD.refs)||[])].map(e=>e.text||JSON.stringify(e)):null);
 if(dead){await br.close();srv.close();const er=new Error('辞書が足りず、システムが動き始めていない');er.bands=dead;throw er}
 const load=await page.evaluate(()=>({errs:DICT_LOAD.errs,refs:DICT_LOAD.refs,steps:(DICT.steps||[]).map(s=>s.id),ex:(DICT.examples||[]).map(e=>e.id),exText:(DICT.examples||[]).map(e=>e.text)}));
 // 1つの文ごとに画面を開き直す（前の文で入った値を持ち越さないため）
 const feat=async(text,vals,ov)=>{await page.evaluate(()=>{try{localStorage.clear();sessionStorage.clear()}catch(e){}});await page.reload();await page.waitForFunction(()=>window.__ready,null,{timeout:30000});return page.evaluate(([text,vals,ov])=>{
  ans=JSON.parse(JSON.stringify(vals||{}));ovr={};Object.entries(ov||{}).forEach(([k,v])=>{ans[k]=v;ovr[k]=1});saveVals();setTab('feat');inp.value=text;picked=null;runFeat(text);
  const back=v=>{try{const m=detectCode(v);if(m.startsWith('f:'))return forwardFile(F(m.slice(2)),v).unknown;if(m==='method')return forwardMethod(v).unknown;if(m==='line')return forwardLines(v).unknown;return []}catch(e){return ['止まった：'+e.message]}};
  // 地図のコードを翻訳に貼り直した時に出る訳の文（コード → 訳）
  // 項目の訳（［項目］）と部品の意味（［部品］）も、翻訳の画面（js/app.js の fieldTr・linesView・trHtml・lineView）と同じ決まりで拾う
  const trOf=v=>{try{const m=detectCode(v);const s=x=>(x.code||'')+' → '+(x.tr||'');const ok=x=>!x.miss&&!x.tool;const trs=[];
    const P=p=>`［部品］${p.code} → ${p.meaning}`;
    const uniq=a=>a.filter((p,i)=>a.findIndex(q=>q.id===p.id&&q.code===p.code)===i);
    const ptsOf=(x,lang)=>{if(x.els||!x.tag)return [];const sh=x.orig||x.code;
     return x.tag.lang&&x.tag.lang!==lang?uniq([...partsOf(sh,x.tag.lang,'file'),...partsOf(sh,lang,'file')]):partsOf(sh,lang,'file')};
    const strip=h=>{const d=document.createElement('div');d.innerHTML=h;d.querySelectorAll('.alt').forEach(a=>a.before(' ⏎ '));return [...d.querySelectorAll('li')].map(l=>l.textContent.trim())};
    if(m.startsWith('f:')){const f=F(m.slice(2));const r=forwardFile(f,v);renderFile(f,r.vals,r.secs,trs);
     let fields=[];if(!f.lines_only)fields=strip('<ul>'+fieldTr(f,r.vals,r.fieldVia)+'</ul>');
     else{const d=document.createElement('div');d.innerHTML=linesView(f,r);const ul=d.querySelector('ul.trl.ft');fields=ul?strip(ul.outerHTML):[]}
     return [...fields.map(x=>'［項目］'+x),...trs.filter(ok).flatMap(x=>[s(x),...ptsOf(x,f.lang).map(P)])]}
    if(m==='line'||m==='method'){const r=forwardLines(v);renderSec(r.nodes,'',trs,0);const rows=trs.filter(ok);
     if(m==='method')return rows.map(s);
     const tail=uniq(rows.filter(x=>x.depth===0).flatMap(x=>partsOf(x.orig||x.code,r.lang,'line')));
     return [...rows.flatMap(x=>[s(x),...(x.depth>0?ptsOf(x,r.lang).map(P):[])]),...tail.map(P)]}
    return []}catch(e){return []}};
  const steps=[...out.querySelectorAll('.vstep')].map(v=>({title:(v.querySelector('.sh')||{}).textContent||'',
   // 1つの作業にコードの塊が2つ以上ある時（CSS の作業が CSS を2本出す・use の行と本体など）は、塊ごとに分けて全部照らす
   works:[...v.querySelectorAll('.wk')].flatMap(w=>{const kind=(w.querySelector('.wkk')||{}).textContent||'',cmd=[...w.querySelectorAll('.cmd-c')].map(c=>c.textContent),head=w.querySelector('.fileh-n');
    const bs=[...w.querySelectorAll('.codeb')];if(!bs.length)return [{kind,path:'',code:'',cmd,unknown:[],trs:[]}];
    return bs.map(b=>{let n=b.nextElementSibling;while(n&&!n.matches('.codeb,p.cmd-d.wh'))n=n.nextElementSibling;
     const p=head||(n&&n.matches('p.cmd-d.wh')?n.querySelector('code'):null);const code=b.querySelector('pre').textContent;
     return {kind,path:p?p.textContent:'',code,cmd,unknown:back(code),trs:trOf(code)}})})}));
  // 画面で改行される所（.alt・br・p・div・li の手前）に「 ⏎ 」を入れてから、文を取る
  const txt=x=>{if(!x)return '';if(!x.querySelectorAll)return x.textContent||'';const c=x.cloneNode(true);c.querySelectorAll('.alt,br,p,div,li').forEach(a=>a.before(' ⏎ '));return c.textContent||''};
  const prose=[...[...out.querySelectorAll('td')].map(x=>['対応表',x]),...[...out.querySelectorAll('.sh')].map(x=>['手順の見出し',x]),...[...out.querySelectorAll('.cmd-d')].map(x=>['コマンドの説明',x]),...[...out.querySelectorAll('.chk-o,.chk-e li')].map(x=>['確かめる手順',x]),...[...document.querySelectorAll('#steps .q')].map(x=>['質問',x.firstChild])].map(([k,x])=>[k,txt(x).replace(/\s+$/,'').replace(/^\s+/,'').replace(/^(?:⏎ )+/,'')]).filter(([k,t])=>t);
  return {picked:[...(picked||[])],steps,prose,miss:[...out.querySelectorAll('.miss')].map(x=>x.textContent),text:out.innerText}},[text,vals,ov])};
 // アプリのファイルを、辞書で読んで今の版の書き方に直した行にする（古い版の書き方のままでは比べられないため）
 const now=code=>page.evaluate(v=>{try{const m=detectCode(v);if(!m.startsWith('f:'))return null;const f=F(m.slice(2));if(f.lines_only)return null;const r=forwardFile(f,v);return renderFile(f,r.vals,r.secs,[]).join('\n')}catch(e){return null}},code);
 return {load,feat,now,logs,close:async()=>{await br.close();srv.close()}};
}
(async()=>{
 const S=await run(DICTDIR);const res={帯:[...S.load.errs,...S.load.refs],文:[]};
 const broken=[],known=[];let T={broken:0,noPick:0,miss:0,back:0,noLook:0,bad:0,steps:0,cmp:0,onlyMap:0,onlyApp:0,noFile:0};const touched=new Set();let all='',diff='',allTr='';
 for(const t of conf.texts){
  const app=t.app?path.resolve(path.dirname(CONF),t.app):APP;
  const r0=await S.feat(t.text,{});const r=await S.feat(t.text,conf.vals||{},conf.ovr||{});
  const bad=[];r0.text.split('\n').forEach(l=>BAD.forEach(re=>{if(re.test(l)&&!/class="[^"]*__/.test(l))bad.push(l.trim().slice(0,140))}));
  [['値なし',r0.prose],['値あり',r.prose]].forEach(([v,ps])=>ps.forEach(([k,p])=>BROKEN.forEach(([名,re])=>{const l=`${名}｜${v}｜${k}｜${p}`;if(hitRe(re,p)&&!broken.includes(l)){if(NOTB.has(l)){if(!known.includes(l))known.push(l)}else broken.push(l)}})));
  let trTxt='';
  for(const st of r.steps)for(const w of st.works){if(!w.trs.length||/sanitize/.test(w.path))continue;trTxt+=`\n######## ${st.title}／${w.path||w.kind}\n`+w.trs.join('\n')+'\n';
   w.trs.forEach(x=>{const t=x.startsWith('［項目］')?(y=>y.includes(' → ')?y.slice(y.indexOf(' → ')+3):y)(x.slice(4)):x.split(' → ').slice(1).join(' → ');BROKEN.forEach(([名,re])=>{const l=`${名}｜値あり｜地図のコードの訳｜${x.replace(/\n/g,' ⏎ ')}`;if(hitRe(re,t)&&!broken.includes(l)){if(NOTB.has(l)){if(!known.includes(l))known.push(l)}else broken.push(l)}})})}
  allTr+=`\n\n################ ${t.text}\n`+trTxt;
  const noLook=[...r.text.matchAll(/CSS に入れていません：(.+)/g)].map(m=>m[1]);
  const files=[];
  for(const s of r.steps)for(const w of s.works){if(!w.code||!w.path||/sanitize/.test(w.path))continue;
   const f=find(app,w.path);if(!f){files.push({手順:s.title,作業:w.kind,ファイル:w.path,結果:'アプリにこのファイルが無い'});T.noFile++;continue}
   touched.add(f);const raw=fs.readFileSync(path.join(app,f),'utf8');const A=new Set(norm((await S.now(raw))||raw)),R=new Set(norm(raw));
   const G=norm(w.code);const whole=/全部|新しい|CSS/.test(w.kind);
   const onlyMap=G.filter(l=>!A.has(l)&&!R.has(l));const onlyApp=whole?[...A].filter(l=>!G.includes(l)):[];
   files.push({手順:s.title,作業:w.kind,ファイル:f,地図にだけある行:onlyMap,アプリにだけある行:onlyApp});T.cmp++;T.onlyMap+=onlyMap.length;T.onlyApp+=onlyApp.length}
  const back=r.steps.flatMap(s=>s.works.filter(w=>w.unknown.length).map(w=>`${s.title}／${w.path||w.kind}：${w.unknown.join(' | ')}`));
  if(!r.picked.length)T.noPick++;T.miss+=r.miss.length;T.back+=back.length;T.noLook+=noLook.length;T.bad+=bad.length;T.steps+=r.steps.length;
  res.文.push({文:t.text,選ばれた例文:r.picked,手順:r.steps.map(s=>s.title),辞書にない札:r.miss,読み戻して辞書にない行:back,見た目が決まっていないclass:noLook,値なしの時の崩れ:bad,照らした結果:files});
  all+=`\n\n################ ${t.text}（選ばれた例文：${r.picked.join('・')||'なし'}）\n`+r.text;
  diff+=`\n\n################ ${t.text}\n`+files.map(f=>`## ${f.ファイル}（${f.作業}／${f.手順}）`+(f.結果?'\n  '+f.結果:'')+(f.地図にだけある行||[]).map(l=>'\n  地図にだけ：'+l).join('')+(f.アプリにだけある行||[]).map(l=>'\n  アプリにだけ：'+l).join('')).join('\n');
 }
 const left=(conf.files||[]).filter(f=>!touched.has(f)&&!/sanitize/.test(f));
 fs.writeFileSync('check-feat.txt',all);fs.writeFileSync('check-feat-tr.txt',allTr);fs.writeFileSync('check-feat-broken.txt',broken.join('\n'));T.broken=broken.length;fs.writeFileSync('check-feat-diff.txt',diff+'\n\n################ 地図のどの手順にも出ないアプリのファイル\n'+left.join('\n'));
 console.log(`帯 ${res.帯.length} / 例文が選ばれない文 ${T.noPick} / 辞書にない札 ${T.miss} / 読み戻して辞書にない行のあるコード ${T.back} / 見た目が決まっていない class ${T.noLook} / 値なしの時の崩れ ${T.bad} / 画面の止まり ${S.logs.length} / 崩れの形に当たった文 ${broken.length}（形 ${BROKEN.length}個。check-feat-broken.txt。記録にある「崩れでない行」${known.length} は除いた）`);
 console.log(`手順 ${T.steps} / アプリと照らしたコード ${T.cmp}（地図にだけある行 ${T.onlyMap}・アプリにだけある行 ${T.onlyApp}・アプリに無いファイル ${T.noFile}） / 地図に出ないアプリのファイル ${left.length}（check-feat-diff.txt）`);
 res.帯.forEach(e=>console.log('  帯：'+JSON.stringify(e)));
 res.文.forEach(x=>{console.log(`  「${x.文}」→ 例文 ${x.選ばれた例文.join('・')||'なし'}／手順 ${x.手順.length}`);x.辞書にない札.forEach(m=>console.log('    ✗ 札：'+m));x.読み戻して辞書にない行.forEach(m=>console.log('    ✗ 読み戻し：'+m.slice(0,150)));x.値なしの時の崩れ.forEach(m=>console.log('    ✗ 崩れ：'+m))});
 Object.assign(res,{崩れの形に当たった文:broken,記録にある崩れでない行:known,画面の止まり:S.logs,地図に出ないアプリのファイル:left,数:T});
 if(BEFORE){const B=await run(BEFORE);
  const newSteps=S.load.steps.filter(i=>!B.load.steps.includes(i)),newEx=S.load.ex.filter(i=>!B.load.ex.includes(i));
  // 前からある例文の地図が変わっていないか
  let changed=0;const oldTexts=B.load.exText;for(const t of oldTexts){const a=await S.feat(t,{}),b=await B.feat(t,{});if(a.text!==b.text){changed++;const A=a.text.split('\n'),Bq=new Set(b.text.split('\n')),Aq=new Set(A);A.filter(l=>!Bq.has(l)).slice(0,5).forEach(l=>console.log('    後だけ：'+l.trim().slice(0,150)));b.text.split('\n').filter(l=>!Aq.has(l)).slice(0,5).forEach(l=>console.log('    前だけ：'+l.trim().slice(0,150)));console.log('  前の例文の地図が変わった：'+t)}}
  console.log(`足す前との比べ：新しい例文 ${newEx.length}（${newEx.join('・')||'なし'}）/ 新しい手順 ${newSteps.length} / 前からある例文で地図が変わった文 ${changed}（見た文 ${oldTexts.length}）`);
  Object.assign(res,{新しい例文:newEx,新しい手順:newSteps,前の例文で地図が変わった文:changed});await B.close()}
 await S.close();
 const stamp=`完了：${APP}・例文の文 ${conf.texts.length}本・始め ${START}・終わり ${new Date().toISOString()}`;
 res.完了=stamp;fs.writeFileSync('check-feat-result.json',JSON.stringify(res,null,1));console.log(stamp);
})().catch(e=>{OUTS.forEach(f=>{if(fs.existsSync(f))fs.unlinkSync(f)});if(e.bands){console.error(`辞書が足りず、システムが動き始めていない。帯 ${e.bands.length}本（下の文）。結果のファイルは消した`);e.bands.forEach(b=>console.error('  帯：'+b));process.exit(3)}console.error('検品のスクリプトが止まった。結果のファイルは消した（システムの作りが変わった恐れ）：'+e.message);process.exit(2)});
