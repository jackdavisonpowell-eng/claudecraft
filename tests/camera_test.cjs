const m=require(process.argv[2]+'/mindcraft/node_modules/mineflayer');const s=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{const b=m.createBot({host:'127.0.0.1',port:56001,username:'cameratest',version:'1.21.6'});const msgs=[];b.on('messagestr',x=>msgs.push(x));b.on('error',e=>console.log(e.message));
await new Promise(r=>b.once('spawn',r));await s(6000);const api=async()=>(await(await fetch('http://localhost:3180/api')).json());const at=()=>b.entity.position.floored().toString();
const near=async n=>{const d=await api();const x=n<0?d.bots[0]:d.bots.find(q=>q.i===n);const p=x.state.pos,e=b.entity.position;return x.name+' dist '+Math.round(Math.hypot(e.x-p[0],e.z-p[2]))};
console.log('mode',b.game.gameMode,'leader:',await near(-1),'| msg:',msgs.filter(x=>/Following/.test(x))[0]);
await fetch('http://localhost:3180/watch/11',{method:'POST',headers:{'x-arena':'1'}});await s(5000);console.log('board click 11:',await near(11));
b.chat('/trigger bot set 7');await s(5000);console.log('in game 7:',await near(7));b.chat('/trigger free');await s(2500);const p=at();await s(4000);console.log('free, stays put:',p===at());
b.chat('/trigger leader');await s(4000);console.log('back to leader:',await near(-1));await fetch('http://localhost:3180/watch/-1',{method:'POST',headers:{'x-arena':'1'}});b.quit();process.exit(0)})();
