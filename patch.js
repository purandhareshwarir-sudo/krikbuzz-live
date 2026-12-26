const fs=require('fs');
let s=fs.readFileSync('server.js','utf8');
s=s.replace(/app\.get\('\/api\/matches',async\(req,res\)=>\{.*?\}\);/, "let mCache=null,mTime=0;\napp.get('/api/matches',async(req,res)=>{if(mCache&&Date.now()-mTime<300000)return res.json(mCache);try{const r=await fetch(`https://api.cricapi.com/v1/currentMatches?apikey=${process.env.CRICKET_API_KEY}&offset=0`);const d=await r.json();delete d.apikey;if(d.status=='success'){mCache=d;mTime=Date.now();}res.json(d);}catch(e){res.status(500).json({error:e.message});}});");
fs.writeFileSync('server.js',s);
console.log(s.includes('mCache')?'done':'not found');
