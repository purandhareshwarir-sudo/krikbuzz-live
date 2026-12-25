const express=require('express');
const http=require('http');
const {WebSocketServer}=require('ws');
const app=express(); app.use(express.json());
const server=http.createServer(app);
const API_KEY='9f1d87d8-7dd7-4508-b5d9-792370964e1f'
app.get('/api/matches',async(req,res)=>{try{const r=await fetch(`https://api.cricapi.com/v1/currentMatches?apikey=${API_KEY}&offset=0`);res.json(await r.json());}catch(e){res.status(500).json({error:e.message});}});
const wss=new WebSocketServer({server,path:'/ws'});
let users=[],tokens={},balls=[],seq=0,score=0,wickets=0,legal=0,preds=[],chats=[];
const batters=['Rohit','Virat','Gill','Hardik','Rahul'];
function makeBall(){
  seq++; const r=[0,1,1,2,4,6,0,1][Math.floor(Math.random()*8)];
  const w=Math.random()<0.05; legal++; if(w)wickets++; else score+=r;
  const over=Math.floor((legal-1)/6), ball=(legal-1)%6+1;
  const b={type:'ball',seq,innings:1,over,ball,runs:w?0:r,wicket:w,batter:batters[Math.floor(Math.random()*5)],score,wickets,overs:over+'.'+ball,commentary:w?'Wicket! Big moment!':r==4?'Four! Beautiful shot!':r==6?'Six! Huge hit!':r+' run(s) taken.'};
  balls.push(b); if(balls.length>500)balls.shift();
  wss.clients.forEach(c=>{if(c.readyState==1)c.send(JSON.stringify(b))});
  if(ball==6){const tot=balls.filter(x=>x.over==over).reduce((s,x)=>s+x.runs,0);
    preds.filter(p=>p.over==over&&!p.done).forEach(p=>{p.done=1;const bk=tot<=5?'0-5':tot<=10?'6-10':'11+';p.points=p.bucket==bk?10:3;});}
  if(wickets>=10||legal>=120){score=0;wickets=0;legal=0;}
  return b;
}
setInterval(makeBall,3000);
function auth(req,res,next){const t=(req.headers.authorization||'').replace('Bearer ','');const u=tokens[t];if(!u)return res.status(401).json({error:'login needed'});req.user=u;next();}
app.get('/api/health',(req,res)=>res.json({status:'ok'}));
app.post('/api/auth/signup',(req,res)=>{const{email,password,name}=req.body;if(users.find(u=>u.email==email))return res.status(400).json({error:'exists'});
  const user={id:Date.now(),email,name:name||'Fan',role:email.startsWith('admin')?'admin':'fan'};users.push({...user,password});
  const token=Math.random().toString(36).slice(2);tokens[token]=user;res.json({token,user});});
app.post('/api/auth/login',(req,res)=>{const{email,password}=req.body;const u=users.find(x=>x.email==email&&x.password==password);
  if(!u)return res.status(401).json({error:'wrong login'});const user={id:u.id,email:u.email,name:u.name,role:u.role};
  const token=Math.random().toString(36).slice(2);tokens[token]=user;res.json({token,user});});
app.get('/api/matches',(req,res)=>res.json([{id:'demo',teams:'India vs Australia',score,wickets,overs:Math.floor(legal/6)+'.'+(legal%6)}]));
app.get('/api/matches/:id/balls',(req,res)=>res.json({balls:balls.filter(b=>b.seq>(+req.query.since||0))}));
app.post('/api/matches/:id/predictions',auth,(req,res)=>{const{innings,over,bucket}=req.body;
  if(preds.find(p=>p.userId==req.user.id&&p.over==over))return res.status(400).json({error:'already predicted'});
  const p={userId:req.user.id,name:req.user.name,innings,over,bucket,points:0};preds.push(p);res.json(p);});
app.get('/api/matches/:id/leaderboard',(req,res)=>{let m={};preds.forEach(p=>m[p.name]=(m[p.name]||0)+p.points);
  res.json(Object.entries(m).map(([name,points])=>({name,points})).sort((a,b)=>b.points-a.points));});
app.post('/api/matches/:id/chat',auth,(req,res)=>{const text=req.body.text||'';
  if(/abuse|stupid|hate/i.test(text))return res.status(422).json({error:'blocked by moderation'});
  const now=Date.now();chats=chats.filter(c=>now-c.time<10000);
  if(chats.filter(c=>c.userId==req.user.id).length>=5)return res.status(429).json({error:'slow down'});
  const c={userId:req.user.id,name:req.user.name,text,time:now};chats.push(c);
  wss.clients.forEach(x=>{if(x.readyState==1)x.send(JSON.stringify({type:'chat',...c}))});res.json(c);});
app.post('/api/matches/:id/ask',(req,res)=>{const q=(req.body.question||'').toLowerCase();
  if(q.includes('top scorer')){let m={};balls.forEach(b=>m[b.batter]=(m[b.batter]||0)+b.runs);
    const top=Object.entries(m).sort((a,b)=>b[1]-a[1])[0];return res.json({answer:top?top[0]+' is top scorer with '+top[1]+' runs.':'No data yet.'});}
  if(q.includes('score'))return res.json({answer:'Score is '+score+'/'+wickets});
  res.json({answer:"I cannot answer that from match data."});});
app.post('/api/matches/:id/simulate',auth,(req,res)=>{if(req.user.role!='admin')return res.status(403).json({error:'admin only'});res.json(makeBall());});
<<<<<<< HEAD
app.get('/',(req,res)=>res.send(`<meta name="viewport" content="width=device-width"><body style="font-family:Arial;background:#0b1020;color:white;text-align:center;padding:20px">
<h1>🏏 Krikbuzz Live</h1><p>India vs Australia</p><h2 id="s">Loading...</h2><p id="c"></p><div id="feed"></div>
<script>let last=0;function connect(){let ws=new WebSocket('wss://'+location.host+'/ws?matchId=demo&since='+last);
ws.onmessage=e=>{let b=JSON.parse(e.data);if(b.type=='ball'){last=b.seq;document.getElementById('s').innerText=b.score+'/'+b.wickets+' ('+b.overs+' overs)';
document.getElementById('c').innerText=b.commentary;document.getElementById('feed').innerHTML='<p>Over '+b.over+'.'+b.ball+' - '+b.batter+': '+b.runs+' run</p>'+document.getElementById('feed').innerHTML;}};
ws.onclose=()=>setTimeout(connect,1000);}connect();</script></body>`));
wss.on('connection',(ws,req)=>{const since=+new URL(req.url,'http://x').searchParams.get('since')||0;
  balls.filter(b=>b.seq>since).forEach(b=>ws.send(JSON.stringify(b)));});
server.listen(process.env.PORT||3000,()=>console.log('Krikbuzz running on 3000'));
=======
app.get('/',(req,res)=>res.send(`<meta name="viewport" content="width=device-width"><body style="font-family:Arial;background:#0b1020;color:white;padding:20px"><h1>Krikbuzz Live</h1><div id="list">Loading...</div><script>fetch('/api/matches').then(r=>r.json()).then(d=>{document.getElementById('list').innerHTML=(d.data||[]).map(m=>'<div style="background:#1a2340;padding:15px;margin:10px 0;border-radius:10px"><b>'+m.name+'</b><p>'+(m.status||'')+'</p>'+(m.score||[]).map(s=>'<p>'+s.inning+': '+s.r+'/'+s.w+' ('+s.o+' ov)</p>').join('')+'</div>').join('')||'No matches'}).catch(e=>list.innerText=e.message)</script></body>`));
wss.on('connection',(ws,req)=>{const since=+new URL(req.url,'http://x').searchParams.get('since')||0;
  balls.filter(b=>b.seq>since).forEach(b=>ws.send(JSON.stringify(b)));});
server.listen(process.env.PORT||3000,()=>console.log('Krikbuzz running on 3000'));



module.exports=app;
>>>>>>> f9e7d9a (Add README architecture and Vercel config)
