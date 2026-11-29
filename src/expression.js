// Nine authored performance colours. Their names describe musical intentions.
// Only measured features enter deriveExpression; track titles and story axes do not.
const clamp = (value, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, value));
const unitThird = 1 / 3;
function smooth(value) {
  const x = clamp(value);
  return x * x * (3 - 2 * x);
}
function srgbToLinear(x) {
  const v = x / 255;
  return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
}

// MIDI pitches, interval vocabulary and articulation are score materials.
// The sampler runs all nine parts; the measured mixture sets their audible balance.
// A null is a rest. The unit is signal seconds per step, independent of frame rate.
const vocabulary = {
  joy:         ['Major · rising',       [255,199, 77], 0,'harp', .32,[62,66,69,71,74,null,69,null],         .46,.015,.15,  .72],
  inspiration: ['Major sixth & ninth',  [255,159, 83], 1,'a',   1.28,[66,69,71,76,74,71,69,66],             .38,.12, .42,  .96],
  amusement:   ['Pentatonic syncopation',[255,105,154],2,'bell', .24,[null,74,78,null,81,78,null,76],       .30,.009,.11,  .66],
  tenderness:  ['Major · rocking thirds',[255,165,184],4,'b',   1.28,[66,62,69,66,71,69,66,62],             .32,.18, .40,  .90],
  neutral:     ['Open fifth',           [145,161,172], 2,'bell', .96,[62,null,69,null],                    .18,.08, .32,  .80],
  anger:       ['Phrygian low pulse',   [255, 69, 46], 0,'reed', .32,[50,50,53,51,50,null,57,53],          .40,.012,.14,  .61],
  fear:        ['High semitone tremolo',[171,112,252], 2,'bell', .24,[81,null,82,81,77,null,76,null],      .26,.025,.10,  .64],
  disgust:     ['Chromatic descent',    [ 79,169,119], 4,'b',    .80,[58,57,56,null,53,51,50,null],        .38,.16, .32,  .82],
  sadness:     ['Minor · falling',      [ 92,146,244], 1,'a',   1.28,[69,65,64,62,60,57,60,62],             .38,.15, .40,  .93]
};
export const expressions = Object.fromEntries(Object.entries(vocabulary).map(([id, row]) => {
  const [mode, swatch, stem, instrument, step, notes, gain, attack, decay, gate] = row;
  return [id, {id, mode, swatch, linearColor:swatch.map(srgbToLinear),
    stem, instrument, step, notes, gain, attack, decay, gate}];
}));

function groupFocus(groups) {
  // Normalized concentration is zero for three equal shares and one for a single share.
  let entropy = 0;
  for (const group of groups) for (const x of group) if (x > 0) entropy -= x * Math.log(x);
  return clamp(1 - entropy / (3 * Math.log(3)));
}

export function deriveExpression(frame) {
  const [voice,tone,space] = frame.groups;
  const motion = clamp(frame.motionMean ?? frame.rawTexture);
  const measured = frame.windowIndex != null && frame.representationSource !== 'unavailable';
  const resolution = measured ? frame.bandsAvailable.filter(Boolean).length / 5 : 0;
  const flat = measured && frame.de.every((value,i) => !frame.bandsAvailable[i] || value < -12)
    && frame.rawTexture < .00001 && motion < .00001;
  const focus = groupFocus(frame.groups);
  const bandTilt = resolution && frame.bandsAvailable[2] && frame.bandsAvailable[4]
    ? Math.tanh((frame.de[4] - frame.de[2]) / .75) : 0;
  const drive = .74 * motion + .26 * (.5 + .5 * bandTilt);
  const edge = Math.abs(2 * drive - 1);
  const divergence = smooth((.70 * edge + .30 * focus - .18) / .62);
  const hot = smooth((drive - .32) / .36);
  const neutral = 1 - resolution + resolution * .06 * (1 - focus);
  const coloured = flat ? 0 : 1 - neutral;
  const pressure = resolution ? divergence * hot : unitThird;
  const withdrawal = resolution ? divergence * (1 - hot) : unitThird;
  const warmth = resolution ? 1 - divergence : unitThird;
  const intensity = flat ? 0 : clamp((.53 * motion + .29 * focus + .18 * edge) * (.30 + .70 * resolution));

  // Spatial focus splits forward attacks from suspended treble. The timbre
  // group's third share splits a hollow semitone descent from a minor cadence.
  const forward = clamp(.48 + .74 * (space[0] - space[2]), .08, .94);
  const hollow = .14 + .78 * tone[2];
  const warmParts = [
    .20 + 1.90 * motion + 1.10 * tone[1],
    .60 + .95 * (1 - focus) + .80 * space[2],
    .08 + 2.80 * voice[2] * (.40 + motion),
    .10 + 1.40 * (1 - motion) + 1.15 * tone[2]
  ];
  const total = warmParts.reduce((a,b) => a+b);
  const warmShare = warmParts.map(x => coloured * warmth * x / total);
  const mixture = {joy:warmShare[0], inspiration:warmShare[1], amusement:warmShare[2], tenderness:warmShare[3],
    neutral:1-coloured, anger:coloured*pressure*forward, fear:coloured*pressure*(1-forward),
    disgust:coloured*withdrawal*hollow, sadness:coloured*withdrawal*(1-hollow)};
  const pigment = [0,0,0];
  let dominant = 'neutral';
  for (const [id,weight] of Object.entries(mixture)) {
    if (weight > mixture[dominant]) dominant = id;
    for (let i=0;i<3;i++) pigment[i] += weight * expressions[id].linearColor[i];
  }
  const roughness = clamp((.07 + .70*pressure + .25*withdrawal)*resolution);
  const brightness = clamp(.30 + .34*warmth + .22*pressure + .14*motion);
  return {warmth,pressure,withdrawal,intensity,resolution,brightness,roughness,drive,focus,
    mixture,pigment,mode:expressions[dominant].mode,silent:flat};
}
