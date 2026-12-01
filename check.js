// 使い方: node check.js <システムのフォルダ> <dictのフォルダ（束を足した物）> <アプリのフォルダ> files.txt [束を足す前のdictのフォルダ]
// 出る物は、回したフォルダに書く。アプリごとに別のフォルダで回す
const http=require('http'),fs=require('fs'),path=require('path');
const OUTS=['check-tr.txt','check-result.json','check-broken.txt','check-diff.txt','check-added.txt','check-examples.md'];
OUTS.forEach(f=>{if(fs.existsSync(f))fs.unlinkSync(f)});
const START=new Date().toISOString();
let pw;try{pw=require('playwright')}catch(e){pw=require('/opt/npm-tools/node_modules/playwright')}
const [SYS,DICTDIR,APP,LIST,BEFORE]=process.argv.slice(2).map(p=>path.resolve(p));
const files=fs.readFileSync(LIST,'utf8').split('\n').map(s=>s.trim()).filter(s=>s&&!s.startsWith('#'));
if(!files.length){console.error('files.txt に読むファイルが1本も無い。アプリのフォルダと files.txt を確かめる');process.exit(2)}
const gone=files.filter(f=>!fs.existsSync(path.join(APP,f)));if(gone.length){console.error('アプリのフォルダに無いファイルがある：'+gone.join('・'));process.exit(2)}
const mime=p=>p.endsWith('.js')?'text/javascript':p.endsWith('.json')?'application/json':p.endsWith('.css')?'text/css':'text/html';
// 読めない行の見本：書き間違いと、まだ土台の無い言語の行。足す前に「辞書にない行」だった行は、足した後もそのままのはず
const SAMPLES=[
 {名前:'Blade（書き間違い・script の中）',code:"@extends('layouts.app')\n\n@section('content')\n<div class=\"box\">\n    <p>こんにちは</p>\n    <script>\n        const count = 1;\n        console.log(count);\n    </script>\n    endforeach\n    csrf\n</div>\n@endsection"},
 {名前:'コントローラー（書き間違い）',code:"<?php\n\nnamespace App\\Http\\Controllers;\n\nuse Illuminate\\Http\\Request;\n\nclass SampleController extends Controller\n{\n    public function index()\n    {\n        retrun view('index');\n        $total = array_sum($prices);\n    }\n}"},
 {名前:'CSS（書き間違い）',code:".box {\n    color red\n    wdth 100px\n}"},
 {名前:'1行（書き間違い）',code:"retrun view('index');"},
 {名前:'コマンド（書き間違い）',code:"php artisan mak:model Task"}
];
// 崩れの形：訳の文に当てる。当たった行は、人の目（AI）で崩れかどうかを決める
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
async function run(dictDir){
 const srv=http.createServer((q,r)=>{let u=decodeURIComponent(q.url.split('?')[0]);
  const p=u.startsWith('/dict/')?path.join(dictDir,u.slice(6)):path.join(SYS,u);
  fs.readFile(p,(e,b)=>{if(e){r.statusCode=404;r.end();return}r.setHeader('content-type',mime(p));r.end(b)})});
 await new Promise(ok=>srv.listen(0,ok));
 const exe=['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>fs.existsSync(p));
 const br=await pw.chromium.launch({...(exe?{executablePath:exe}:{}),args:['--no-sandbox']});
 const page=await br.newPage();const logs=[];
 page.on('pageerror',e=>logs.push(e.message));
 await page.goto(`http://localhost:${srv.address().port}/index.html`);
 await page.waitForFunction(()=>window.__ready,null,{timeout:30000});
 // 辞書が足りなくてシステムが動き始めていない時は、帯の文を全部出して止まる（スクリプトの故障と取り違えないため）
 const dead=await page.evaluate(()=>typeof DICT==='undefined'?[...((typeof DICT_LOAD==='object'&&DICT_LOAD.errs)||[]),...((typeof DICT_LOAD==='object'&&DICT_LOAD.refs)||[])].map(e=>e.text||JSON.stringify(e)):null);
 if(dead){await br.close();srv.close();const er=new Error('辞書が足りず、システムが動き始めていない');er.bands=dead;throw er}
 const load=await page.evaluate(()=>({errs:DICT_LOAD.errs,refs:DICT_LOAD.refs,ids:(DICT.tags||[]).map(t=>t.id),
  kinds:(DICT.files||[]).map(f=>({id:f.id,name:f.name})),words:DICT.words||{},parts:(DICT.parts||[]).map(p=>({id:p.id,meaning:p.meaning}))}));
 const out={帯:[...load.errs,...load.refs],札:load.ids,種類:load.kinds,言い換え:load.words,部品:load.parts,ファイル:[],見本:[]};
 const read=v=>page.evaluate(v=>{
  const strip=h=>{const d=document.createElement('div');d.innerHTML=h;d.querySelectorAll('.alt').forEach(a=>a.before(' ⏎ '));return [...d.querySelectorAll('li')].map(l=>l.textContent.trim())};
  const row=x=>({id:x.tag&&x.tag.id||'',kind:x.tag&&x.tag.kind||'',orig:x.orig||x.code||'',tr:x.tr||'',s:(x.via?'【読むだけの書き方】':'')+(x.code||'')+' → '+(x.tr||'')+(x.note?' ※'+x.note:'')});
  const m=detectCode(v);
  if(!m.startsWith('f:')){
   if(m!=='line'&&m!=='method')return {mode:m,name:'（コードとして見分けられない）',unknown:v.split('\n').filter(l=>l.trim()),unclosed:[],rt:null,rows:[],fields:[]};
   const r=forwardLines(v);const trs=[];renderSec(r.nodes,'',trs,0);
   return {mode:m,name:'1行',unknown:r.unknown,unclosed:flat(r.nodes).filter(n=>n.unclosed).map(n=>n.orig),rt:null,rows:trs.filter(x=>!x.miss&&!x.tool).map(row),fields:[]}}
  const f=F(m.slice(2));const r=forwardFile(f,v);const all=flat(Object.values(r.secs).flat());
  let rt=null;
  if(!f.lines_only){try{const j=x=>x.join('\n');
    const c1=j(renderFile(f,r.vals,r.secs,[]));const memo=fileMemo(f,r.vals,r.secs);
    const p=parseFileMemo(memo);const cm=j(renderFile(f,p.vals,p.secs,[]));
    const r2=forwardFile(f,c1);const c2=j(renderFile(f,r2.vals,r2.secs,[]));
    rt=(c1===c2&&cm===c1&&memo===fileMemo(f,r2.vals,r2.secs))?'一致':'不一致'}catch(e){rt='止まった：'+e.message}}
  const trs=[];renderFile(f,r.vals,r.secs,trs);
  let fields=[];try{if(!f.lines_only)fields=strip('<ul>'+fieldTr(f,r.vals,r.fieldVia)+'</ul>')}catch(e){fields=['（項目の訳が取れない：'+e.message+'）']}
  return {mode:m,name:f.name,unknown:r.unknown,unclosed:all.filter(n=>n.unclosed).map(n=>n.orig),rt,rows:trs.filter(x=>!x.miss&&!x.tool).map(row),fields}},v);
 for(const f of files){const src=fs.readFileSync(path.join(APP,f),'utf8');const r=await read(src);
  out.ファイル.push({ファイル:f,種類:r.name,中身:src,辞書にない行:r.unknown,閉じが見つからない行:r.unclosed,往復:r.rt,項目の訳:r.fields,行:r.rows})}
 for(const s of SAMPLES){const r=await read(s.code);out.見本.push({名前:s.名前,code:s.code,辞書にない行:r.unknown,訳の付いた行:r.rows.map(x=>x.s)})}
 out.one=async rows=>{const o=[];for(const x of rows){const r=await read(x.orig);o.push({...x,一つで読める:r.rows.some(y=>y.id===x.id)})}return o};
 out.close=async()=>{await br.close();srv.close()};
 out.画面の止まり=logs;
 return out;
}
(async()=>{
 const A=await run(DICTDIR);
 const n=k=>A.ファイル.reduce((a,f)=>a+f[k].length,0);
 const used=new Set(A.ファイル.flatMap(f=>f.行.map(x=>x.id)));
 const multi=A.ファイル.flatMap(f=>f.行.filter(x=>/\n/.test(x.tr)).map(x=>`${f.ファイル}：${x.orig.split('\n')[0]}`));
 const trOf=f=>[...f.項目の訳.map(s=>'［項目］'+s),...f.行.map(x=>x.s)];
 const txt=o=>o.ファイル.map(f=>`######## ${f.ファイル}（${f.種類}）\n`+trOf(f).join('\n')).join('\n\n');
 fs.writeFileSync('check-tr.txt',txt(A));
 // 崩れの形に当たった行
 const broken=[],known=[];
 A.ファイル.forEach(f=>{
  f.崩れ=[];const hit=(名,s)=>{const l=`${名}｜${f.ファイル}｜${s.replace(/\n/g,' ⏎ ')}`;if(NOTB.has(l)){if(!known.includes(l))known.push(l);return}broken.push(l);if(!f.崩れ.includes(s))f.崩れ.push(s)};
  f.項目の訳.forEach(s=>BROKEN.forEach(([名,re])=>{if(hitRe(re,s))hit(名,'［項目］'+s)}));
  f.行.forEach(x=>BROKEN.forEach(([名,re])=>{if(hitRe(re,x.tr))hit(名,x.s)}))});
 fs.writeFileSync('check-broken.txt',broken.join('\n'));
 console.log(`帯 ${A.帯.length} / 辞書にない行 ${n('辞書にない行')} / 閉じが見つからない行 ${n('閉じが見つからない行')} / 往復が一致しない ${A.ファイル.filter(f=>f.往復&&f.往復!=='一致').length} / 画面の止まり ${A.画面の止まり.length} / 訳の中に改行がある行 ${multi.length} / 崩れの形に当たった行 ${broken.length}（形 ${BROKEN.length}個。check-broken.txt。記録にある「崩れでない行」${known.length} は除いた） / 札 ${A.札.length}・ファイルの種類 ${A.種類.length}`);
 A.帯.forEach(e=>console.log('  帯：'+JSON.stringify(e)));
 A.ファイル.forEach(f=>{f.辞書にない行.forEach(l=>console.log(`  ✗ ${f.ファイル}：${l}`));f.閉じが見つからない行.forEach(l=>console.log(`  閉 ${f.ファイル}：${l}`));if(f.往復&&f.往復!=='一致')console.log(`  往復 ${f.ファイル}：${f.往復}`)});
 multi.forEach(l=>console.log('  改行 '+l));
 const res={帯:A.帯,札の数:A.札.length,ファイルの種類:A.種類.length,画面の止まり:A.画面の止まり,訳の中に改行がある行:multi,崩れの形に当たった行:broken,記録にある崩れでない行:known,
  ファイル:A.ファイル.map(({中身,崩れ,...f})=>f),見本:A.見本};
 // 参考例の部品：ファイル1本の全文と、出る訳の全部
 const fence=s=>'````txt\n'+s.replace(/\s+$/,'')+'\n````';
 const whole=f=>`貼る文（${f.ファイル} の全文）\n\n${fence(f.中身)}\n\nこう出れば合格（${f.種類}として読まれ、訳が下のとおりに出る${f.辞書にない行.length?'。「辞書にない行」に '+f.辞書にない行.length+' 行が出る':'。「辞書にない行」の欄は出ない'}）\n\n${fence(trOf(f).join('\n'))}`+(f.崩れ.length?`\n\n上の合格の形のうち、崩れの形に当たった行（今の辞書では、このとおりに出る。文の崩れは「前からある崩れ」で報告する）\n\n${fence(f.崩れ.join('\n'))}`:'');
 const lines=f=>f.中身.split('\n').length;
 const md=[];
 if(BEFORE){
  const B=await run(BEFORE);
  const fresh=A.札.filter(i=>!B.札.includes(i));
  const unusedNew=fresh.filter(i=>!used.has(i));
  const hidden=[];A.見本.forEach((s,i)=>B.見本[i].辞書にない行.forEach(l=>{if(!s.辞書にない行.includes(l))hidden.push(`${s.名前}：${l}`)}));
  const tb=txt(B).split('\n'),ta=txt(A).split('\n');const sb=new Set(tb),sa=new Set(ta);
  const gone=tb.filter(l=>!sa.has(l)),came=ta.filter(l=>!sb.has(l));
  fs.writeFileSync('check-diff.txt','【足す前にだけある訳】\n'+gone.join('\n')+'\n\n【足した後にだけある訳】\n'+came.join('\n'));
  // 足した物の1つずつに、出た完成文を並べる
  const piece=v=>String(v).split(/《[^》]*》/).map(s=>s.trim()).sort((a,b)=>b.length-a.length)[0]||'';
  const allS=A.ファイル.flatMap(f=>trOf(f).map(s=>`${f.ファイル}｜${s}`));
  const has=v=>{const p=piece(v);return p?allS.filter(s=>s.split(' → ').slice(1).join(' → ').includes(p)||(s.includes('［項目］')&&s.includes(p))):[]};
  const added=[];
  fresh.forEach(id=>added.push({名前:`札 ${id}`,文:A.ファイル.flatMap(f=>f.行.filter(x=>x.id===id).map(x=>`${f.ファイル}｜${x.s}`))}));
  Object.entries(A.言い換え).forEach(([t,tbl])=>Object.entries(tbl||{}).forEach(([k,v])=>{const old=(B.言い換え[t]||{})[k];
   if(k!=='*'&&typeof v==='string'&&v!==old)added.push({名前:`言い換え ${t}.${k}＝${v}`,文:has(v)})}));
  const bp=new Map(B.部品.map(p=>[p.id,p.meaning]));
  A.部品.forEach(p=>{if(bp.get(p.id)!==p.meaning)added.push({名前:`部品の意味 ${p.id}＝${p.meaning}`,文:has(p.meaning)})});
  const bk=new Set(B.種類.map(k=>k.id));
  A.種類.filter(k=>!bk.has(k.id)).forEach(k=>added.push({名前:`ファイルの種類 ${k.id}（${k.name}）`,文:A.ファイル.filter(f=>f.種類===k.name).flatMap(f=>f.項目の訳.map(s=>`${f.ファイル}｜［項目］${s}`))}));
  const noSent=added.filter(a=>!a.文.length);
  fs.writeFileSync('check-added.txt',added.map(a=>`■ ${a.名前}（完成文 ${a.文.length}）\n`+(a.文.length?a.文.map(s=>'  '+s).join('\n'):'  完成文が1つも出ない')).join('\n\n'));
  // 参考例：新しい札ごとに、貼る文と出る訳
  const first=[];fresh.forEach(id=>{const fs_=A.ファイル.filter(f=>f.行.some(y=>y.id===id)).sort((a,b)=>lines(a)-lines(b));
   if(fs_.length){const x=fs_[0].行.find(y=>y.id===id);first.push({id,f:fs_[0],orig:x.orig,s:x.s})}});
  const ex=await A.one(first);
  const byFile=new Map();
  ex.filter(x=>!x.一つで読める).forEach(x=>{if(!byFile.has(x.f.ファイル))byFile.set(x.f.ファイル,[]);byFile.get(x.f.ファイル).push(x)});
  byFile.forEach(xs=>md.push(`## 札 ${xs.map(x=>x.id).join('・')}（この行だけを貼っても読めません。ファイルごと貼ってください）\n\n${whole(xs[0].f)}\n\n上の合格の形のうち、この札の行\n\n${fence(xs.map(x=>x.s).join('\n'))}`));
  ex.filter(x=>x.一つで読める).forEach(x=>md.push(`## 札 ${x.id}（この行だけ貼って読める）\n\n貼る文\n\n${fence(x.orig)}\n\nこう出れば合格\n\n${fence(x.s)}`));
  console.log(`足す前との比べ：新しい札 ${fresh.length}（${fresh.join('・')||'なし'}） / 新しい札のうち使われなかった物 ${unusedNew.length} / 足した物 ${added.length}・完成文が1つも出ない物 ${noSent.length}（check-added.txt） / 読めない行の見本で、訳が付いてしまった行 ${hidden.length} / 訳が変わった行 ${came.length}（check-diff.txt）`);
  unusedNew.forEach(i=>console.log('  使われない新しい札：'+i));
  noSent.forEach(a=>console.log('  完成文が出ない：'+a.名前));
  hidden.forEach(l=>console.log('  見本 '+l));
  Object.assign(res,{新しい札:fresh,新しい札のうち使われなかった物:unusedNew,足した物:added,完成文が1つも出ない物:noSent.map(a=>a.名前),見本で訳が付いてしまった行:hidden,訳が変わった行:came.length,
   足す前の数:{帯:B.帯.length,辞書にない行:B.ファイル.reduce((a,f)=>a+f.辞書にない行.length,0),往復が一致しない:B.ファイル.filter(f=>f.往復&&f.往復!=='一致').length}});
  await B.close();
 }
 const s0=A.見本[0];
 md.push(`## 読めない行の見本（${s0.名前}）\n\n貼る文\n\n${fence(s0.code)}\n\nこう出れば合格（「辞書にない行」に下の ${s0.辞書にない行.length} 行が出て、未登録の一覧に残る）\n\n${fence(s0.辞書にない行.join('\n'))}`);
 const short=[...A.ファイル].sort((a,b)=>(a.崩れ.length?1:0)-(b.崩れ.length?1:0)||lines(a)-lines(b))[0];
 if(short)md.push(`## このアプリのファイル1本（崩れの形に当たらない物のうち、行数が一番少ない物。全部が当たる時は、行数が一番少ない物）\n\n${whole(short)}`);
 fs.writeFileSync('check-examples.md',md.join('\n\n'));
 await A.close();
 const stamp=`完了：${APP}・${files.length}本・始め ${START}・終わり ${new Date().toISOString()}`;
 res.完了=stamp;
 fs.writeFileSync('check-result.json',JSON.stringify(res,null,1));
 console.log(stamp);
})().catch(e=>{OUTS.forEach(f=>{if(fs.existsSync(f))fs.unlinkSync(f)});if(e.bands){console.error(`辞書が足りず、システムが動き始めていない。帯 ${e.bands.length}本（下の文）。結果のファイルは消した`);e.bands.forEach(b=>console.error('  帯：'+b));process.exit(3)}console.error('検品のスクリプトが止まった。結果のファイルは消した（システムの作りが変わった恐れ）：'+e.message);process.exit(2)});
