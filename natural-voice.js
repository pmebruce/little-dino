/* natural-voice.js — plays pre-recorded 曉臻 (zh-TW-HsiaoChenNeural) clips for Chinese speech.
   Wraps speechSynthesis.speak/cancel. Text is matched whole, or sentence by sentence; anything
   without a clip (or any playback failure) falls back to the browser's own speech. */
(function(){
'use strict';
var me=document.currentScript,BASE=new URL('voice-zh/',(me&&me.src)||location.href).href,VER=(me&&me.dataset.v)||'1';
var synth=window.speechSynthesis;if(!synth||!synth.speak)return;
var nativeSpeak=synth.speak.bind(synth),nativeCancel=synth.cancel.bind(synth),proto=Object.getPrototypeOf(synth);
var map=null,english={},eager=[],ctx=null,buffers={},loading={},queue=[],cur=null,stopCur=null,htmlAudio=null,warmed=false,unlocked=false;
var HAN=/[\u3400-\u9fff]/;
function norm(t){return String(t==null?'':t).replace(/\s+/g,' ').trim()}
function clean(p){return p.replace(/^[\s，、：:·\-—]+|[\s，、：:·\-—]+$/g,'')}
function pieces(s){var out=[],buf='';for(var i=0;i<s.length;i++){var c=s[i];buf+=c;if('。！？!?；'.indexOf(c)>=0){out.push(buf.trim());buf=''}}if(buf.trim())out.push(buf.trim());return out}
var mapReady=null;
function loadManifest(){
 if(map)return Promise.resolve();
 if(mapReady)return mapReady;
 var timer,controller=window.AbortController?new window.AbortController():null;
 var request=fetch(BASE+'manifest.json?v='+VER,controller?{signal:controller.signal}:undefined).then(function(response){
  if(response.ok===false)throw new Error('Voice manifest unavailable');
  return response.json();
 });
 var deadline=new Promise(function(resolve){
  timer=setTimeout(function(){resolve(null);if(controller)controller.abort()},3000);
 });
 mapReady=Promise.race([request,deadline]).then(function(manifest){
  if(!manifest||!manifest.clips||typeof manifest.clips!=='object')return;
  map=manifest.clips;
  english=manifest.english_clips||{};
  eager=Array.isArray(manifest.eager)?manifest.eager:[];
  if(ctx)warm();else prime();
 }).catch(function(){}).finally(function(){clearTimeout(timer);mapReady=null});
 return mapReady;
}
loadManifest();
window.addEventListener('online',function(){if(!map)loadManifest()});
window.addEventListener('pagehide',function(){synth.cancel()});
function url(f){return BASE+f+'?v='+VER}
// Start fetching a small first group without unlocking audio or decoding the whole library.
var firstBytes={};
function prime(){
 eager.slice(0,8).forEach(function(f){
  firstBytes[f]=readClip(f).catch(function(){return null});
 });
}
function readClip(f){return fetch(url(f)).then(function(r){if(!r.ok)throw 0;return r.arrayBuffer()})}
function takeClip(f){
 var p=firstBytes[f];delete firstBytes[f];
 return p?p.then(function(b){return b||readClip(f)}):readClip(f);
}
// Bound retained PCM independently of the number of recordings.
function rememberClip(f,b){
 buffers[f]=b;
 var keys=Object.keys(buffers),bytes=0;
 for(var i=keys.length-1;i>=0;i--){
  var clip=buffers[keys[i]];
  bytes+=clip.length*clip.numberOfChannels*4;
  if(keys.length-i>40||bytes>24*1024*1024)delete buffers[keys[i]];
 }
}
function load(f){if(buffers[f])return Promise.resolve(buffers[f]);if(!ctx)return Promise.reject();if(!loading[f])loading[f]=takeClip(f).then(function(b){return new Promise(function(ok,no){ctx.decodeAudioData(b,ok,no)})}).then(function(b){delete loading[f];rememberClip(f,b);return b}).catch(function(e){delete loading[f];throw e});return loading[f]}
function warm(){if(warmed||!map)return;warmed=true;var list=eager.slice(0,16),i=0;function next(){if(i>=list.length)return;load(list[i++]).catch(function(){}).then(next)}for(var k=0;k<4;k++)next()}
function unlock(){var AC=window.AudioContext||window.webkitAudioContext;try{if(AC&&!ctx){ctx=new AC({latencyHint:'interactive'});warm()}if(ctx&&ctx.state!=='running')ctx.resume().catch(function(){});if(ctx&&!unlocked){unlocked=true;var s=ctx.createBufferSource();s.buffer=ctx.createBuffer(1,1,22050);s.connect(ctx.destination);s.start(0)}}catch(e){}if(!htmlAudio&&window.Audio){try{htmlAudio=new Audio();htmlAudio.preload='auto'}catch(e){}}}
['pointerdown','touchstart','touchend','mousedown','keydown'].forEach(function(t){window.addEventListener(t,unlock,{capture:true,passive:true})});
function fire(u,type){try{u.dispatchEvent(new Event(type))}catch(e){try{var h=u['on'+type];if(h)h.call(u,{type:type,utterance:u})}catch(_){}}}
function isChinese(u){
 var lang=String(u.lang||'').toLowerCase();
 return (!lang||lang.indexOf('zh')===0||lang.indexOf('cmn')===0)&&HAN.test(norm(u.text));
}
function isEnglish(u){return /^en(?:[-_]|$)/i.test(String(u.lang||''))}
function supports(u){return isChinese(u)||isEnglish(u)}
function lookup(u){if(!map)return null;var t=norm(u.text);
 if(isEnglish(u))return Object.prototype.hasOwnProperty.call(english,t)?[english[t]]:null;
 if(!isChinese(u))return null;
 if(map[t])return [map[t]];var c=clean(t);if(map[c])return [map[c]];
 var ps=pieces(t),fs=[];for(var i=0;i<ps.length;i++){var p=clean(ps[i]);if(!p)continue;if(!HAN.test(p)&&/^[\s\p{P}\p{S}]*$/u.test(p))continue;var f=map[p]||map[p.replace(/[。！？!?；]+$/,'')]||map[p+'。'];if(!f)return null;fs.push(f)}
 return fs.length?fs:null}
function done(item){if(cur!==item)return;cur=null;stopCur=null;fire(item.u,'end');pump()}
function toNative(item){
 if(cur!==item)return;
 cur=null;
 if(stopCur){stopCur();stopCur=null}
 if(item.started){fire(item.u,'error');pump();return}
 runNative(item);
}
function runNative(item){cur=item;item.native=true;var w=function(){item.u.removeEventListener('end',w);item.u.removeEventListener('error',w);if(cur===item){cur=null;pump()}};item.u.addEventListener('end',w);item.u.addEventListener('error',w);try{nativeLesson(item.u)}catch(e){w();fire(item.u,'error')}}
// Shape only matched Chinese narration. Keep original buffers for English and replay.
function shapeVoice(b,slow){
 if(b.numberOfChannels!==1||b.duration>60)return b;
 const {abs,min,max,round,sqrt}=Math;
 const x=b.getChannelData(0),hz=b.sampleRate,ms=n=>round(hz*n/1000);
 let left=0,right=x.length;
 while(left<right&&abs(x[left])<.004)left++;
 while(right>left&&abs(x[right-1])<.004)right--;
 if(right-left<ms(100))return b;
 const start=max(0,left-ms(60)),end=min(x.length,right+ms(155));
 const speed=slow ? .79:(right-left>ms(2800) ? .94:.90);
 const hop=ms(20),radius=ms(8),stride=max(1,round(hz/8000));
 const result=ctx.createBuffer(1,round((end-start)/speed),hz);
 const y=result.getChannelData(0);
 // Waveform similarity overlap-add. Align neighboring frames before crossfading.
 y.set(x.subarray(start,start+2*hop));
 for(let p=hop;p<y.length;p+=hop){
  const target=start+round(p*speed);
  let best=target,score=-Infinity;
  if(p+2*hop<=y.length&&target+2*hop+radius<end){
   for(let q=target-radius;q<=target+radius;q+=stride){
    let sum=0,power=1e-10;
    for(let j=0;j<hop;j+=stride*2){
     const v=x[q+j];sum+=v*y[p+j];power+=v*v;
    }
    const match=sum/sqrt(power);
    if(match>score){score=match;best=q}
   }
  }
  const count=min(2*hop,y.length-p);
  for(let j=0;j<count;j++){
   const v=best+j<end?x[best+j]:0;
   y[p+j]=j<hop?y[p+j]+(v-y[p+j])*j/hop:v;
  }
 }
 let energy=0,peak=0;
 for(let i=0;i<y.length;i++){const v=y[i];energy+=v*v;peak=max(peak,abs(v))}
 const gain=min(1.8,.87/peak,.11/sqrt(energy/y.length));
 const fade=ms(5);
 for(let i=0;i<y.length;i++)y[i]*=gain*min(1,i/fade,(y.length-i-1)/fade);
 return result;
}
function prepareVoice(s,b,u){
 if(!isChinese(u)){s.buffer=b;return}
 try{
  const shaped=shapeVoice(b,u.rate>0&&u.rate<=.7);
  s.buffer=shaped;
  if(shaped!==b&&shaped.duration<3.1&&s.playbackRate.setValueCurveAtTime){
   s.playbackRate.setValueCurveAtTime(new Float32Array([1,1.016,1.038,1.015,1.021,.995,.994]),ctx.currentTime,shaped.duration);
  }
 }catch(err){if(!s.buffer)s.buffer=b}
}
// Approved listening lab profiles. Select per clip so feedback and explanations can differ.
const lessonCurves=[
 [[1.01,1.04,1.02,1.005,1.035,1.016,1.01,1.046,1.052],[1.02,1.07,1.042,1.003,1.064,1.035,1.009,1.075,1.09]],
 [[1.018,1.056,1.036,1.05,1.016],[1.034,1.09,1.051,1.082,1.02]],
 [[1.005,1.028,1.016,1.005,1.033,1.016,1.002],[1.02,1.055,1.031,1.008,1.059,1.032,1.002]]
];
let clipLabels;
function lessonProfile(u,text,part=0){
 if(!isChinese(u)||u.rate>0&&u.rate<=.7)return null;
 const t=norm(text);
 const praise=/答對|對了[！!]|太棒|好棒|真棒|好厲害|恭喜|過關|成功了|做到了|完成任務|挑戰完成|闖關成功|得到.*貼紙|獲得.*星星|再收集.*星星|你有.*顆星星|得分|解鎖|找對了|全對|獎勵|好極了/.test(t);
 const retry=/再試|沒關係|不對|答錯|差一點|想一想|再想|再看|再聽一次/.test(t);
 const task=/挑戰|闖關|猜猜看|找找看|選出|選答案|選一個答案|下一題|數一數|排排看|先聽小熊敲|換你|輪到你|任務開始|倒數|準備好了嗎/.test(t);
 
 const game=!!document.querySelector('#game-panel:not([hidden])')?.getClientRects?.().length;
 const energetic=!retry&&(praise||task||(game&&part===0));
 const row=praise&&!retry?1:/[？?]$/.test(t)?0:2;
 return {mode:energetic?'C':'B',curve:lessonCurves[row][energetic?1:0]};
}
function profileAt(item,i){
 if(item.fs.length===1)return lessonProfile(item.u,item.u.text);
 if(!clipLabels)clipLabels=new Map(Object.entries(map).map(([t,f])=>[f,t]));
 if(item.parts)return lessonProfile(item.u,item.u.text);
 return lessonProfile(item.u,clipLabels.get(item.fs[i])||item.u.text,i);
}
function startLesson(s,b,profile){
 const x=b.getChannelData(0),hz=b.sampleRate;
 let l=0,h=x.length;
 while(l<h&&Math.abs(x[l])<.003)l++;
 while(h>l&&Math.abs(x[h-1])<.003)h--;
 if(h===l){s.start(0);return}
 const from=Math.max(0,l/hz-.06),duration=Math.min(b.duration,h/hz+.14)-from;
 const c=profile.curve,avg=(c.reduce((a,v)=>a+v,0)-(c[0]+c[c.length-1])/2)/(c.length-1);
 const at=ctx.currentTime+.015;
 if(s.playbackRate.setValueCurveAtTime)s.playbackRate.setValueCurveAtTime(new Float32Array(c),at,duration/avg);
 else s.playbackRate.value=avg;
 s.start(at,from,duration);
}
function nativeLesson(u){
 const p=lessonProfile(u,u.text);
 if(p){try{u.pitch=p.mode==='C'?1.09:1.035;u.rate=p.mode==='C' ? .98 : .94}catch(e){}}
 return nativeSpeak(u);
}
function playBuffers(item,bufs){if(cur!==item)return;if(ctx.state!=='running'){playHtml(item);return}var i=0,vol=typeof item.u.volume==='number'?item.u.volume:1,src=null,timer=0;
 stopCur=function(){clearTimeout(timer);if(src){src.onended=null;try{src.stop()}catch(e){}}};
 function step(){if(cur!==item)return;if(i>=bufs.length){done(item);return}try{if(ctx.state!=='running'){toNative(item);return}var s=ctx.createBufferSource(),g=ctx.createGain();g.gain.value=vol;
 const profile=profileAt(item,i);
 if(profile){s.buffer=bufs[i]}else{prepareVoice(s,bufs[i],item.u);if(isEnglish(item.u))s.playbackRate.value=(item.u.rate||.8)/.8;}
 s.__clip=item.fs[i];s.connect(g);g.connect(ctx.destination);s.onended=function(){i++;timer=setTimeout(step,i<bufs.length?110:0)};src=s;if(profile)startLesson(s,bufs[i],profile);else s.start(0);if(!item.started){item.started=true;fire(item.u,'start')}}catch(e){toNative(item)}}
 step()}
function playHtml(item){
 if(cur!==item)return;
 if(!htmlAudio){toNative(item);return}
 var index=0,startTimer;
 var volume=typeof item.u.volume==='number'?item.u.volume:1;
 stopCur=function(){
  clearTimeout(startTimer);
  htmlAudio.onplaying=null;
  htmlAudio.onended=null;
  htmlAudio.onerror=null;
  try{htmlAudio.pause()}catch(e){}
 };
 function step(){
  if(cur!==item)return;
  if(index>=item.fs.length){done(item);return}
  var clipIndex=index;
  function isCurrent(){return cur===item&&index===clipIndex}
  function started(){
   if(!isCurrent())return;
   clearTimeout(startTimer);
   if(!item.started){item.started=true;fire(item.u,'start')}
  }
  function failed(){if(isCurrent())toNative(item)}
  htmlAudio.onplaying=started;
  htmlAudio.onended=function(){if(!isCurrent())return;clearTimeout(startTimer);index++;step()};
  htmlAudio.onerror=failed;
  try{
   htmlAudio.volume=volume;
   htmlAudio.src=url(item.fs[index]);
   htmlAudio.preservesPitch=true;
   htmlAudio.playbackRate=isChinese(item.u)?(item.u.rate>0&&item.u.rate<=.7?0.79:0.92):(item.u.rate||.8)/.8;
   const style=profileAt(item,index);
   if(style){htmlAudio.preservesPitch=false;htmlAudio.playbackRate=style.mode==='C' ? 1.055 : 1.025}
   else htmlAudio.preservesPitch=true;
   startTimer=setTimeout(failed,4000);
   var playback=htmlAudio.play();
   if(playback&&playback.then)playback.then(started,failed);
  }catch(e){failed()}
 }
 step();
}
function pump(){
 if(cur||!queue.length)return;
 var item=queue.shift();
 cur=item;
 if(!map&&supports(item.u)){
  loadManifest().then(function(){if(cur===item)playItem(item)});
 }else playItem(item);
}
function playItem(item){
 try{item.fs=lookup(item.u)}catch(e){}
 if(!item.fs){runNative(item);return}
 var have=item.fs.map(function(f){return buffers[f]});if(ctx&&have.every(Boolean)){playBuffers(item,have);return}
 if(!ctx){playHtml(item);return}
 var settled=false,t=setTimeout(function(){if(!settled){settled=true;playHtml(item)}},800);
 Promise.all(item.fs.map(load)).then(function(b){if(!settled){settled=true;clearTimeout(t);playBuffers(item,b)}},function(){if(!settled){settled=true;clearTimeout(t);playHtml(item)}})}
synth.speak=function(u){
 if(cur&&!cur.native&&isChinese(u)&&norm(cur.u.text)===norm(u.text)&&cur.u.rate===u.rate&&!queue.length&&cur.u===u)return;
 if(!cur&&!queue.length&&!supports(u))return nativeLesson(u);
 queue.push({u:u});
 pump();
};
synth.cancel=function(){var q=queue,c=cur;queue=[];cur=null;if(stopCur){stopCur();stopCur=null}if(c&&!c.native)fire(c.u,'end');nativeCancel()};
function g(n){var d=Object.getOwnPropertyDescriptor(proto,n);return d&&d.get?d.get.call(synth):false}
try{Object.defineProperty(synth,'speaking',{configurable:true,get:function(){return (!!cur&&!cur.native)||g('speaking')}})}catch(e){}
try{Object.defineProperty(synth,'pending',{configurable:true,get:function(){return queue.length>0||g('pending')}})}catch(e){}
window.NaturalVoice={version:VER,get ready(){return loadManifest()},unlock:unlock,has:function(t){return !!lookup({text:t,lang:'zh-TW'})},buffers:buffers};
})();

