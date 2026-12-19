// content.js - every line of story, scene and tutorial text. Edit freely: no logic lives here.
//
// Placeholders (replaced when shown): {name} {day} {quota} {lives} {max} {found} {total} {best}
// Keep NPC beats to 4 short lines or fewer (CFG.STORY.MAX_LINES trims anything longer).
//
// Beat "needs" (all listed conditions must hold; the FIRST unseen beat whose needs are met is told, one per conversation):
//   escapes: n   times the player extracted alive (>=)        found: n    artifacts logged (>=)
//   foundAll: true   every artifact logged                    lost: n     lives the team lost while this player was deployed (>=)
//   resets: n    full resets to Day 1 witnessed (>=)          ms: day     that day milestone earned (5/10/15/20)
//   set: id      rarity set complete (common/uncommon/rare/legendary)     lives: n   team lives left right now is <= n
// A beat with no needs is available immediately. Beat ids are saved per player: never rename or reuse one.

export const CONTENT = {
  // ------------------------------------------------------------------ title room
  title: {
    name: "EXTRACTION",
    prompt: "click to start",
    loading: "loading",
    tapHint: "(or press Space)",
    stillLoading: "Not yet. Something is still being put in place.",
    autoStart: "You waited long enough. The Company has started for you.",
  },

  // ------------------------------------------------------------------ shift-start elevator
  lift: {
    speaker: "THE COMPANY",
    deploying: "DEPLOYING",
    // The announcer reads these in order. Index = tier (0 calm, 1 uneasy, 2 dire). Tier comes from day, team lives and quota size.
    lines: [
      { id: "day", text: [
        "Good morning, Associate! Today is Day {day}. A wonderful day to be productive.",
        "Good morning, Associate. Today is Day {day}. The days are getting longer. Down there, anyway.",
        "Good morning. Day {day}. The Company has stopped counting upward, out of politeness.",
      ] },
      { id: "quota", text: [
        "Your team quota is {quota}. It is only a number!",
        "Your team quota is {quota}. The Company is confident in your weight-bearing capacity.",
        "Quota: {quota}. Please bring all of it. Please bring all of you.",
      ] },
      // lives line: chosen by team lives left (3 = full ... 1 = last). Falls back to the closest entry.
      { id: "lives", byLives: {
        3: "Team lives remaining: {lives} of {max}. Full coverage!",
        2: "Team lives remaining: {lives} of {max}. A gap in coverage has been noted with warmth.",
        1: "Team lives remaining: {lives} of {max}. This is the last one. Please enjoy it.",
      } },
      { id: "close", text: [
        "Please enjoy your deployment.",
        "Please enjoy your deployment. The Company already is.",
        "Deployment is mandatory. Enjoyment is retroactive.",
      ] },
    ],
    // Floor indicator, one array per tier. It walks the list in order and loops. Later tiers skip floors that do not exist.
    floors: [
      ["L", "B1", "B2", "B3", "B4", "B5", "B6"],
      ["L", "B1", "B2", "B4", "B5", "B7", "B8", "B13", "B13", "B21"],
      ["L", "B1", "B3", "B9", "B13", "B-2", "B40", "B0", "B0", "B77", "B??", "B-"],
    ],
    waiting: "the cab is still arriving",
  },

  // ------------------------------------------------------------------ tutorial (one tutorial: flyby.js plays these)
  tutorial: {
    skipHint: "Press X or type !skip to skip the tutorial.",
    done: "Head to the elevator. Good luck.",
    shots: {
      intro:   { title: "BEFORE YOUR FIRST SHIFT...", text: "Watch closely. It will not be explained twice." },
      job:     { title: "YOUR JOB", text: "Collect scrap. Fill the team quota. Get out alive. Fail it and the team loses one of {max} lives." },
      down:    { title: "GOING DOWN", text: "Board this elevator. When the countdown ends, you descend." },
      dark:    { title: "THE DARK", text: "The lights down there are not on your side. Your flashlight is. Stay in the light you carry." },
      scrap:   { title: "PICK UP SCRAP", text: "Walk over it to grab it. Heavier loads slow you down." },
      hide:    { title: "HIDE IN THE WOOD", text: "Step into a wooden closet and CROUCH. Stay down. Stay quiet." },
      noise:   { title: "NOISE", text: "Running and jumping carry. Heavy bags carry further. The Hounds are listening." },
      stare:   { title: "DON'T STARE", text: "If something tall is watching you, look away. Staring gets you marked." },
      back:    { title: "THE WAY BACK", text: "Right-click the diamond elevator to escape with your scrap." },
      cash:    { title: "CASH IT IN", text: "Back on the ship, right-click the gold DROP-OFF before time runs out." },
      aware:   { title: "BE AWARE", text: "You are not alone down there. It listens. Don't run unless you have to." },
    },
  },

  // ------------------------------------------------------------------ the lobby storyteller
  npc: {
    name: "Dobbs",
    prompt: "Talk to Dobbs",
    promptNews: "Talk to Dobbs (he has something to say)",
    label: "DOBBS  -  right-click to talk",
    tooFar: "Dobbs is too far away to hear you. Walk closer.",
    busy: "...",
    hint: "Dobbs has something to say. He's by the east wall of the Safe Zone.",
    journalEmpty: "Dobbs hasn't told you anything yet. Find him in the Safe Zone and click him.",
    journalHeader: "-- WHAT DOBBS HAS TOLD YOU ({n}/{of}) --",
    journalFooter: "(Type !journal any time to read this again.)",
    reread: "(To read what he's told you again: !journal)",
  },

  // Priority order. Each is told once per player, then saved.
  beats: [
    { id: "intro", title: "First meeting", needs: {}, lines: [
      "Oh. A new one. The Company sends them down fresh every morning.",
      "Rules are simple. Fill the quota, come back up, and don't make friends with the walls.",
      "I'm Dobbs. I used to do what you do. Now I hold the lobby. Don't ask who's holding me.",
    ] },
    { id: "first_extract", title: "First extraction", needs: { escapes: 1 }, lines: [
      "You came back up. Good. Most people who write the memos never learn how that feels.",
      "Take the pay. Take the bonus. Don't take the quiet with you. It follows.",
    ] },
    { id: "first_artifact", title: "First artifact", needs: { found: 1 }, lines: [
      "That thing you logged. The Company says 'artifact.' I say it's what the building dropped.",
      "The facility doesn't keep things. It misplaces them. Then it waits to see who comes looking.",
    ] },
    { id: "first_life_lost", title: "First life lost", needs: { lost: 1 }, lines: [
      "Three lives, they say. 'Team lives.' Like you're a pool of them.",
      "Miss the quota and one goes. They don't die. They just stop being on the invoice.",
      "The Hollow walks like you. The Hounds hear you. The Watcher waits for you to look. The Mimic is honest about being a chest. Never trust an honest chest.",
    ] },
    { id: "day_5", title: "Day 5 - Level 1 Archive", needs: { ms: 5 }, lines: [
      "Day 5. Seasoned Temp. The Company has a plaque for that. It's in a drawer.",
      "There's old paper down there. The Level 1 Archive. Somebody filed us before we arrived.",
    ] },
    { id: "set_common", title: "Common set complete", needs: { set: "common" }, lines: [
      "Every common piece. A whole set. The Company will call that 'commitment.'",
      "It's the ordinary things that get under your skin. Wallpaper. Ceiling tiles. Stay boring, kid.",
    ] },
    { id: "day_10", title: "Day 10 - Pump Station", needs: { ms: 10 }, lines: [
      "Day 10. Floor Supervisor. Two promotions, no raises. Classic.",
      "Hear the Pump Station? Nothing's being pumped. It's breathing.",
      "And if the footsteps behind you stop when you turn around, that's the Hollow being polite.",
    ] },
    { id: "set_uncommon", title: "Uncommon set complete", needs: { set: "uncommon" }, lines: [
      "Almond water. Badges with your face. Eleven hours of tape. You've been reading the building's diary.",
      "Nobody wrote it. It writes itself every time we go in.",
    ] },
    { id: "reset", title: "A full reset", needs: { resets: 1 }, lines: [
      "Back to Day 1. They call it a 'recalibration.' Friendlier than 'again.'",
      "You'll remember it. The Company won't. That's the arrangement.",
      "It isn't the first time. Don't count them.",
    ] },
    { id: "day_15", title: "Day 15 - Grand Hotel", needs: { ms: 15 }, lines: [
      "Fifteen. Regional Manager. You outrank the one who hired you.",
      "The Grand Hotel is down there. Ballroom, no ceiling. Don't RSVP.",
    ] },
    { id: "set_rare", title: "Rare set complete", needs: { set: "rare" }, lines: [
      "A floor plan that grows. A respirator that fogs from inside. Pretty warnings.",
      "The Hounds and the Watcher had badges once too. Think about that.",
    ] },
    { id: "day_20", title: "Day 20 - Beyond the Walls", needs: { ms: 20 }, lines: [
      "Day 20. Part of the Furniture. They don't hand that one out lightly.",
      "Past here the walls stop being the edge of things. I don't go there. I have a desk.",
    ] },
    { id: "set_legendary", title: "Legendary set complete", needs: { set: "legendary" }, lines: [
      "The Manager's Key. The Chandelier. The Heart. The Exit that isn't.",
      "You know what the Company does with a full set of legends? Writes it down. That's all.",
    ] },
    { id: "log_complete", title: "The whole log", needs: { foundAll: true }, lines: [
      "Every last artifact. You've emptied the building's pockets.",
      "It'll want them back. Buildings are like that.",
    ] },
    { id: "last_life", title: "One life left", needs: { lives: 1 }, lines: [
      "One life. I know the face a crew makes at one. It's that one. Yours.",
      "Hit the quota or we all start over. Again. You'll be fine. Probably.",
    ] },
  ],

  // Small talk when there is no new beat. Picked at random among those whose needs hold. Same placeholders as beats.
  chatter: [
    { needs: { lives: 1 }, lines: ["One life left, kid. Don't be brave. Be boring."] },
    { needs: { lives: 2 }, lines: ["Two lives. Don't count them. Counting makes them shorter."] },
    { needs: {}, lines: ["Day {day}. Quota's {quota}. The numbers always look friendly on paper."] },
    { needs: { found: 1 }, lines: ["{found} of {total} logged. The rest are down there, being patient."] },
    { needs: { escapes: 1 }, lines: ["Best day so far: {best}. Don't let it go to your head. The building notices."] },
    { needs: {}, lines: ["Hm? Oh. Still here. Still here."] },
    { needs: {}, lines: ["Stay out of the dark, kid. Or stay in it very, very quietly."] },
  ],
};
