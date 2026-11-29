#!/usr/bin/env node
// Read sensor.v1 NDJSON on stdin, emit one artistic state for each sample packet.
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {createInstrument} from '../src/instrument.js';
import {createReceiver} from '../src/protocol.js';
const lines=createInterface({input:process.stdin,crlfDelay:Infinity});
let engine,output,lineNumber=0,finished=false;
const receive=createReceiver({
  hello(config){engine=createInstrument(config);},
  samples(packet){engine.push(packet);output=engine.output();},
  end(){finished=true;}
});
try{
  for await(const line of lines){
    lineNumber++;
    if(!line.trim())continue;
    output=null;
    receive(JSON.parse(line));
    if(output&&!process.stdout.write(JSON.stringify(output)+'\n'))await once(process.stdout,'drain');
  }
  if(!finished)throw Error('Expected a sensor.v1 end packet.');
}catch(error){
  process.stderr.write('Input line '+lineNumber+': '+error.message+'\n');
  process.exitCode=1;lines.close();
}
