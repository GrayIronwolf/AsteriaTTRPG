import React from 'react';
import {createRoot} from 'react-dom/client';
import {AsteriaDiceTray} from './AsteriaDiceTray.jsx';
import '../styles/advanced-dice.css';

// This is a viewer of a completed roll, without workspace actions or a new die throw.
export function showForgeRoll(record,outcome){
  if(document.querySelector('.forge-dice-dialog'))return;
  const dialog=document.createElement('dialog');
  dialog.className='forge-dice-dialog';
  dialog.setAttribute('aria-label',outcome?'Recorded affinity roll':'Recorded characteristic roll');
  document.body.appendChild(dialog);
  const root=createRoot(dialog);
  const motion=!window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  root.render(<>
    <button type="button" onClick={()=>dialog.close()} autoFocus>Close</button>
    <h2>{record.label}</h2>
    {outcome?<p>{record.expression} · {record.results[0].faces.join(' and ')} · <strong>{outcome}</strong></p>:
      <p>{record.expression} · {record.results[0].faces.join(' + ')} = <strong>{record.total}</strong></p>}
    {motion ? <AsteriaDiceTray record={record} enabled studioManaged windowMode interactionDisabled/>
      : <p>Animation is off because reduced motion is enabled.</p>}
  </>);
  dialog.addEventListener('close',()=>{root.unmount();dialog.remove();},{once:true});
  dialog.showModal();
}
