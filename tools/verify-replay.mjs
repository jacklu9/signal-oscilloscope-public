// Run against a running local server: node tools/verify-replay.mjs --url http://127.0.0.1:8790
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {Readable} from 'node:stream';
import {parseArgs} from 'node:util';
import {createInstrument} from '../src/instrument.js';
import {createReceiver} from '../src/protocol.js';

const root = new URL('../', import.meta.url);
const bands = ['delta', 'theta', 'alpha', 'beta', 'gamma'];
const {values} = parseArgs({options: {url: {type: 'string', default: 'http://127.0.0.1:8790'}}});
const server = new URL(values.url);
if (!['http:', 'https:'].includes(server.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(server.hostname))
  throw Error('Choose the local instrument server, e.g. --url http://127.0.0.1:8790');

async function archived(path, allowedHashes) {
  const file = new URL(path, root);
  assert.equal(file.protocol, 'file:');
  assert(file.href.startsWith(root.href), 'Archive path must stay in the project');
  const bytes = await readFile(file);
  if (allowedHashes) assert(allowedHashes.includes(createHash('sha256').update(bytes).digest('hex')), path+' SHA-256');
  return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
}

async function* events(response) {
  assert.equal(response.status, 200, 'Replay HTTP status');
  assert.match(response.headers.get('content-type') || '', /^text\/event-stream\b/i);
  const lines = createInterface({input: Readable.fromWeb(response.body), crlfDelay: Infinity});
  let type = 'message', data = [];
  for await (const line of lines) {
    if (line === '') {
      if (data.length) yield {type, value: JSON.parse(data.join('\n'))};
      type = 'message'; data = [];
    } else if (line.startsWith('event:')) type = line.slice(6).trimStart();
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  assert.equal(data.length, 0, 'Incomplete final SSE event');
}

async function verify(participant, trial) {
  const [raw, signal, profile] = await Promise.all([
    archived(trial.raw, [trial.rawHash]),
    archived(trial.signal, trial.signalHashes),
    archived(trial.profile, trial.profileHash ? [trial.profileHash] : undefined)
  ]);
  const rate = raw.sampleRate;
  const names = raw.channels.map(channel => channel.name);
  const samples = raw.channels[0].values.length;
  const duration = samples / rate;
  const order = bands.map(band => signal.featureNames.findIndex(name => name.toLowerCase() === band));
  assert(order.every(index => index >= 0), 'Five named canonical bands');
  assert.equal(duration, 30, 'Expected a complete 30-second trial');
  assert.equal(signal.frames.length, duration);
  assert.equal(profile.referenceWeights.length, duration);
  for (const channel of raw.channels) assert.equal(channel.values.length, samples);

  const id = participant.id+'/'+trial.id;
  const url = new URL('/api/replay', server);
  url.searchParams.set('participant', participant.id);
  url.searchParams.set('id', trial.id);
  const response = await fetch(url, {headers: {Accept: 'text/event-stream'}, redirect: 'error', signal: AbortSignal.timeout(75000)});
  let instrument, readyAt = null, elapsed = null, offset = 0, packets = 0, windows = 0, scalarChecks = 0;
  const receive = createReceiver({
    hello(config, packet) {
      assert.equal(packet.streamId, id);
      assert.deepEqual(config, {sampleRate: rate, unit: raw.unit, channels: names});
      instrument = createInstrument({...config, verifiedRaw: raw}, profile);
      assert.equal(instrument.snapshot().time, 0);
      assert.equal(instrument.snapshot().frame.representationSource, 'waiting');
    },
    samples(block, packet) {
      assert(readyAt !== null, 'The listener must start live from sample zero');
      assert.equal(packet.firstSample, offset);
      assert.equal(packet.seq, packets);
      const n = block.channels[0].length, end = offset+n;
      assert(end <= samples, 'Extra samples after the archive');
      // A wire packet may close a window but cannot hide an additional window.
      const completed = Math.floor(end/rate);
      assert(completed === windows || (completed === windows+1 && end === completed*rate), 'Packet crossed a DE boundary');
      for (let ch=0; ch<names.length; ch++) {
        const actual = block.channels[ch], reference = raw.channels[ch].values;
        for (let i=0; i<n; i++) {
          if (actual[i] !== reference[offset+i]) throw Error(id+' '+names[ch]+' differs at sample '+(offset+i));
        }
        scalarChecks += n;
      }
      if (completed > windows) {
        const row = signal.frames[windows];
        assert.equal(row.t, raw.startTime+windows, 'Archive DE window start');
        assert.deepEqual(packet.de, order.map(i => row.values[i]), 'Wire DE row '+windows);
      } else assert.equal(packet.de, undefined, 'Premature DE');
      instrument.push(block);
      const snap = instrument.snapshot(), frame = snap.frame;
      assert.equal(snap.time, end/rate, 'Decoder sample clock');
      const firstKept = Math.round(snap.raw.startTime*rate);
      assert.equal(firstKept+snap.raw.channels[0].values.length, end, 'Rolling trace right edge');
      for (let ch=0; ch<names.length; ch++) {
        const channel = snap.raw.channels[ch];
        assert.equal(channel.name, names[ch]);
        for (let j=Math.max(offset, firstKept); j<end; j++) {
          if (channel.values[j-firstKept] !== raw.channels[ch].values[j]) throw Error(id+' scope sample differs at '+names[ch]+' #'+j);
        }
      }
      if (completed > windows) {
        assert.equal(frame.windowIndex, windows);
        assert.equal(frame.deSource, 'computed');
        assert.equal(frame.representationSource, 'frozen');
        assert.deepEqual(frame.de, packet.de);
        assert.equal(frame.coefficients.length, 32);
        assert.deepEqual(frame.coefficients, profile.referenceWeights[windows], 'Frozen representation at window '+windows);
        windows++;
      } else assert.equal(frame.windowIndex, windows ? windows-1 : null);
      const elapsedSeconds = (performance.now()-readyAt)/1000;
      assert(elapsedSeconds+.75 >= snap.time, 'Replay ran ahead of wall time');
      offset = end;
      packets++;
    },
    end(packet) {
      assert.equal(packet.seq, packets);
      assert.equal(packet.nextSample, samples);
      assert.equal(offset, samples);
      assert.equal(windows, duration);
      assert.equal(scalarChecks, samples*names.length);
      assert.equal(instrument.snapshot().time, duration);
      elapsed = (performance.now()-readyAt)/1000;
    }
  });
  for await (const event of events(response)) {
    if (event.type === 'ready') {
      assert(instrument && readyAt === null && offset === 0, 'Unexpected seek/restart');
      assert.equal(event.value.nextSample, 0);
      readyAt = performance.now();
    } else {
      assert.equal(event.type, 'message', 'Unexpected replay event: '+event.type);
      receive(event.value);
    }
  }
  assert(elapsed !== null, 'EOF before end, received '+offset+' / '+samples+' sampling instants in '+packets+' packets');
  return {trial:id, channels:names.join(', '), rateHz:rate, samplePairs:offset, checkedVoltages:scalarChecks,
    seconds:duration, samplePackets:packets, deWindows:windows, checkedCoefficients:32*windows, wallSeconds:+elapsed.toFixed(3)};
}

const response = await fetch(new URL('/api/catalog', server));
assert.equal(response.status, 200, 'Catalogue HTTP status');
const catalog = await response.json();
assert.equal(catalog.version, 1);
const trials = catalog.participants.flatMap(person => person.trials.filter(t => t.profile).map(trial => ({person,trial})));
assert(trials.length, 'The local catalogue contains no archived profiles');
const results = await Promise.allSettled(trials.map(({person,trial}) => verify(person,trial)));
for (const [i,result] of results.entries()) {
  if (result.status === 'fulfilled') console.log(JSON.stringify(result.value));
  else {
    console.error(trials[i].person.id+'/'+trials[i].trial.id+':', result.reason);
    process.exitCode = 1;
  }
}
