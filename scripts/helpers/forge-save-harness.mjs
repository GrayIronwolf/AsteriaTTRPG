import fs from 'node:fs';
import {doc,getDocFromServer,runTransaction,writeBatch,arrayUnion,serverTimestamp} from 'firebase/firestore';

// Run the actual browser save API against real emulator rules and batches.
export function forgeSaveApi(client,uid='alice') {
  const source=fs.readFileSync('js/firebase-auth.js','utf8');
  const start=source.indexOf('  loadForgeDraft: async function(');
  const end=source.indexOf('\n  },',source.indexOf('  saveCharacter: async function('))+4;
  const dependencies={
    db:client,currentUser:uid?{uid}:null,currentProfile:{characters:[]},
    runTransaction,writeBatch,doc,getDocFromServer,arrayUnion,serverTimestamp,
    saveLocalProfile(){},syncCharacterToCampaigns:async()=>{},reportSyncError(){},console:{warn(){}}
  };
  return Function(...Object.keys(dependencies),'return ({'+source.slice(start,end)+'});')(...Object.values(dependencies));
}
