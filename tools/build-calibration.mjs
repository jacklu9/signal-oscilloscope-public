// Usage: node tools/build-calibration.mjs local-data/reference/profile.json src/calibration.js
import fs from 'node:fs/promises';
const [input,output]=process.argv.slice(2);
if(!input||!output)throw Error('Provide a verified reference profile JSON and an output JS path.');
const p=JSON.parse(await fs.readFile(input,'utf8'));
if(p.referenceDE.length!==30||p.referenceWeights.length!==30)throw Error('Expected 30 verified windows.');
const rows=p.referenceDE.map((de,i)=>({de,weights:p.referenceWeights[i],balance:de[2]-de[4]}));
rows.sort((a,b)=>a.balance-b.balance);
function centres(key){
  const result=[];
  for(let i=0;i<rows.length;i+=3){
    const members=rows.slice(i,i+3);
    result.push(members[0][key].map((_,j)=>members.reduce((s,r)=>s+r[key][j],0)/members.length));
  }
  return result;
}
const calibration={referenceDE:centres('de'),referenceWeights:centres('weights')};
for(const key of ['dictionary','coordinates','headCenter','headScale','deScale','rawScale'])calibration[key]=p[key];
await fs.writeFile(output,'// Pooled model calibration. See docs/method.md and tools/build-calibration.mjs.\nexport default '+JSON.stringify(calibration)+';\n');
