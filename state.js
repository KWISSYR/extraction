// state.js - per-player runtime state (separate from persisted progression in store.js).
export class PState {
  constructor(id, name, data) {
    this.id = id;
    this.name = name;
    this.data = data;       // persisted progression (live reference owned by Store)
    this.isOwner = false;
    this.god = false;
    this.loc = "hub";       // "hub" | "facility"
    this.deployed = false;  // took part in this round's facility run
    this.alive = true;      // still in the run (false once downed / left behind)
    this.cd = {};           // ability cooldown end ticks
    this.noise = null;      // {pos, until}
    this.lastPos = null;
    this.speed = 0;         // estimated horizontal speed (blocks/s)
    this.weight = 0;
    this.weightDirty = false;
    this.lastUse = 0;       // interaction debounce
    this.joinTick = 0;
    this.lastShop = 0;
    this.noScares = false;
    this.nextScare = 30 * 20;
    this.scareUntil = 0;
    this.shopSig = "";
    this.uiText = "";
    this.seenBy = new Map(); // mobId -> tick it last saw this player inside a closet
    this.autoDeployAt = 0;
    this.resetRound();
  }
  resetRound() {
    this.roundCash = 0;
    this.roundDeposited = 0;
    this.roundItems = 0;
    this.hiValueItems = 0;
    this.damaged = false;
    this.healed = 0;
    this.stuns = 0;
    this.barricades = 0;
    this.scans = 0;
    this.contract = null;
    this.contractDone = false;
    this.deployed = false;
    this.alive = true;
    this.hidden = null;     // { seen:Set<mobId> } while crouched in a closet
    this.inSpot = false;
    this.fxKey = "";
    this.fxLock = 0;
    this.nextPulse = 0;
    this.nextAmbient = 0;
    // end-of-shift summary bookkeeping (progress.js)
    // dread director (director.js)
    this.dread = 0;
    this.nextEvent = 0;
    this.silenceUntil = 0;   // ambient audio is held until this tick
    this.nextBeat = 0;
    this.nextDrone = 0;
    this.nextHuntSilence = 0;
    this.faces = 0;          // jump-scare faces this shift
    this.griefUntil = 0;     // raised dread after a teammate was taken
    this.lastLamp = -1e9;    // last time a lamp event happened near this player
    this.newArts = [];      // artifacts newly logged this shift (names with rarity)
    this.rarestPrev = null; // rarest-artifact record before this shift, set the first time it changes
    this.news = [];         // highlights earned this shift: new artifact, set complete, milestone, new best day
    this.roundArts = 0;     // artifacts newly logged this shift
    this.roundBonus = 0;    // set-bonus cash paid this shift (kept out of roundCash so it doesn't feed the survival bonus)
    this.roundBestHaul = 0; // biggest single deposit this shift
    this.haulPrev = null;   // personal-record haul before this shift, set the first time it is beaten
  }
}
