import type { NationDef, QuipCategory } from './Types';

export const ROSTER: readonly NationDef[] = [
  {
    id: 'poland',
    name: 'Poland',
    shape: 'sphere',
    accessory: 'plunger',
    upsideDown: true,
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['Polan into artillery!', 'Plunger away!'],
      hurt: ['kurwa!', 'ow! my clay!'],
      drown: ['cannot into swim!', 'blub kurwa!'],
      victory: ['Polan can into victory!', 'still cannot into space!'],
      crate: ['free toilet!', 'gib supply!'],
    },
  },
  {
    id: 'usa',
    name: 'USA',
    shape: 'sphere',
    accessory: 'sunglasses',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['FREEDOM!', 'delivering democracy!'],
      hurt: ['ouch! need healthcare!', 'who touched my oil?!'],
      drown: ['is this oil?!', 'navy seals help!'],
      victory: ['MISSION ACCOMPLISHED!', 'USA! USA!'],
      crate: ['need oil!', 'tactical care package!'],
    },
  },
  {
    id: 'uk',
    name: 'UK',
    shape: 'sphere',
    accessory: 'tophat_monocle',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['tally ho!', 'fire for Queen and tea!'],
      hurt: ['blimey!', 'spilled my tea!'],
      drown: ['rule the waves...?', 'most unseemly!'],
      victory: ['jolly good!', 'rather splendid show!'],
      crate: ['ah, splendid rations!', 'tea delivery!'],
    },
  },
  {
    id: 'france',
    name: 'France',
    shape: 'sphere',
    accessory: 'beret',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['hon hon!', 'le boom magnifique!'],
      hurt: ['sacré bleu!', 'mon baguette!'],
      drown: ['zut alors!', 'sinking with style!'],
      victory: ['vive la victoire!', 'c’est magnifique!'],
      crate: ['ah, fresh croissants!', 'merci supply!'],
    },
  },
  {
    id: 'germany',
    name: 'Germany',
    shape: 'sphere',
    accessory: 'pickelhaube',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['ordnung!', 'feuer frei!'],
      hurt: ['ach nein!', 'das ist inefficient!'],
      drown: ['nicht gut!', 'U-boot mode!'],
      victory: ['wörk wörk!', 'efficiency prevails!'],
      crate: ['gut! logistical supply!', 'efficient crate!'],
    },
  },
  {
    id: 'russia',
    name: 'Russia',
    shape: 'sphere',
    accessory: 'ushanka',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['xaxaxa!', 'from motherland with love!'],
      hurt: ['cyka!', 'blyat!'],
      drown: ['cold water nothing!', 'glug xaxa!'],
      victory: ['stronk!', 'is our clay now!'],
      crate: ['vodka ration!', 'da, supply!'],
    },
  },
  {
    id: 'japan',
    name: 'Japan',
    shape: 'sphere',
    accessory: 'headband',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['ikuzo!', 'kamehame-boom!'],
      hurt: ['nani?!', 'itai!!'],
      drown: ['yamete!', 'blub desu!'],
      victory: ['sugoi!', 'kawaii victory!'],
      crate: ['bento box!', 'arigato!'],
    },
  },
  {
    id: 'italy',
    name: 'Italy',
    shape: 'sphere',
    accessory: 'chefhat',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['spicy meatball!', 'al dente blast!'],
      hurt: ['mamma mia!', 'my pizza!'],
      drown: ['mamma mia blub!', 'no swimming after pasta!'],
      victory: ['bellissimo!', 'pasta power!'],
      crate: ['fresh mozzarella!', 'grazie!'],
    },
  },
  {
    id: 'brazil',
    name: 'Brazil',
    shape: 'sphere',
    accessory: 'none',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['huehuehue!', 'golazo incoming!'],
      hurt: ['ai caramba!', 'hue... ow!'],
      drown: ['hueblub!', 'too much beach!'],
      victory: ['gibe clay!', 'huehuehue champion!'],
      crate: ['gibe crate pls!', 'huehue loot!'],
    },
  },
  {
    id: 'canada',
    name: 'Canada',
    shape: 'sphere',
    accessory: 'coonskin',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['sorry aboot this!', 'maple fury, eh!'],
      hurt: ['oof sorry!', 'ow, sorry!'],
      drown: ['sorry ocean!', 'cold as hockey ice!'],
      victory: ['sorry eh!', 'good game, bud!'],
      crate: ['maple syrup!', 'thanks, eh!'],
    },
  },
  {
    id: 'sweden',
    name: 'Sweden',
    shape: 'sphere',
    accessory: 'viking',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['börk börk!', 'Valhalla express!'],
      hurt: ['aj börk!', 'dropped my allen wrench!'],
      drown: ['longship sinking!', 'börk blub!'],
      victory: ['ikea!', 'börk supremacy!'],
      crate: ['flat-pack crate!', 'meatballs!'],
    },
  },
  {
    id: 'ukraine',
    name: 'Ukraine',
    shape: 'sphere',
    accessory: 'none',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['slava!', 'sunflower delivery!'],
      hurt: ['oy!', 'cannot break clay!'],
      drown: ['cold sea!', 'tractor where?!'],
      victory: ['slava victory!', 'clay defended!'],
      crate: ['gib salo!', 'borscht supply!'],
    },
  },
  {
    id: 'israel',
    name: 'Israel',
    shape: 'cube',
    accessory: 'none',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['4D physics!', 'hypercube trajectory!'],
      hurt: ['oy vey!', 'my vertices!'],
      drown: ['cubes do not float!', 'quantum splash!'],
      victory: ['shalom!', '4D chess complete!'],
      crate: ['tactical tesseract!', 'mazel tov!'],
    },
  },
  {
    id: 'kazakhstan',
    name: 'Kazakhstan',
    shape: 'brick',
    accessory: 'none',
    capsuleRadius: 1.5,
    capsuleHeight: 2.0,
    quips: {
      fire: ['greatest potassium!', 'brick artillery!'],
      hurt: ['brick stronk!', 'minor chip in brick!'],
      drown: ['heavy potassium!', 'brick sinks fast!'],
      victory: ['number one exporter!', 'brick stronk forever!'],
      crate: ['pure potassium!', 'very nice!'],
    },
  },
  {
    id: 'nepal',
    name: 'Nepal',
    shape: 'pennant',
    accessory: 'none',
    capsuleRadius: 1.25,
    capsuleHeight: 2.5,
    quips: {
      fire: ['RAWR!', 'MOUNTAIN CHOMP!'],
      hurt: ['GRRR!', 'HISSSS!'],
      drown: ['WET RAWR!', 'ANGRY BUBBLES!'],
      victory: ['VICTORY RAWR!', 'ROAR!!'],
      crate: ['NOM NOM CRATE!', 'RAWR LOOT!'],
    },
  },
  {
    id: 'reichtangle',
    name: 'Reichtangle',
    shape: 'slab',
    accessory: 'none',
    capsuleRadius: 1.2,
    capsuleHeight: 3.2,
    quips: {
      fire: ['guten tag...', 'anschluss zeit...'],
      hurt: ['unacceptable...', 'störungsfall...'],
      drown: ['kleines problem...', 'blub... guten tag...'],
      victory: ['alles ist anschluss...', 'ordnung restored...'],
      crate: ['requisitioned...', 'gut...'],
    },
  },
];

const ROSTER_BY_ID = new Map<string, NationDef>(ROSTER.map((nation) => [nation.id, nation]));

/**
 * Look up a canon nation definition by its ID.
 * Throws a clear Error if the ID does not exist in ROSTER.
 */
export function getNationDef(id: string): NationDef {
  const nation = ROSTER_BY_ID.get(id);
  if (!nation) {
    throw new Error(`Unknown nation ID: "${id}"`);
  }
  return nation;
}

/**
 * Deterministically pick a comic quip for a nation and event category.
 */
export function pickQuip(nationId: string, category: QuipCategory, rng: () => number): string {
  const nation = getNationDef(nationId);
  const options = nation.quips[category];
  if (options.length === 0) {
    return '...';
  }
  const index = Math.min(options.length - 1, Math.max(0, Math.floor(rng() * options.length)));
  return options[index];
}

/**
 * Display names for a team's balls: the nation name, numbered from the second
 * repeat on (['poland','usa','poland'] -> ['Poland','USA','Poland 2']).
 */
export function ballNames(nationIds: readonly string[]): string[] {
  const counts = new Map<string, number>();
  return nationIds.map((id) => {
    const n = (counts.get(id) ?? 0) + 1;
    counts.set(id, n);
    const name = getNationDef(id).name;
    return n === 1 ? name : `${name} ${n}`;
  });
}
