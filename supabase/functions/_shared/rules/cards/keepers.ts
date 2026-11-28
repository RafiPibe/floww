import type { CardDef } from '../types.ts';

const k = (id: string, name: string, text: string): CardDef => ({ id: `k-${id}`, type: 'keeper', name, text });

export const KEEPERS: CardDef[] = [
  k('sword', 'Sword', 'Pointy end goes toward the trouble.'),
  k('shield', 'Shield', 'Dented, but loyal. Much like the squire.'),
  k('chariot', 'Chariot', 'Two wheels, no brakes, endless confidence.'),
  k('horse', 'Horse', 'Eats like a knight, runs like a rumour.'),
  k('crown', 'Crown', 'Heavy is the head. Also slightly itchy.'),
  k('castle', 'Castle', 'Drafty, damp, and worth every stone.'),
  k('lute', 'Lute', 'Knows four songs. Plays them all at once.'),
  k('ale', 'Ale', 'Brewed by monks, blessed by nobody.'),
  k('bread', 'Bread', 'Baked this morning. Or perhaps last Tuesday.'),
  k('gold', 'Gold', 'Shiny, heavy, and wanted by absolutely everyone.'),
  k('scroll', 'Scroll', 'Important words, rolled up so nobody reads them.'),
  k('torch', 'Torch', 'For dark corridors and dramatic entrances.'),
  k('banner', 'Banner', 'Wave it high so the enemy knows where to aim.'),
  k('map', 'Map', 'Here be dragons. Also, a decent inn.'),
  k('potion', 'Potion', 'Smells of cabbage. Cures nearly everything.'),
  k('jesters-hat', "Jester's Hat", 'The bells ring whether you like it or not.'),
  k('goose', 'Goose', 'Honks at kings. Fears no one.'),
  k('quill', 'Quill', 'Mightier than the sword, provided the sword is asleep.'),
  k('throne', 'Throne', 'The comfiest chair in the realm, by royal decree.'),
  k('dragon-egg', 'Dragon Egg', 'Warm to the touch. Occasionally it hiccups smoke.'),
];
