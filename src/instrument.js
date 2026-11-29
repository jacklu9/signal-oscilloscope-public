// Portable signal-to-control engine. No browser, GPU, audio device or wall clock.
import {createStream} from './stream-input.js';
import {dreamInputs,fieldState} from './field.js';
import {liveControls} from './live-sound.js';
import {deriveExpression} from './expression.js';

export function createInstrument(config,profile){
  const stream=createStream(config,profile);
  function poseAt(time){
    const snap=stream.snapshot();
    const t=Math.max(Math.max(0,snap.time-17),Math.min(snap.time,time));
    const frame=t===snap.time?snap.frame:snap.readFrame(t);
    frame.traces=t===snap.time?snap.traces:snap.tracesAt(t);
    return fieldState(dreamInputs(frame,snap.readFrame,t),t,Infinity);
  }
  function output(){
    const snap=stream.snapshot(),pose=poseAt(snap.time);
    return {time:snap.time,frame:snap.frame,axis:snap.axisInfo,expression:deriveExpression(snap.frame),
      traces:snap.traces,layers:pose.layers,camera:pose.camera,backgroundTint:pose.backgroundTint,
      voices:liveControls(snap.frame,snap.time>0)};
  }
  return {push:stream.push,snapshot:stream.snapshot,poseAt,output};
}
