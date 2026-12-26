const fs=require('fs');
let s=fs.readFileSync('server.js','utf8');
s=s.replace("app.post('/api/matches/:id/ask'", "app.get('/api/matches/:id/scorecard',(req,res)=>{let m={};balls.forEach(b=>{m[b.batter]=m[b.batter]||{name:b.batter,runs:0,balls:0};m[b.batter].runs+=b.runs;m[b.batter].balls++});res.json(Object.values(m).sort((a,b)=>b.runs-a.runs))});\napp.post('/api/matches/:id/ask'");
fs.writeFileSync('server.js',s);
let h=fs.readFileSync('index.html','utf8');
h=h.replace('<h2>Ask the Match</h2>','<h2>Scorecard</h2><div id="card">Loading...</div><h2>Ask the Match</h2>');
h=h.replace('loadMatches(); loadDemo(); loadBoard();', "async function loadCard(){try{const d=await (await fetch('/api/matches/demo/scorecard')).json();document.getElementById('card').innerHTML=d.map(x=>x.name+': <b>'+x.runs+'</b> ('+x.balls+' balls)').join('<br>')||'No data'}catch(e){}} loadMatches(); loadDemo(); loadBoard(); loadCard(); setInterval(loadCard,3000);");
fs.writeFileSync('index.html',h);
console.log('done');
