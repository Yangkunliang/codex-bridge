import { createInterface } from 'node:readline';
const reply = value => process.stdout.write(JSON.stringify(value)+'\n');
createInterface({input:process.stdin}).on('line',line=>{
  const message=JSON.parse(line);
  if(!message.method) {if(message.id==='host-request')reply({method:'host/answer',params:message});return;}
  switch(message.method) {
    case 'initialize': reply({id:message.id,result:{userAgent:'test-runtime'}}); break;
    case 'initialized': break;
    case 'test/echo': reply({id:message.id,result:message.params});break;
    case 'test/request':reply({id:'host-request',method:'item/commandExecution/requestApproval',params:{}});reply({id:message.id,result:{}});break;
    case 'test/timeout':break;
    case 'test/start':reply({method:'turn/started',params:{threadId:'test',turn:{id:'turn1'}}});reply({id:message.id,result:{}});break;
    case 'test/finish':reply({method:'turn/completed',params:{threadId:'test',turn:{id:'turn1'}}});reply({id:message.id,result:{}});break;
  }
});
