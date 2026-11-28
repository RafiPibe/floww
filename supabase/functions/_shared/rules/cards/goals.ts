import type { CardDef } from '../types.ts';

const g = (id: string, name: string, a: string, b: string, text: string): CardDef => ({
  id: `g-${id}`, type: 'goal', name, text, goal: { kind: 'pair', cards: [a, b] },
});

export const GOALS: CardDef[] = [
  g('sword-and-shield', 'Sword and Shield', 'k-sword', 'k-shield', 'Have the Sword and the Shield. A knight, fully dressed.'),
  g('charge', 'Charge!', 'k-sword', 'k-chariot', 'Have the Sword and the Chariot. Point and roll.'),
  g('goose-knight', 'Goose Knight', 'k-goose', 'k-sword', 'Have the Goose and the Sword. The fiercest knight in the land honks.'),
  g('slay-the-dragon', 'Slay the Dragon', 'k-sword', 'c-dragon', 'Have the Sword and the Dragon. The Dragon does not stop you winning this one.'),
  g('the-feast', 'The Feast', 'k-ale', 'k-bread', 'Have the Ale and the Bread. Pull up a bench.'),
  g('minstrels-night', "Minstrel's Night", 'k-lute', 'k-ale', 'Have the Lute and the Ale. The songs improve with every mug.'),
  g('royal-decree', 'Royal Decree', 'k-crown', 'k-scroll', 'Have the Crown and the Scroll. Hear ye, hear ye.'),
  g('long-live-the-king', 'Long Live the King', 'k-crown', 'k-throne', 'Have the Crown and the Throne. Sit down, Your Majesty.'),
  g('royal-treasury', 'Royal Treasury', 'k-crown', 'k-gold', 'Have the Crown and the Gold. Counting coins is a royal duty.'),
  g('treasure-hunt', 'Treasure Hunt', 'k-map', 'k-gold', 'Have the Map and the Gold. X marked the spot after all.'),
  g('golden-goose', 'Golden Goose', 'k-goose', 'k-gold', 'Have the Goose and the Gold. It will not say where it got it.'),
  g('alchemists-gold', "Alchemist's Gold", 'k-potion', 'k-gold', 'Have the Potion and the Gold. Lead was never this exciting.'),
  g('fortress', 'Fortress', 'k-castle', 'k-shield', 'Have the Castle and the Shield. Let them knock.'),
  g('war-banner', 'War Banner', 'k-banner', 'k-shield', 'Have the Banner and the Shield. Rally to the flappy cloth.'),
  g('throne-room', 'Throne Room', 'k-throne', 'k-castle', 'Have the Throne and the Castle. Every castle needs a good chair.'),
  g('night-watch', 'Night Watch', 'k-torch', 'k-castle', 'Have the Torch and the Castle. Someone has to stay up.'),
  g('court-jester', 'Court Jester', 'k-jesters-hat', 'k-lute', "Have the Jester's Hat and the Lute. Jokes, now with accompaniment."),
  g('royal-court', 'Royal Court', 'k-throne', 'k-jesters-hat', "Have the Throne and the Jester's Hat. Someone must laugh at the king's jokes."),
  g('knight-errant', 'Knight Errant', 'k-horse', 'k-banner', 'Have the Horse and the Banner. Off to wander nobly.'),
  g('cavalry', 'Cavalry', 'k-horse', 'k-chariot', 'Have the Horse and the Chariot. Hooves and wheels, thundering.'),
  g('pilgrimage', 'Pilgrimage', 'k-map', 'k-horse', 'Have the Map and the Horse. A long road, a sore saddle.'),
  g('wild-goose-chase', 'Wild Goose Chase', 'k-goose', 'k-chariot', 'Have the Goose and the Chariot. The goose is winning.'),
  g('scribes-desk', "Scribe's Desk", 'k-quill', 'k-scroll', 'Have the Quill and the Scroll. Mind the ink blots.'),
  g('love-ballad', 'Love Ballad', 'k-lute', 'k-quill', 'Have the Lute and the Quill. Rhymes with "heart", eventually.'),
  g('spellbook', 'Spellbook', 'k-scroll', 'k-potion', 'Have the Scroll and the Potion. Read the label first.'),
  g('healers-remedy', "Healer's Remedy", 'k-potion', 'k-bread', 'Have the Potion and the Bread. Take with food.'),
  g('into-the-catacombs', 'Into the Catacombs', 'k-map', 'k-torch', 'Have the Map and the Torch. Do not touch the skulls.'),
  g('hatching-fire', 'Hatching Fire', 'k-dragon-egg', 'k-torch', 'Have the Dragon Egg and the Torch. Keep it warm. Stand back.'),
  g('dragon-rider', 'Dragon Rider', 'k-dragon-egg', 'k-horse', 'Have the Dragon Egg and the Horse. The horse is not thrilled.'),
  {
    id: 'g-dragons-hoard', type: 'goal', name: "Dragon's Hoard",
    text: 'Have 5 or more Keepers in front of you. Creepers do not count. Greed is a virtue today.',
    goal: { kind: 'keeper-count', min: 5 },
  },
];
