import React from 'react';
import {AsteriaIcon} from '../../components/AsteriaIcons.jsx';
import styles from './WindowFrame.module.css';

const symbols = {
  pin:'M14 3l7 7-3 1-4 5-1 4-9-9 4-1 5-4zM9 15l-6 6',
  unpin:'M3 3l18 18M14 4l6 6-4 1M7 10l-3 1 9 9 1-4M9 15l-6 6',
  minimise:'M4 12h16',
  maximise:'M4 4h16v16H4z',
  restore:'M3 8h13v13H3zM8 8V3h13v13h-5',
  layers:'M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5',
  map:'M2 6l7-3 6 3 7-3v15l-7 3-6-3-7 3zM9 3v15M15 6v15',
  clock:'M12 3a9 9 0 1 0 .01 0M12 7v5l4 2',
  hourglass:'M5 3h14M5 21h14M7 3v5l10 8v5M17 3v5L7 16v5M9 7h6M9 18h6',
  compass:'M12 3a9 9 0 1 0 .01 0M16 8l-3 5-5 3 3-5z',
  globe:'M12 3a9 9 0 1 0 .01 0M3 12h18M12 3q-8 9 0 18 8-9 0-18',
  flame:'M12 2Q13 7 8 11L6 8C-1 20 14 25 19 17Q22 11 12 2ZM12 13Q18 19 12 21Q7 19 12 13Z',
  heart:'M12 21 4 13C-2 5 8 0 12 7C16 0 26 5 20 13ZM5 12h4l2-3 3 7 2-4h3',
  die:'M12 2l10 7-4 11H6L2 9zM12 2L6 20l16-11H2l16 11z',
  sound:'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8M19 4q8 8 0 16',
  screen:'M2 4h20v13H2zM8 21h8M12 17v4',
  hammer:'M3 20 14 9M11 4l3-2 8 8-3 3-3-3-2 2-5-5Z',
  waves:'M2 7q5-4 10 0t10 0M2 12q5-4 10 0t10 0M2 17q5-4 10 0t10 0',
  enemy:'M6 15a8 8 0 1 1 12 0v5H6zM9 17v3M15 17v3M7 10l3 2M17 10l-3 2',
  scroll:'M6 3h13a2 2 0 0 1 0 4h-3M16 19V6a3 3 0 0 1 3-3M6 3a2 2 0 0 0-2 2v12M2 17h11a2 2 0 1 0 4 0M2 17q0 4 3 4h10M7 8h6M7 12h6',
  sun:'M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',
  gem:'M2 9l5-6h10l5 6-10 12zM2 9h20M12 21 8 9l4-6 4 6z',
  sliders:'M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11M8 4h4v4H8zM14 10h4v4h-4zM6 16h4v4H6z',
  eye:'M2 12Q12-3 22 12Q12 27 2 12ZM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  quill:'M3 21 16 8M7 17Q4 7 21 3l-2 7-4 1 2 2q-4 6-10 4Z'
};
const emblems = {
  armour:'armour', quick:'quick', talents:'talents', spells:'spells', conditions:'heart',
  quests:'quest', party:'party', skills:'skills', effects:'sun', specialDamage:'flame',
  rest:'rest', currency:'coin', journal:'journal', shortcutInventory:'bag', shortcutQuest:'scroll',
  shortcutCharacter:'character', shortcutSpells:'soul', shortcutGallery:'gallery', shortcutSettings:'settings',
  combatOverview:'equipment', explorationOverview:'compass', questTracker:'location', inventoryOverview:'inventory',
  worldContext:'globe', battleMap:'map', activityLog:'list', gmResources:'heart',
  requestsOverview:'check', preparedOverview:'layers', quickNotes:'quill', calendarWeather:'sun',
  sessionOverview:'campaign', restRequests:'rest', encounter:'weapon', xp:'xp', loot:'gem',
  magicRewards:'spells', acInspector:'armour', playerManagement:'character', partySummary:'party',
  shortcutQuests:'quest', shortcutNotes:'journal', shortcutEconomy:'coin', shortcutCrafting:'hammer',
  shortcutTools:'settings', shortcutWorld:'map', diceQuick:'die', npcQuick:'soul', soundboardQuick:'sound',
  worldQuick:'location', playerDisplayQuick:'screen', focusModes:'eye', playerManagerQuick:'transfer',
  skillInspector:'skills', resources:'heart', controls:'sliders', initiative:'die', actor:'character',
  setup:'settings', map:'map', history:'scroll', queue:'list', timer:'hourglass', waves:'waves',
  events:'clock', log:'journal', advanced:'talents', prepared:'layers', enemyTracker:'enemy'
};

export function Glyph({name, size=17}) {
  return symbols[name] ?
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={symbols[name]}/>
    </svg> : <AsteriaIcon name={name} size={size}/>;
}

export function WindowEmblem({id}) {
  return <span className={styles.emblem}><Glyph name={emblems[id] || 'dashboard'} size={19}/></span>;
}

// Corners are fixed-size mirrored dies. Only the straight rails stretch.
export const WindowTrim = React.memo(function WindowTrim() {
  return <span className={styles.trim} aria-hidden="true">
    <span className={styles.engraving}>
      {[0,1,2,3].map(index=><svg key={index} width="24" height="24" viewBox="0 0 24 24">
        <path d="M0 24V10L10 0H24M2 17v-6l9-9h6" fill="none" stroke="currentColor"/>
        <path d="M4 7L7 4l2 1-4 4zm6-3 3-1-2 2zM4 10l-1 3 2-2z" fill="currentColor"/>
      </svg>)}
    </span>
  </span>;
});

export function WindowControl({name, label, title=label, ...props}) {
  return <button type="button" data-control={name} aria-label={label} title={title} {...props}>
    <Glyph name={name}/>
  </button>;
}

export const controls = [
  ['pin','Pin','Keep on top'], ['lock','Lock','Prevent moving and resizing'],
  ['minimise','Minimise','Collapse window'], ['maximise','Maximise','Focus window'], ['close','Close','Hide window']
];

export function WindowSample({state, children}) {
  const active=state==='Active', compact=state==='Minimised';
  return <div className={styles.sample} data-window-active={active} data-sample={state}>
    <WindowTrim/>
    <div className={styles.bar}>
      <WindowEmblem id={{Pinned:'location',Locked:'armour',Minimised:'prepared'}[state] || 'setup'}/>
      <strong>{state} window</strong>
      <span className={styles.actions} aria-hidden="true">
        {controls.map(([key])=><span key={key} data-marked={(key==='pin'&&state==='Pinned')||(key==='lock'&&state==='Locked')}>
          <Glyph name={compact && key==='minimise' ? 'restore' : key} size={15}/>
        </span>)}
      </span>
    </div>
    {children && <div className={styles.caption}>{children}</div>}
  </div>;
}
