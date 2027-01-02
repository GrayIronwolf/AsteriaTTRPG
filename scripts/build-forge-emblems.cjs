// Optional artwork refresh. Adapt the original light-paper emblems to obsidian
// by reversing luminosity and restoring their hues. Keep the originals intact.
const {execFileSync}=require('node:child_process');
const {all}=require('../js/asteria-magic-data.js');
const entries=all.filter(e=>e.image.endsWith('.png')).sort((a,b)=>a.slug.localeCompare(b.slug));
const input=execFileSync('magick',['montage',...entries.map(e=>e.image),'-tile','6x','-geometry','192x192+0+0','miff:-'],{maxBuffer:16000000});
execFileSync('magick',['miff:-','-negate','-modulate','105,130,0','-level','14%,95%,1.42',
  '-strip','-quality','91','assets/magic-elements/forge-emblems.webp'],{input});
