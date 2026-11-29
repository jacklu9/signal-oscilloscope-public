const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
// Calibration centres interpolate a representation for five-band-only inputs.
export function lookup(de,data) {
  const squared = data.referenceDE.map(row => row.reduce((sum,value,b) =>
    sum + clamp((value-de[b])/data.deScale[b],-1e75,1e75)**2,0));
  const min = Math.min(...squared);
  if (min < 1e-16) return data.referenceWeights[squared.indexOf(min)].slice();
  const inv = squared.map(d => (min/d)**2);
  const total = inv.reduce((a,b)=>a+b,0);
  return data.referenceWeights[0].map((_,k)=>inv.reduce((s,v,i)=>s+v*data.referenceWeights[i][k],0)/total);
}

export function decodeGroups(w,data) {
  return data.coordinates.map((coords,g) => {
    const z = coords.map((c,k) => {
      const h = w.reduce((sum,v,a)=>sum+v*data.dictionary[a][c],0);
      return (h-data.headCenter[g][k])/(1.05*data.headScale[g][k]);
    });
    const max = Math.max(...z);
    const mass = z.map(x=>Math.exp(x-max));
    const sum = mass.reduce((a,b)=>a+b,0);
    return mass.map(x=>x/sum);
  });
}
