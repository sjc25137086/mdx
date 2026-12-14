// 仅用于本机浏览器预览，模拟消息留在内存中，不连接线上 WebSocket 或玩家数据。
window.WebSocket=class {
 static OPEN=1;
 constructor(){this.readyState=1;setTimeout(()=>{
  this.onopen?.();
  const nickname=JSON.parse(localStorage.getItem('dicePlayer')).nickname;
  this.nickname=nickname;
  // 结算快照预览用于检查通杀高亮和刷新恢复，所有消息都只在本机内存中。
  const query=new URLSearchParams(location.search);
  if(query.get('preview')==='sweep'){
   const mode=query.get('mode')==='ghost'?'ghost':'lucky';
   const target=mode==='ghost'?6:1;
   const tied=query.get('tied')==='1';
   this.onmessage({data:JSON.stringify({type:'room_state',room:{id:'DEMO',host:nickname,maxPlayers:2,totalRounds:3,mode,status:'finished',round:3,players:[{nickname},{nickname:'预览玩家'}],results:{[nickname]:[target,target,target],'预览玩家':tied?[target,target,target]:[7-target,7-target,7-target]},winner:tied?[nickname,'预览玩家']:[nickname],instant:true,instantWinner:nickname}})});
   return;
  }
  this.onmessage({data:JSON.stringify({type:'room_state',room:{id:'DEMO',host:nickname,maxPlayers:2,totalRounds:3,mode:'lucky',status:'playing',round:1,players:[{nickname},{nickname:'预览玩家'}],results:{[nickname]:[],'预览玩家':[]}}})});
 },0);}
 send(data){if(JSON.parse(data).type==='roll')setTimeout(()=>this.onmessage({data:JSON.stringify({type:'roll_result',nickname:this.nickname,round:1,points:5})}),800);}
 close(){}
};