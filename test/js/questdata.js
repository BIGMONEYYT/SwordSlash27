// SwordSlash 27 RPG — questdata.js [play]: the words and numbers of daily quests, weekly quests, deeds, the Codex and the looks shop.
// Quest goal: { ev, n, ...filter }. ev = something quests.js counts (kill, finish, parry, crit, skill, vault, gather, find, letter, talk, activity, salvage, upgrade, gold, streak, quick, boss).
// Filter values must match the event's data; mode 'max' keeps the best value instead of adding up.
// Text: {n} amount, {enemy} {floor} {boss} {to} names, {name} the player.

/* ================= daily quests ================= */
// kill quests, one per creature: [who asks, title, what they say]
export const HUNTS = {
  mossling: ['v4', 'Small and Rude', 'Mosslings again! They took a whole tray of buns and left the raisins. Teach them some manners.'],
  bramblehog: ['armorShop', 'Hogs at the Fence', 'Bramblehogs keep testing the old fence line in Mossfall. Thin them out before it gives.'],
  thornwolf: ['guardA', 'Eyes in the Brush', 'The wolves are hunting closer to the Gate every week. Break up the packs for us.'],
  mossbear: ['v3', 'The Bear Necessity', 'There is a bear sleeping on my old fishing path. Wake it for me. From the front, if you like trouble.'],
  ashcrawler: ['forge', 'Shell Collection', 'HA! Ashcrawler shells make the best forge bricks. Crack a few open and I will find the pieces!'],
  cinderimp: ['courier', 'Imp-possible!', 'The imps throw sparks at letters! At LETTERS! Can you go and be scary at them?'],
  slagbrute: ['forge', 'Heavy Metal', 'Slag Brutes. Good iron, bad manners. Knock some over for old Brannoc!'],
  frostfang: ['v1', 'A Cold Nose', 'I heard howling. Snowy howling. Would you please make there be less of it?'],
  rimesentinel: ['guardB', 'Knock, Knock', 'Rime Sentinels hide behind their guard all day. Go round it, and tell me the face they made.'],
  snowhusk: ['armorShop', 'Winter Coats', 'A Snowhusk hits like a falling door. If your straps hold against a few of those, they hold against anything.'],
  boglurker: ['v2', 'Something in the Water', 'They say the Lurkers whisper. I would love to know what about. Failing that, fewer of them will do.'],
  reedwraith: ['v1', 'Rustling', 'It rustles. There is no wind down there and it RUSTLES. Please. Make it stop rustling.'],
  mirefang: ['v3', 'Old Snapper', 'One of those crocs had my best boot, forty years ago. Give them my regards.'],
  galeharpy: ['courier', 'Featherweights', 'Harpies are the only thing faster than me. That is NOT allowed. Fix it!'],
  stormknight: ['guardA', 'Fallen Watch', 'The Storm Knights were guards once, like us. Give them their rest, and do it properly.'],
  thundergolem: ['forge', 'Loud Neighbours', 'A Thunder Golem! Louder than ME! There is only room for one, friend. Off you go!'],
};
export const HUNT_N = { mossbear: 2, slagbrute: 5, snowhusk: 5, thundergolem: 5, boglurker: 6, mirefang: 6, stormknight: 6, rimesentinel: 6 };
// weapon practice: [who, title, text]
export const ARMS = {
  sword: ['guardA', 'Sword Drill', 'Back to basics. Take a plain sword out today and win with it.'],
  greatsword: ['guardB', 'Two Hands, One Problem', 'Take a greatsword. Both hands. Big circles. Send me a postcard.'],
  dagger: ['weaponShop', 'Up Close', 'A dagger is a private conversation. Go and have a few of those.'],
  spear: ['armorShop', 'Hold the Line', 'Keep them at the end of a spear today. Distance is the cheapest armour there is.'],
  axe: ['forge', 'Chop, Chop!', 'An axe wants WORK! Do not leave it standing in a corner. Take it out and swing it!'],
  katana: ['weaponShop', 'One Clean Line', 'A katana should whisper, not shout. Show me a day of clean cuts.'],
  rapier: ['v2', 'Point Taken', 'I do love a rapier. So polite, until it is not. Put on a bit of a show for me?'],
};
// everything else. cat: 'skill' | 'town' (every day has one hunt or weapon quest, one skill quest and one from town or the modes)
export const DAILY = [
  // ---- skill
  { id: 'parry', cat: 'skill', who: 'guardA', icon: 'shield', name: 'Steel on Steel', text: 'Meet their weapon with yours as the blow lands. I want to hear it ring.', goal: { ev: 'parry', n: 8 }, line: 'Parry {n} attacks' },
  { id: 'parry2', cat: 'skill', who: 'guardB', icon: 'shield', name: 'Not Today', text: 'Rook bet me you cannot do a lot of parries in one day. I bet him you can. Do not make me polish shields.', goal: { ev: 'parry', n: 15 }, when: (c) => c.level >= 6, line: 'Parry {n} attacks' },
  { id: 'crit', cat: 'skill', who: 'weaponShop', icon: 'target', name: 'Aim Higher', text: 'Anyone can hit a monster. Hit it where it counts: the head, the weak spot.', goal: { ev: 'crit', n: 12 }, line: 'Land {n} critical or head hits' },
  { id: 'fin', cat: 'skill', who: 'v2', icon: 'swords', name: 'A Proper Ending', text: 'I want a story with a good ending. Finish them in style, dear, with one last clean blow.', goal: { ev: 'finish', n: 8 }, line: 'Perform {n} finishing moves' },
  { id: 'finw', cat: 'skill', who: 'weaponShop', icon: 'swords', name: 'Signature Move', text: 'Every weapon says goodbye in its own way. Show the world how the {weapon} does it.', goal: { ev: 'finish', n: 5, weapon: '@weapon' }, line: 'Perform {n} finishing moves with a {weapon}' },
  { id: 'fin2', cat: 'skill', who: 'guardB', icon: 'swords', name: 'Two of a Kind', text: 'Finish a fight with one weapon, then again with another. Variety! It keeps Rook confused.', goal: { ev: 'finishTypes', n: 2, mode: 'max' }, when: (c) => c.types >= 2, line: 'Finishing moves with {n} different weapon types' },
  { id: 'skill', cat: 'skill', who: 'courier', icon: 'star', name: 'Do the Thing!', text: 'You know the thing? Where your weapon goes FWOOSH and glows? Do that! Lots!', goal: { ev: 'skill', n: 12 }, line: 'Use weapon skills {n} times' },
  { id: 'streak', cat: 'skill', who: 'armorShop', icon: 'armor', name: 'Not a Scratch', text: 'The best armour is the hit that never lands. Bring those plates back clean.', goal: { ev: 'streak', n: 5, mode: 'max' }, line: 'Defeat {n} creatures in a row without being hit' },
  { id: 'quick', cat: 'skill', who: 'courier', icon: 'star', name: 'Quick Quick Quick', text: 'Three monsters before I can hop on one leg twelve times. Twelve seconds! Ready? GO!', goal: { ev: 'quick', n: 1 }, line: 'Defeat 3 creatures within 12 seconds' },
  { id: 'fullhp', cat: 'skill', who: 'armorShop', icon: 'heart', name: 'Spotless', text: 'Come back from a fight healthier than Rook after his nap. Win while you are in good shape.', goal: { ev: 'kill', n: 8, healthy: true }, line: 'Defeat {n} creatures while above 80% health' },
  { id: 'big', cat: 'skill', who: 'forge', icon: 'hammer', name: 'Like You Mean It', text: 'No tickling! Full swings! I want to hear them from HERE!', goal: { ev: 'heavy', n: 15 }, line: 'Land {n} full-strength hits' },
  { id: 'elite', cat: 'skill', who: 'guardA', icon: 'skull', name: 'Pick on the Big One', text: 'Any recruit can bully the small ones. Find the toughest creatures in {floor} and go for those.', goal: { ev: 'kill', n: 3, enemy: '@elite' }, line: 'Defeat {n} × {elite} ({floor})' },
  { id: 'boss', cat: 'skill', who: 'guardA', icon: 'skull', name: 'Keep It Down', text: '{boss} is stirring again. The Watch would like it to stop stirring.', goal: { ev: 'boss', n: 1, enemy: '@boss' }, when: (c) => c.beaten >= 1, line: 'Defeat {boss}' },
  // ---- town and country
  { id: 'herbs', cat: 'town', who: 'beginnerShop', icon: 'leaf', name: 'Tea for Everyone', text: 'I am nearly out of {herb}, and nobody wants to see this town without tea. They glow a little, you cannot miss them.', goal: { ev: 'gather', n: 5, floor: '@floor' }, line: 'Pick {n} {herb} in {floor}' },
  { id: 'herbs2', cat: 'town', who: 'v4', icon: 'leaf', name: 'Secret Ingredient', text: 'My honey cakes need {herb}. Do NOT tell Dorsa. It is a secret ingredient. She will tell everyone.', goal: { ev: 'gather', n: 5, floor: '@floor' }, line: 'Pick {n} {herb} in {floor}' },
  { id: 'pages', cat: 'town', who: 'v1', icon: 'scroll', name: 'The Missing Pages', text: 'The wind took three pages of the ledger! They are somewhere on the plaza. I cannot look, I will only find something worse.', goal: { ev: 'find', n: 3 }, line: 'Find {n} lost pages in Emberhold' },
  { id: 'letters', cat: 'town', who: 'courier', icon: 'scroll', name: 'Butterfingers', text: 'Okay so I MAY have dropped some letters. Do not tell anyone! Can you find them before Osric does?', goal: { ev: 'find', n: 3 }, line: 'Find {n} dropped letters in Emberhold' },
  { id: 'buns', cat: 'town', who: 'v4', icon: 'star', name: 'Bun Emergency', text: 'I put three honey buns out to cool and now they are GONE. Rolled away, most likely. They do that.', goal: { ev: 'find', n: 3 }, line: 'Find {n} runaway buns in Emberhold' },
  { id: 'mail1', cat: 'town', who: 'v1', icon: 'scroll', name: 'Very Urgent Paperwork', text: 'Would you hand this form to Brannoc? He laughs at my forms. I would rather he laughed at you.', goal: { ev: 'talk', n: 1, to: 'forge' }, line: 'Talk to Brannoc for Osric' },
  { id: 'mail2', cat: 'town', who: 'v2', icon: 'scroll', name: 'A Little Bird Told Me', text: 'Go and ask Marro about the lady with the blue hat. Watch his ears. They go red.', goal: { ev: 'talk', n: 1, to: 'weaponShop' }, line: 'Talk to Marro Vance for Dorsa' },
  { id: 'mail3', cat: 'town', who: 'forge', icon: 'scroll', name: 'Tell Her They Are Ready', text: 'Sefa has been waiting for these buckles for a month! Tell her they are done! Tell her they are BEAUTIFUL!', goal: { ev: 'talk', n: 1, to: 'armorShop' }, line: 'Talk to Sefa Dun for Brannoc' },
  { id: 'rounds', cat: 'town', who: 'v2', icon: 'person', name: 'Making the Rounds', text: 'A town is its people. Say hello to a few of them today. Then come and tell me EVERYTHING.', goal: { ev: 'talkTo', n: 5, mode: 'max' }, line: 'Talk to {n} different people in Emberhold' },
  { id: 'rounds2', cat: 'town', who: 'v3', icon: 'person', name: 'Good Neighbours', text: 'I am not lonely. I just think somebody should check on the others. All of them. Starting with me.', goal: { ev: 'talkTo', n: 7, mode: 'max' }, line: 'Talk to {n} different people in Emberhold' },
  { id: 'salvage', cat: 'town', who: 'forge', icon: 'hammer', name: 'Spring Cleaning', text: 'Your bag rattles! Throw the junk in my crucible and let us make something SHINY!', goal: { ev: 'salvage', n: 3 }, when: (c) => c.spare >= 3, line: 'Salvage {n} items at The Crucible' },
  { id: 'upgrade', cat: 'town', who: 'forge', icon: 'star', name: 'A Little Better', text: 'One more spark, one more edge. Bring me a crystal and we will make something better than it was yesterday!', goal: { ev: 'upgrade', n: 1 }, when: (c) => c.crystals >= 1, line: 'Upgrade an item at The Crucible' },
  { id: 'gold', cat: 'town', who: 'weaponShop', icon: 'coin', name: 'Honest Work', text: 'Gold in the purse makes a lovely sound. Go and earn some. Then bring it to me, naturally.', goal: { ev: 'gold', n: '@gold' }, line: 'Earn {n} gold from creatures' },
  { id: 'vault', cat: 'town', who: 'courier', icon: 'up', name: 'Jumping Lessons', text: 'You climb things all wrong. No offence! Practise! Hop over some walls and rocks. Crates count!', goal: { ev: 'vault', n: 5 }, line: 'Climb or vault over {n} obstacles' },
  // ---- the modes (only offered while that mode is in the game and open to you)
  { id: 'mode', cat: 'town', who: 'guardB', icon: 'trophy', name: 'On the Board', text: 'The Challenge Board is not just for decoration. Pick anything on it, see it through to the end, win or lose.', goal: { ev: 'activity', n: 1 }, need: { group: 'challenges' }, line: 'Finish any challenge from the board' },
  { id: 'night', cat: 'town', who: 'guardA', icon: 'moon', name: 'Night Watch', text: 'The Long Night is where the Watch learns to breathe. Stand your ground through it for a while.', goal: { ev: 'activity', n: 1, act: 'night' }, need: { act: 'night' }, line: 'Finish a run of The Long Night' },
  { id: 'rival', cat: 'town', who: 'guardB', icon: 'swords', name: 'A Worthy Opponent', text: 'Somebody on the Ladder has been talking about you. Not nicely. Go and have a word, with blades.', goal: { ev: 'activity', n: 1, act: 'rival' }, need: { act: 'rival' }, line: 'Fight a duel on the Rival Ladder' },
  { id: 'trial', cat: 'town', who: 'v3', icon: 'medal', name: 'Show-Off', text: 'In my day we did trials before breakfast. Go on, earn a medal. Any colour. I will pretend not to be impressed.', goal: { ev: 'activity', n: 1, act: 'trial', medal: true }, need: { act: 'trial' }, line: 'Earn any medal in a trial' },
  { id: 'oath', cat: 'town', who: 'armorShop', icon: 'skull', name: 'Swear It Again', text: 'You beat it once. The Oath asks whether that was luck. I should like to know as well.', goal: { ev: 'activity', n: 1, act: 'oath' }, need: { act: 'oath' }, line: 'Fight a boss in the Oath of the Five' },
];
export const HERBS = { 1: 'sunbells', 2: 'ember poppies', 3: 'frost lilies', 4: 'bog stars', 5: 'storm asters' };
export const HERB_COL = { 1: 0xffd860, 2: 0xff7a3a, 3: 0x9fdcff, 4: 0x7affc0, 5: 0xb8a0ff };

/* ================= weekly quests ================= */
export const WEEKLY = [
  { id: 'w_kills', who: 'guardA', icon: 'swords', name: 'A Quiet Week', text: 'The Watch wants a quiet week at the Gate. You are how we get one.', goal: { ev: 'kill', n: 100 }, line: 'Defeat {n} creatures' },
  { id: 'w_fin', who: 'v2', icon: 'swords', name: 'The Talk of the Town', text: 'I am running low on good stories, dear. Give me a whole week of splendid endings.', goal: { ev: 'finish', n: 50 }, line: 'Perform {n} finishing moves' },
  { id: 'w_boss', who: 'guardB', icon: 'skull', name: 'Big Game', text: 'Bosses, plural. Same one five times? Fine. I am not counting. Rook is counting.', goal: { ev: 'boss', n: 5 }, when: (c) => c.beaten >= 1, line: 'Defeat {n} bosses, anywhere' },
  { id: 'w_parry', who: 'guardA', icon: 'shield', name: 'The Wall', text: 'A wall does not hit back. You do. Hold like the one and strike like the other.', goal: { ev: 'parry', n: 50 }, line: 'Parry {n} attacks' },
  { id: 'w_daily', who: 'beginnerShop', icon: 'scroll', name: 'Friend of the Town', text: 'You have been such a help lately. Keep it up this week and I am knitting you something.', goal: { ev: 'quest', n: 7 }, line: 'Finish {n} daily quests' },
  { id: 'w_modes', who: 'guardB', icon: 'trophy', name: 'Try Everything Once', text: 'Ten rounds off the Challenge Board. Win, lose, I do not care. Yes I do. Win.', goal: { ev: 'activity', n: 10 }, need: { group: 'challenges' }, line: 'Finish {n} challenges from the board' },
  { id: 'w_arms', who: 'weaponShop', icon: 'swords', name: 'The Full Collection', text: 'A true customer, I mean warrior, is at home with every blade. Show me four of them this week.', goal: { ev: 'killTypes', n: 4, mode: 'max' }, line: 'Defeat creatures with {n} different weapon types' },
  { id: 'w_herbs', who: 'v4', icon: 'leaf', name: 'The Big Bake', text: 'The whole plaza is coming for cake! I need flowers from out there, baskets of them.', goal: { ev: 'gather', n: 20 }, always: 'herbs', line: 'Pick {n} glowing flowers on any floor' },
];

/* ================= what they say when you hand one in ================= */
export const THANKS = {
  beginnerShop: ['Oh, you are a treasure. Sit down a moment. No? Then take this, and do up your collar.', 'All done? I knew it. I said to Brannoc, that one finishes things.', 'Thank you, love. That is one less thing for me to fuss over. I shall find another.'],
  weaponShop: ['Exquisite. If you were a sword, I would put you in the window.', 'Paid in full. And I never say that lightly.', 'Splendid work. Tell people where you bought the blade, hm?'],
  armorShop: ['Done, and done properly. Here.', 'Not a strap out of place. Well earned.', 'Good. The old garrison would have kept you.'],
  forge: ['HA! I knew you had it in you! Take it, take it!', 'That is how it is done! Did you hear me cheering? Everybody heard me cheering!', 'Beautiful! I would shake your hand but mine is on fire. A little. It is fine!'],
  courier: ['You DID it! I timed you! Okay, I forgot to time you. But it felt fast!', 'Wow wow wow! I am telling everybody! Here, this is yours!', 'Yes! Best partner ever! Do not tell the other partner. There is no other partner.'],
  guardA: ['Report received. Good work. The Watch pays its debts.', 'Clean and quiet. That is how I like it.', 'Noted in the book. With a star. I do not give out many stars.'],
  guardB: ['HA! Pay up, Rook! Oh, and you. Here is your share.', 'Look at you, all heroic. Go on, take it before I get jealous.', 'Knew it. I would have done it faster, mind. No I would not.'],
  v1: ['Is it done? It is DONE? Oh, thank goodness. I have not breathed since you left.', 'Thank you, thank you. I shall write it in the ledger. In the good ink.', 'You are very brave. I was very brave too. I stood right here the whole time.'],
  v2: ['Marvellous! Now tell me everything. Slowly. Leave nothing out.', 'I told them you would manage. I told ALL of them.', 'Oh, that is a good one. That will last me until supper. Here you are, dear.'],
  v3: ['Hmph. Not bad. In my day we did it in the dark. But not bad.', 'Done already? Well. Here. Do not spend it all on hats.', 'You remind me of me. Only slower. Go on, take it.'],
  v4: ['You wonderful thing! Eat something! At least take this!', 'Oh, brilliant! That calls for cake. Everything calls for cake.', 'Hooray! I would hug you, but I am all flour.'],
};
export const NUDGE = {   // you ask them how it is going
  beginnerShop: 'How is it going, love? No hurry at all.', weaponShop: 'Still at it? Quality takes time. I tell customers that daily.', armorShop: 'Not finished yet. Steady is fine.', forge: 'Not done yet? Then what are you standing here for? HA!',
  courier: 'Is it done? Is it done now? How about now?', guardA: 'Still open. Carry on.', guardB: 'Halfway there? Quarter? Did you start?', v1: 'It is not finished? No, no, take your time. I shall just worry quietly.', v2: 'Not yet? Then at least bring me some gossip.', v3: 'Take your time. I have got nothing but time.', v4: 'Any luck? You look hungry. Are you hungry?',
};

/* ================= deeds ================= */
// v(s, c) -> how far you are (s = counters of quests.js, c = character) ; n = goal ; title = what you may wear under your name ; tier 1..4 (marks 10 / 20 / 40 / 80)
const sum = (o) => { let n = 0; for (const k in o) n += o[k]; return n; };
const kinds = (o, min = 1) => { let n = 0; for (const k in o) if (o[k] >= min) n++; return n; };
export const DEED_MARKS = [0, 10, 20, 40, 80];
export const DEEDS = [
  // fighting
  { id: 'k1', tier: 1, icon: 'swords', name: 'First Steps', desc: 'Defeat 10 creatures', n: 10, v: (s) => s.kills },
  { id: 'k2', tier: 2, icon: 'swords', name: 'Getting the Hang of It', desc: 'Defeat 150 creatures', n: 150, v: (s) => s.kills, title: 'the Tested' },
  { id: 'k3', tier: 3, icon: 'swords', name: 'Nothing Left Standing', desc: 'Defeat 600 creatures', n: 600, v: (s) => s.kills, title: 'the Relentless' },
  { id: 'k4', tier: 4, icon: 'swords', name: 'A Thousand and One', desc: 'Defeat 1001 creatures', n: 1001, v: (s) => s.kills, title: 'Storm of Blades' },
  { id: 'p1', tier: 1, icon: 'shield', name: 'Clang!', desc: 'Parry 10 attacks', n: 10, v: (s) => s.parry },
  { id: 'p2', tier: 2, icon: 'shield', name: 'Good Ears', desc: 'Parry 100 attacks', n: 100, v: (s) => s.parry, title: 'the Unmoved' },
  { id: 'p3', tier: 4, icon: 'shield', name: 'The Wall of Emberhold', desc: 'Parry 500 attacks', n: 500, v: (s) => s.parry, title: 'Wall of Emberhold' },
  { id: 'f1', tier: 1, icon: 'swords', name: 'The End', desc: 'Perform 10 finishing moves', n: 10, v: (s) => s.fin },
  { id: 'f2', tier: 3, icon: 'swords', name: 'Seven Goodbyes', desc: 'Finishing moves with all 7 weapons', n: 7, v: (s) => kinds(s.fw), title: 'Master of Seven' },
  { id: 'c1', tier: 2, icon: 'target', name: 'Right Between the Eyes', desc: 'Land 100 critical or head hits', n: 100, v: (s) => s.crit, title: 'the Precise' },
  { id: 's1', tier: 2, icon: 'star', name: 'Fwoosh', desc: 'Use weapon skills 100 times', n: 100, v: (s) => s.skill },
  { id: 'st1', tier: 2, icon: 'armor', name: 'Untouchable', desc: 'Win 10 fights in a row unhurt', n: 10, v: (s) => s.streak, title: 'the Untouched' },
  { id: 'st2', tier: 4, icon: 'armor', name: 'Was Anybody There?', desc: 'Win 25 fights in a row unhurt', n: 25, v: (s) => s.streak, title: 'the Ghost' },
  { id: 'q1', tier: 1, icon: 'star', name: 'In a Hurry', desc: 'Defeat 3 creatures within 12 seconds', n: 1, v: (s) => s.quick },
  // weapons
  { id: 'wsw', tier: 2, icon: 'sword', name: 'Swordhand', desc: 'Defeat 60 creatures with a sword', n: 60, v: (s) => s.kw.sword || 0, title: 'Swordhand' },
  { id: 'wgs', tier: 2, icon: 'greatsword', name: 'Heavy Hitter', desc: 'Defeat 60 creatures with a greatsword', n: 60, v: (s) => s.kw.greatsword || 0, title: 'the Colossal' },
  { id: 'wdg', tier: 2, icon: 'dagger', name: 'Close Friends', desc: 'Defeat 60 creatures with a dagger', n: 60, v: (s) => s.kw.dagger || 0, title: 'the Quick' },
  { id: 'wsp', tier: 2, icon: 'spear', name: 'Keep Your Distance', desc: 'Defeat 60 creatures with a spear', n: 60, v: (s) => s.kw.spear || 0, title: 'the Far-Reaching' },
  { id: 'wax', tier: 2, icon: 'axe', name: 'Lumberjack', desc: 'Defeat 60 creatures with an axe', n: 60, v: (s) => s.kw.axe || 0, title: 'the Lumberjack' },
  { id: 'wkt', tier: 2, icon: 'katana', name: 'Falling Petals', desc: 'Defeat 60 creatures with a katana', n: 60, v: (s) => s.kw.katana || 0, title: 'the Silent Cut' },
  { id: 'wrp', tier: 2, icon: 'rapier', name: 'Making a Point', desc: 'Defeat 60 creatures with a rapier', n: 60, v: (s) => s.kw.rapier || 0, title: 'the Duellist' },
  // bosses and the climb
  { id: 'b1', tier: 1, icon: 'skull', name: 'Timber!', desc: 'Defeat Gnarlroot', n: 1, v: (s, c) => +c.did(1), title: 'Rootbreaker' },
  { id: 'b2', tier: 2, icon: 'skull', name: 'Fire Drill', desc: 'Defeat Vharka', n: 1, v: (s, c) => +c.did(2), title: 'Flamequencher' },
  { id: 'b3', tier: 2, icon: 'skull', name: 'Checkmate', desc: 'Defeat Queen Isveld', n: 1, v: (s, c) => +c.did(3), title: 'Crownbreaker' },
  { id: 'b4', tier: 3, icon: 'skull', name: 'Last Orders', desc: 'Defeat Old Sallow', n: 1, v: (s, c) => +c.did(4), title: 'Bellringer' },
  { id: 'b5', tier: 3, icon: 'skull', name: 'After the Storm', desc: 'Defeat Lord Caeric', n: 1, v: (s, c) => +c.did(5), title: 'Stormbreaker' },
  { id: 'bn', tier: 3, icon: 'skull', name: 'We Meet Again', desc: 'Defeat bosses 25 times', n: 25, v: (s) => s.boss, title: 'the Boss Hunter' },
  { id: 'bh', tier: 4, icon: 'skull', name: 'Flawless', desc: 'Defeat a boss without being hit once', n: 1, v: (s) => s.bossClean, title: 'the Flawless' },
  { id: 'bf', tier: 3, icon: 'skull', name: 'No Time to Chat', desc: 'Defeat a boss within 45 seconds', n: 1, v: (s) => s.bossFast, title: 'the Swift' },
  { id: 'l1', tier: 2, icon: 'up', name: 'Grown Up', desc: 'Reach level 20', n: 20, v: (s, c) => c.level },
  { id: 'l2', tier: 4, icon: 'up', name: 'As High as It Goes', desc: 'Reach level 50', n: 50, v: (s, c) => c.level, title: 'the Ascended' },
  // the board
  { id: 'd1', tier: 1, icon: 'scroll', name: 'Happy to Help', desc: 'Finish your first daily quest', n: 1, v: (s) => s.quests },
  { id: 'd2', tier: 3, icon: 'scroll', name: 'Everybody\'s Favourite', desc: 'Finish 30 daily quests', n: 30, v: (s) => s.quests, title: 'Friend of Emberhold' },
  { id: 'd3', tier: 2, icon: 'scroll', name: 'A Good Week', desc: 'Finish a weekly quest', n: 1, v: (s) => s.weekly },
  { id: 'a1', tier: 1, icon: 'trophy', name: 'Up for Anything', desc: 'Finish 3 different activities from the board', n: 3, v: (s) => kinds(s.act) },
  { id: 'a2', tier: 3, icon: 'trophy', name: 'Regular Customer', desc: 'Finish 40 activities', n: 40, v: (s) => sum(s.act), title: 'the Challenger' },
  { id: 'm1', tier: 2, icon: 'medal', name: 'All That Glitters', desc: 'Earn a gold medal', n: 1, v: (s) => s.gold, title: 'the Golden' },
  { id: 'm2', tier: 4, icon: 'medal', name: 'Treasury', desc: 'Earn gold medals in 6 different challenges', n: 6, v: (s) => kinds(s.golds), title: 'the Magnificent' },
  { id: 'n1', tier: 3, icon: 'moon', name: 'Until Morning', desc: 'The Long Night: gold or wave 15', n: 1, v: (s) => s.night, title: 'the Dawnbringer' },
  // town, craft, collection
  { id: 't1', tier: 1, icon: 'person', name: 'Town Gossip', desc: 'Talk to everybody in Emberhold', n: 11, v: (s) => kinds(s.talk) },
  { id: 'g1', tier: 1, icon: 'leaf', name: 'Green Fingers', desc: 'Pick 25 glowing flowers', n: 25, v: (s) => s.gather, title: 'the Gardener' },
  { id: 'h1', tier: 2, icon: 'hammer', name: 'Brannoc\'s Apprentice', desc: 'Upgrade items 25 times', n: 25, v: (s) => s.upg, title: 'the Tinkerer' },
  { id: 'x1', tier: 2, icon: 'book', name: 'Know Your Neighbours', desc: 'Meet every creature and boss in the Codex', n: 21, v: (s) => kinds(s.kt), title: 'the Scholar' },
  { id: 'x2', tier: 3, icon: 'book', name: 'Nice Collection', desc: 'Find 30 different weapons', n: 30, v: (s) => kinds(s.seen), title: 'the Collector' },
  { id: 'e1', tier: 2, icon: 'ember', name: 'Dressed for the Occasion', desc: 'Buy your first look', n: 1, v: (s) => s.looks },
  // secrets
  { id: 'z1', tier: 1, secret: true, icon: 'ember', name: 'It Is Not Soup', desc: 'Stand in lava until you are quite sure', n: 12, v: (s) => s.lava, title: 'the Lightly Toasted' },
  { id: 'z2', tier: 2, secret: true, icon: 'person', name: 'He Said Leave Him Be', desc: 'Bother Old Hobb 12 times', n: 12, v: (s) => s.talk.v3 || 0, title: 'Hobb\'s Favourite' },
  { id: 'z3', tier: 1, secret: true, icon: 'hammer', name: 'It Was Like That When I Got Here', desc: 'Hit the town with your weapon 40 times', n: 40, v: (s) => s.vandal, title: 'Public Nuisance' },
  { id: 'z4', tier: 2, secret: true, icon: 'up', name: 'Heroes Don\'t Stop', desc: 'Keep up with Wick for 20 seconds', n: 20, v: (s) => Math.floor(s.wick), title: 'Faster Than Wick' },
  { id: 'z5', tier: 1, secret: true, icon: 'shield', name: 'Ringside Seat', desc: 'Watch the guards spar for 2 minutes', n: 120, v: (s) => Math.floor(s.ringside), title: 'the Spectator' },
  { id: 'z6', tier: 1, secret: true, icon: 'moon', name: 'Nice View', desc: 'Look out from the cliff for a while', n: 40, v: (s) => Math.floor(s.view), title: 'the Dreamer' },
  { id: 'z7', tier: 3, secret: true, icon: 'sword', name: 'It\'s Not the Size of the Stick', desc: 'Defeat a boss with a beginner\'s weapon', n: 1, v: (s) => s.stick, title: 'Stick Fighter' },
];

/* ================= codex ================= */
export const LORE = {
  mossling: 'Grows wherever rain falls on a grudge. Collects clubs, buttons and other people\'s lunch.',
  bramblehog: 'The thorns are not on its back by accident. It rolls in brambles every morning, like brushing its hair.',
  thornwolf: 'Hunts in packs and waits its turn. It always crouches before it leaps. Wolves have manners.',
  mossbear: 'Sleeps so long that moss, mushrooms and once a small bird\'s nest grow on it. Hates being told.',
  ashcrawler: 'Drinks lava and sweats glass. Brannoc says the shells sing when they cool.',
  cinderimp: 'A spark that never learned to go out. Very proud of its little weapon.',
  slagbrute: 'What is left when a forge is forgotten and the fire is not. Slow, sad, enormous.',
  frostfang: 'Its breath freezes before its howl does. You often feel it first and hear it second.',
  rimesentinel: 'An empty suit of ice that still guards a door nobody remembers. It blocks out of habit.',
  snowhusk: 'Under all that snow is a yeti. Under the yeti, more snow. Nobody has got further.',
  boglurker: 'Sits under the water and counts. If you hear a number, step back.',
  reedwraith: 'Reeds, fog and somebody\'s last long sigh. Cut the reeds. The sigh finds its own way home.',
  mirefang: 'Has more teeth than it can count, and it has tried. Charges in a straight line and regrets nothing.',
  galeharpy: 'Dodges anything it sees coming. Commits to nothing. Laughs like a loose shutter.',
  stormknight: 'They swore to hold the spire until the storm passed. The storm never passed.',
  thundergolem: 'Built to catch lightning. Nobody told it to let go again.',
  gnarlroot: 'He was the forest\'s warden once. Then he went hollow, and something with roots moved in.',
  vharka: 'Mother of every fire in Cindervale. Her own lava burns her, and she has never forgiven it.',
  isveld: 'She won every duel and lost everybody to duel with. The crown is colder than the snow.',
  oldsallow: 'He rang the bell to warn the town of the flood. He is still ringing. The town is still under water.',
  caeric: 'The last lord of the Stormspire asked the sky for help. The sky said yes. That was the problem.',
};

/* ================= looks (Ember Marks) ================= */
// c = colour; c2 = second colour it drifts to; 'rainbow' runs through all of them
export const TRAILS = [
  { id: 'ember', name: 'Ember Wake', price: 60, c: '#ff7a2a' }, { id: 'frost', name: 'Frost Breath', price: 60, c: '#7fd0ff' }, { id: 'moss', name: 'Mossfall', price: 60, c: '#8ae05a' },
  { id: 'rose', name: 'Rose Petal', price: 90, c: '#ff7ab8' }, { id: 'dusk', name: 'Dusk Violet', price: 90, c: '#a878ff' }, { id: 'gold', name: 'Gilded Edge', price: 150, c: '#ffd24a', c2: '#ff9a2a' },
  { id: 'night', name: 'Ink of Night', price: 200, c: '#241a3a', c2: '#4a2a7a' }, { id: 'storm', name: 'Stormlight', price: 280, c: '#dff2ff', c2: '#5a8cff', f: 9 }, { id: 'aurora', name: 'Aurora', price: 450, c: '#4affb0', c2: '#b06aff', f: 1.6 }, { id: 'prism', name: 'Prismatic', price: 800, c: 'rainbow' },
];
export const KILLS = [
  { id: 'ember', name: 'Hearthfire', price: 80, c: '#ff8a3a' }, { id: 'frost', name: 'Glacier', price: 80, c: '#8fdcff' }, { id: 'moss', name: 'Firefly', price: 80, c: '#b8ff6a' }, { id: 'rose', name: 'Blossom', price: 120, c: '#ff8ac8' },
  { id: 'dusk', name: 'Twilight', price: 120, c: '#b88aff' }, { id: 'sea', name: 'Deep Water', price: 160, c: '#3ae0d0' }, { id: 'moon', name: 'Moonlight', price: 220, c: '#f0f4ff' }, { id: 'crown', name: 'Coronation', price: 350, c: '#ffd040', c2: '#ff7a3a', f: 5 }, { id: 'prism', name: 'Festival', price: 700, c: 'rainbow' },
];
export const GLOWS = [
  { id: 'ember', name: 'Coals', price: 120, c: '#ff6a20' }, { id: 'frost', name: 'Cold Snap', price: 120, c: '#6ac8ff' }, { id: 'moss', name: 'Glowmoss', price: 120, c: '#7ae050' }, { id: 'rose', name: 'Rosewater', price: 160, c: '#ff70b0' },
  { id: 'dusk', name: 'Violet Hour', price: 160, c: '#9a68ff' }, { id: 'sea', name: 'Tidewater', price: 200, c: '#30d8c0' }, { id: 'gold', name: 'Sunforged', price: 300, c: '#ffc840' }, { id: 'pulse', name: 'Heartbeat', price: 400, c: '#ff3a4a', c2: '#5a0a14', f: 5 }, { id: 'aurora', name: 'Northern Sky', price: 550, c: '#40ffa8', c2: '#a860ff', f: 1.4 }, { id: 'prism', name: 'Rainbow Steel', price: 800, c: 'rainbow' },
];
export const TITLES = [
  { id: 't_crumb', name: 'the Crumb Collector', price: 60 }, { id: 't_nap', name: 'the Well-Rested', price: 60 }, { id: 't_lost', name: 'Slightly Lost', price: 60 }, { id: 't_dram', name: 'the Dramatic', price: 90 }, { id: 't_chosen', name: 'Probably the Chosen One', price: 120 },
  { id: 't_tea', name: 'Keeper of Tea', price: 120 }, { id: 't_loud', name: 'Louder Than Brannoc', price: 150 }, { id: 't_leg', name: 'the Legend', price: 400 }, { id: 't_ember', name: 'Heart of the Ember', price: 600 },
];
export const TROPHIES = [   // the shelf in town: row 0 = top (bosses), 1 = modes, 2 = deeds
  { id: 'gnarlroot', name: 'Heartwood of Gnarlroot', how: 'Defeat Gnarlroot' }, { id: 'vharka', name: 'Vharka\'s Last Flame', how: 'Defeat Vharka' }, { id: 'isveld', name: 'The Pale Crown', how: 'Defeat Queen Isveld' }, { id: 'oldsallow', name: 'The Drowned Bell', how: 'Defeat Old Sallow' }, { id: 'caeric', name: 'Caeric\'s Lightning', how: 'Defeat Lord Caeric' },
  { id: 'night', name: 'The Night Lantern', how: 'The Long Night: gold medal or wave 15' }, { id: 'oath', name: 'The Oath Seal', how: 'Win an Oath of the Five' }, { id: 'rival', name: 'The Rival\'s Blades', how: 'Win 5 duels on the Rival Ladder' }, { id: 'trials', name: 'The Trial Medal', how: 'Gold in 3 trials' }, { id: 'versus', name: 'The Friendly Cup', how: 'Win a match in Versus' },
  { id: 'deeds10', name: 'Bronze Cup', how: 'Do 10 deeds' }, { id: 'deeds20', name: 'Silver Cup', how: 'Do 20 deeds' }, { id: 'deeds30', name: 'Gold Cup', how: 'Do 30 deeds' }, { id: 'codex', name: 'The Open Book', how: 'Meet every creature' }, { id: 'quests', name: 'The Honey Bun', how: 'Finish 30 daily quests' },
];
