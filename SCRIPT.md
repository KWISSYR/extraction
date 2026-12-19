# SCRIPT - every line of scene, tutorial and story text (generated from content.js)

## Title room
- Title: EXTRACTION
- Loading: loading...
- Ready: click to start

## Shift-start elevator (THE COMPANY, voice 'mechanical')
Tiers: 0 calm (early days, full lives), 1 uneasy, 2 dire (later days / fewer lives / heavy quota).

- tier 0: "Good morning, Associate! Today is Day 8. A wonderful day to be productive."
- tier 1: "Good morning, Associate. Today is Day 8. The days are getting longer. Down there, anyway."
- tier 2: "Good morning. Day 8. The Company has stopped counting upward, out of politeness."
- tier 0: "Your team quota is $3,600. It is only a number!"
- tier 1: "Your team quota is $3,600. The Company is confident in your weight-bearing capacity."
- tier 2: "Quota: $3,600. Please bring all of it. Please bring all of you."
- lives=1: "Team lives remaining: 1 of 3. This is the last one. Please enjoy it."
- lives=2: "Team lives remaining: 2 of 3. A gap in coverage has been noted with warmth."
- lives=3: "Team lives remaining: 3 of 3. Full coverage!"
- tier 0: "Please enjoy your deployment."
- tier 1: "Please enjoy your deployment. The Company already is."
- tier 2: "Deployment is mandatory. Enjoyment is retroactive."

Floor indicator by tier:
- tier 0: L  B1  B2  B3  B4  B5  B6
- tier 1: L  B1  B2  B4  B5  B7  B8  B13  B13  B21
- tier 2: L  B1  B3  B9  B13  B-2  B40  B0  B0  B77  B??  B-

## Tutorial (one tutorial; shots in order of flyby.js)
- intro: **BEFORE YOUR FIRST SHIFT...** - Watch closely. It will not be explained twice.
- job: **YOUR JOB** - Collect scrap. Fill the team quota. Get out alive. Fail it and the team loses one of 3 lives.
- down: **GOING DOWN** - Board this elevator. When the countdown ends, you descend.
- dark: **THE DARK** - The lights down there are not on your side. Your flashlight is. Stay in the light you carry.
- scrap: **PICK UP SCRAP** - Walk over it to grab it. Heavier loads slow you down.
- hide: **HIDE IN THE WOOD** - Step into a wooden closet and CROUCH. Stay down. Stay quiet.
- noise: **NOISE** - Running and jumping carry. Heavy bags carry further. The Hounds are listening.
- stare: **DON'T STARE** - If something tall is watching you, look away. Staring gets you marked.
- back: **THE WAY BACK** - Right-click the diamond elevator to escape with your scrap.
- cash: **CASH IT IN** - Back on the ship, right-click the gold DROP-OFF before time runs out.
- aware: **BE AWARE** - You are not alone down there. It listens. Don't run unless you have to.

## Dobbs (lobby NPC) - beats, in priority order, each told once per player

### First meeting  [id: intro]  trigger: none (first meeting)
> Oh. A new one. The Company sends them down fresh every morning.
>
> Rules are simple. Fill the quota, come back up, and don't make friends with the walls.
>
> I'm Dobbs. I used to do what you do. Now I hold the lobby. Don't ask who's holding me.
>

### First extraction  [id: first_extract]  trigger: escapes=1
> You came back up. Good. Most people who write the memos never learn how that feels.
>
> Take the pay. Take the bonus. Don't take the quiet with you. It follows.
>

### First artifact  [id: first_artifact]  trigger: found=1
> That thing you logged. The Company says 'artifact.' I say it's what the building dropped.
>
> The facility doesn't keep things. It misplaces them. Then it waits to see who comes looking.
>

### First life lost  [id: first_life_lost]  trigger: lost=1
> Three lives, they say. 'Team lives.' Like you're a pool of them.
>
> Miss the quota and one goes. They don't die. They just stop being on the invoice.
>
> The Hollow walks like you. The Hounds hear you. The Watcher waits for you to look. The Mimic is honest about being a chest. Never trust an honest chest.
>

### Day 5 - Level 1 Archive  [id: day_5]  trigger: ms=5
> Day 5. Seasoned Temp. The Company has a plaque for that. It's in a drawer.
>
> There's old paper down there. The Level 1 Archive. Somebody filed us before we arrived.
>

### Common set complete  [id: set_common]  trigger: set=common
> Every common piece. A whole set. The Company will call that 'commitment.'
>
> It's the ordinary things that get under your skin. Wallpaper. Ceiling tiles. Stay boring, kid.
>

### Day 10 - Pump Station  [id: day_10]  trigger: ms=10
> Day 10. Floor Supervisor. Two promotions, no raises. Classic.
>
> Hear the Pump Station? Nothing's being pumped. It's breathing.
>
> And if the footsteps behind you stop when you turn around, that's the Hollow being polite.
>

### Uncommon set complete  [id: set_uncommon]  trigger: set=uncommon
> Almond water. Badges with your face. Eleven hours of tape. You've been reading the building's diary.
>
> Nobody wrote it. It writes itself every time we go in.
>

### A full reset  [id: reset]  trigger: resets=1
> Back to Day 1. They call it a 'recalibration.' Friendlier than 'again.'
>
> You'll remember it. The Company won't. That's the arrangement.
>
> It isn't the first time. Don't count them.
>

### Day 15 - Grand Hotel  [id: day_15]  trigger: ms=15
> Fifteen. Regional Manager. You outrank the one who hired you.
>
> The Grand Hotel is down there. Ballroom, no ceiling. Don't RSVP.
>

### Rare set complete  [id: set_rare]  trigger: set=rare
> A floor plan that grows. A respirator that fogs from inside. Pretty warnings.
>
> The Hounds and the Watcher had badges once too. Think about that.
>

### Day 20 - Beyond the Walls  [id: day_20]  trigger: ms=20
> Day 20. Part of the Furniture. They don't hand that one out lightly.
>
> Past here the walls stop being the edge of things. I don't go there. I have a desk.
>

### Legendary set complete  [id: set_legendary]  trigger: set=legendary
> The Manager's Key. The Chandelier. The Heart. The Exit that isn't.
>
> You know what the Company does with a full set of legends? Writes it down. That's all.
>

### The whole log  [id: log_complete]  trigger: foundAll=true
> Every last artifact. You've emptied the building's pockets.
>
> It'll want them back. Buildings are like that.
>

### One life left  [id: last_life]  trigger: lives=1
> One life. I know the face a crew makes at one. It's that one. Yours.
>
> Hit the quota or we all start over. Again. You'll be fine. Probably.
>

## Dobbs small talk (when there is no new beat)
- [lives=1] One life left, kid. Don't be brave. Be boring.
- [lives=2] Two lives. Don't count them. Counting makes them shorter.
- [none (first meeting)] Day {day}. Quota's {quota}. The numbers always look friendly on paper.
- [found=1] {found} of {total} logged. The rest are down there, being patient.
- [escapes=1] Best day so far: {best}. Don't let it go to your head. The building notices.
- [none (first meeting)] Hm? Oh. Still here. Still here.
- [none (first meeting)] Stay out of the dark, kid. Or stay in it very, very quietly.
