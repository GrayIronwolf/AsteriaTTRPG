import React, {useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {DEFAULT_COLOUR, FRAME_THEMES, HIGHLIGHT_STYLES, SWATCH_LIMIT,
  appearanceTokens, colourToHsv, frameTokens, hsvToColour, normalizeWindowAppearance, parseColour} from './windowAppearance.mjs';
import {Glyph, WindowSample, WindowTrim, controls} from './WindowFrame.jsx';
import styles from './WindowAppearance.module.css';

const quick = ['#8729FF','#0087FF','#00B8A2','#59D000','#FFE32B','#FF840D','#EF271B','#FC54AE','#FFFFFF',
  '#C396F8','#9DBDFF','#8FEEFF','#B5F392','#FFE494','#FFB896','#FF99CF','#8793A9','#111318'];
const reference = ['Off','Subtle','Medium','Strong','Maximum'];
const navigation = [
  ['general','settings','Canvas Preferences'], ['window','layers','Window Appearance'],
  ['background','grid','Grid & Background'], ['navigation','compass','Navigation'],
  ['management','sliders','Window Management'], ['advanced','eye','Advanced']
];

function Choice({chosen, onClick, children, label}) {
  return <button type="button" aria-label={label} aria-pressed={chosen} className={styles.choice} onClick={onClick}>
    {children}<span>{label}</span>
    {chosen && <i aria-hidden="true"><Glyph name="check" size={15}/></i>}
  </button>;
}

function ColourPicker({colour, swatches, patch, hex, setHex}) {
  const [hsv, setHsv] = useState(()=>colourToHsv(colour));
  const error = useId();
  const invalid = !parseColour(hex);
  const choose = (next, coords=colourToHsv(next,hsv.h)) => {
    setHsv(coords);
    setHex(next);
    patch({colour:next});
  };
  const adjust = changes => {
    const next={...hsv,...changes};
    choose(hsvToColour(next), next);
  };
  const track = ring => {
    const point = e => {
      const rect=e.currentTarget.getBoundingClientRect();
      const x=(e.clientX-rect.left)/rect.width, y=(e.clientY-rect.top)/rect.height;
      const unit=n=>Math.max(0,Math.min(1,n));
      if (ring) adjust({h:(Math.atan2(x-.5,.5-y)*180/Math.PI+360)%360});
      else adjust({s:unit(x),v:1-unit(y)});
    };
    return {
      onPointerDown:e=>{
        if (!e.isPrimary || e.button!==0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        point(e);
      },
      onPointerMove:e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)) point(e);}
    };
  };
  const swatch = code => <button type="button" key={code} style={{'--chip':code}}
    aria-label={'Choose '+code} title={code} aria-pressed={code===colour} onClick={()=>choose(code)}/>;
  return <div className={styles.colours}>
    <div className={styles.wheel} aria-hidden="true" style={{'--hue':hsv.h+'deg'}}>
      <div className={styles.ring} {...track(true)}><i/></div>
      <div className={styles.square} {...track(false)}>
        <i style={{left:hsv.s*100+'%',top:(1-hsv.v)*100+'%'}}/>
      </div>
    </div>
    <div className={styles.palette}>
      <div>Quick Colours</div>
      <div className={styles.swatches}>{quick.map(swatch)}</div>
      <div className={styles.custom}>
        <span>Custom</span>
        {swatches.map(swatch)}
        {swatches.includes(colour) ?
          <button type="button" title="Remove selected swatch" aria-label="Remove selected swatch"
            onClick={()=>patch({swatches:swatches.filter(code=>code!==colour)})}><Glyph name="minimise"/></button> :
          <button type="button" disabled={invalid || swatches.length>=SWATCH_LIMIT}
            title="Save current colour as a swatch" aria-label="Save custom swatch"
            onClick={()=>patch({swatches:[...swatches,colour]})}><Glyph name="plus"/></button>}
      </div>
      {swatches.length>=SWATCH_LIMIT && <small>Select a saved swatch to remove it.</small>}
      <div className={styles.hex}>
        <label>Hex <input type="text" aria-label="Hex colour" value={hex} autoComplete="off" spellCheck="false"
          aria-invalid={invalid} aria-describedby={invalid?error:undefined}
          onChange={e=>{
            const raw=e.target.value, parsed=parseColour(raw);
            setHex(raw);
            if (parsed) {setHsv(colourToHsv(parsed,hsv.h));patch({colour:parsed});}
          }} onBlur={()=>{if(!invalid)setHex(colour);}}/></label>
        <span style={{'--chip':colour}} title={colour} aria-label={'Current colour '+colour} role="img"/>
        <button type="button" aria-label="Reset highlight colour" title="Reset highlight colour"
          onClick={()=>choose(DEFAULT_COLOUR)}><Glyph name="undo"/></button>
      </div>
      {invalid && <small role="alert" id={error}>Use three or six hex digits, e.g. #9B4DFF.</small>}
    </div>
    <div className={styles.channels}>
      {[['h','Hue',360],['s','Saturation',100],['v','Brightness',100]].map(([key,label,max])=>{
        const value=Math.round(hsv[key]*(key==='h'?1:100));
        return <label key={key}>{label} <span>{value}{key==='h'?'°':'%'}</span>
          <input type="range" aria-label={label} min="0" max={max} value={value}
            onChange={e=>adjust({[key]:Number(e.target.value)/(key==='h'?1:100)})}/>
        </label>;
      })}
    </div>
  </div>;
}

function Samples({value}) {
  return <aside className={styles.preview} aria-label="Live Preview" data-window-theme={value.theme}
    data-highlight-style={value.style} style={appearanceTokens(value)}>
    <h3>Live Preview</h3>
    <WindowSample state="Active">Your selected highlight colour, style and intensity.</WindowSample>
    <WindowSample state="Inactive">The frame when another window is selected.</WindowSample>
    <WindowSample state="Pinned">Stays above unpinned windows.</WindowSample>
    <WindowSample state="Locked">Position and size are locked.</WindowSample>
    <WindowSample state="Minimised"/>
    <section>
      <h3>Window Control Reference</h3>
      <div className={styles.legend}>{controls.map(([icon,name,description])=>
        <div key={name}><span><Glyph name={icon} size={22}/></span><b>{name}</b>{description}</div>)}</div>
    </section>
  </aside>;
}

function Editor({initial, onApply, onExit}) {
  const [draft,setDraft]=useState(initial);
  const [hex,setHex]=useState(initial.colour);
  const [pickerKey,setPickerKey]=useState(0);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const patch=change=>setDraft(current=>({...current,...change}));
  const dialog=useRef(null);
  const label=useId();
  useEffect(()=>{
    const node=dialog.current;
    node.showModal();
    return ()=>node.close();
  },[]);
  const reset=()=>{
    setDraft(normalizeWindowAppearance());
    setHex(DEFAULT_COLOUR);
    setPickerKey(n=>n+1);
    setError('');
  };
  const save=async()=>{
    if(pending || !parseColour(hex))return;
    setPending(true);
    const result=await onApply(draft);
    if(!dialog.current)return;
    if(result?.ok===false){
      setError(result.error || 'Could not save window appearance. Try again.');
      setPending(false);
    }else onExit();
  };
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={label} data-canvas-ui
    onKeyDown={e=>{if(e.key==='Escape')e.stopPropagation();}}
    onCancel={e=>{e.preventDefault();if(!pending)onExit();}}>
    <div className={styles.shell} style={frameTokens(FRAME_THEMES[0])}>
      <WindowTrim/>
      <header className={styles.title}>
        <Glyph name="settings" size={28}/> Canvas Settings
        <button type="button" disabled={pending} onClick={()=>onExit()} aria-label="Close Window Appearance"><Glyph name="close" size={23}/></button>
      </header>
      <div className={styles.body}>
        <nav aria-label="Canvas Settings"><div>
          {navigation.map(([id,icon,name])=>
            <button type="button" key={id} disabled={pending} aria-current={id==='window'?'page':undefined}
              onClick={()=>{if(id!=='window')onExit(id);}}><Glyph name={icon} size={20}/>{name}</button>)}
        </div></nav>
        <div className={styles.compactSample} aria-hidden="true" data-window-theme={draft.theme}
          data-highlight-style={draft.style} style={appearanceTokens(draft)}>
          <WindowSample state="Active"/>
        </div>
        <div className={styles.editor}>
          <div className={styles.heading}>
            <h2 id={label}>Window Appearance</h2>
            <p>Customise the look and feel of all windows on this canvas.</p>
          </div>
          <fieldset disabled={pending}>
            <legend>Frame Theme <small>(applies to all windows)</small></legend>
            <div className={styles.themes}>{FRAME_THEMES.map(theme=>
              <Choice key={theme.id} chosen={theme.id===draft.theme} label={theme.name} onClick={()=>patch({theme:theme.id})}>
                <div className={styles.illustration} data-window-theme={theme.id} style={frameTokens(theme)}>
                  <div><WindowTrim/></div>
                </div>
              </Choice>)}</div>
          </fieldset>
          <fieldset disabled={pending}>
            <legend>Active Highlight Colour</legend>
            <ColourPicker key={pickerKey} {...draft} patch={patch} hex={hex} setHex={setHex}/>
          </fieldset>
          <fieldset disabled={pending}>
            <legend>Highlight Style</legend>
            <div className={styles.styles} style={{'--aw-colour':draft.colour}}>
              {HIGHLIGHT_STYLES.map(style=>
                <Choice key={style} chosen={style===draft.style} label={style} onClick={()=>patch({style})}>
                  <div data-style-sample={style} className={styles.light}><span/></div>
                </Choice>)}
            </div>
          </fieldset>
          <fieldset disabled={pending}>
            <legend>Highlight Intensity</legend>
            <div className={styles.intensity}>
              <input type="range" min="0" max="100" step="1" value={draft.intensity} aria-label="Highlight intensity"
                aria-valuetext={draft.intensity+'%'} style={{'--fill':draft.intensity+'%'}}
                onChange={e=>patch({intensity:Number(e.target.value)})}/>
              <output>{draft.intensity}%</output>
              <div>{reference.map((name,i)=><span key={name}>{i*25}%<br/>{name}</span>)}</div>
            </div>
          </fieldset>
        </div>
        <Samples value={draft}/>
      </div>
      <footer className={styles.footer}>
        {error && <div role="alert">{error}</div>}
        <button type="button" disabled={pending} onClick={reset}><Glyph name="undo"/> Reset to Defaults</button>
        <button type="button" disabled={pending} onClick={()=>onExit()}>Cancel</button>
        <button type="button" disabled={pending||!parseColour(hex)} onClick={save}>
          <Glyph name="check"/>{pending?'Saving…':'Apply Changes'}
        </button>
      </footer>
    </div>
  </dialog>;
}

// Mount only while editing. Pointer updates stay local, with no canvas renders,
// layout writes or Firebase subscriptions until Apply Changes.
export function WindowAppearance({value,disabled,onApply}) {
  const [open,setOpen]=useState(false);
  const trigger=useRef(null);
  const exit=section=>{
    setOpen(false);
    const link=trigger.current;
    const target=section && link?.closest('details')?.querySelector('[data-setting-group="'+section+'"]');
    // Native modal focus containment is released after the close commit.
    requestAnimationFrame(()=>{
      if(target){
        target.focus({preventScroll:true});
        target.scrollIntoView({block:'nearest'});
      }else link?.focus();
    });
  };
  return <>
    <button type="button" ref={trigger} className={styles.trigger} disabled={disabled}
      aria-haspopup="dialog" onClick={()=>setOpen(true)}><Glyph name="layers"/>Window Appearance<Glyph name="chevronRight"/></button>
    {open && createPortal(<Editor initial={value} onApply={onApply} onExit={exit}/>,document.body)}
  </>;
}
