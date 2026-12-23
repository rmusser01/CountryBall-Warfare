import type { CustomCountry, NationDef, QuipCategory } from './Types';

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
  {
    id: 'spain',
    name: 'Spain',
    shape: 'sphere',
    accessory: 'montera',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['olé!', '¡La Tomatina!'],
      hurt: ['¡ay, mi paella!', '¡qué dolor!'],
      drown: ['paella overboard!', 'glub... olé?'],
      victory: ['¡olé olé olé!', 'tiki-taka victory!'],
      crate: ['paella delivery!', '¡gracias!'],
    },
  },
  {
    id: 'mexico',
    name: 'Mexico',
    shape: 'sphere',
    accessory: 'sombrero',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['¡ándale!', 'extra spicy delivery!'],
      hurt: ['¡ay ay ay!', 'my taco!'],
      drown: ['too much salsa!', 'glub... ¡ay!'],
      victory: ['¡viva México!', 'fiesta time!'],
      crate: ['piñata!', 'tacos for everyone!'],
    },
  },
  {
    id: 'netherlands',
    name: 'Netherlands',
    shape: 'sphere',
    accessory: 'tulip_clogs',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['tulip launcher!', 'going Dutch on you!'],
      hurt: ['my clogs!', 'au, mijn kaas!'],
      drown: ['below sea level anyway!', 'build a dam!'],
      victory: ['lekker!', 'orange wins!'],
      crate: ['stroopwafels!', 'cheese wheel!'],
    },
  },
  {
    id: 'switzerland',
    name: 'Switzerland',
    shape: 'sphere',
    accessory: 'army_knife',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['precision-engineered!', 'perfectly on time!'],
      hurt: ['that was not neutral!', 'my watch!'],
      drown: ['landlocked, help!', 'chocolate is melting!'],
      victory: ['neutral... and winning!', 'right on schedule!'],
      crate: ['chocolate!', 'secret vault crate!'],
    },
  },
  {
    id: 'greece',
    name: 'Greece',
    shape: 'sphere',
    accessory: 'laurel',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['this is philosophy!', 'olive barrage!'],
      hurt: ['opa... ow!', 'my columns!'],
      drown: ['Poseidon, help!', 'glub... opa?'],
      victory: ['opa!', 'Olympic gold!'],
      crate: ['feta delivery!', 'gyros for all!'],
    },
  },
  {
    id: 'turkey',
    name: 'Turkey',
    shape: 'sphere',
    accessory: 'fez',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['kebab express!', 'delight incoming!'],
      hurt: ['my fez!', 'ow, my çay!'],
      drown: ['Bosphorus too deep!', 'glub glub çay!'],
      victory: ['sultan of victory!', 'çay for everyone!'],
      crate: ['baklava!', 'fresh simit!'],
    },
  },
  {
    id: 'egypt',
    name: 'Egypt',
    shape: 'sphere',
    accessory: 'nemes',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['pyramid power!', 'sandstorm incoming!'],
      hurt: ['my pyramids!', 'curse of the clay!'],
      drown: ['the Nile is wet!', 'in de-Nile!'],
      victory: ['eternal glory!', 'pharaoh approves!'],
      crate: ['treasure of the tomb!', 'koshari!'],
    },
  },
  {
    id: 'india',
    name: 'India',
    shape: 'sphere',
    accessory: 'cricket_bat',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['howzat!', 'six runs!'],
      hurt: ['arey!', 'that was a no-ball!'],
      drown: ['monsoon season!', 'rain stopped play!'],
      victory: ['century scored!', 'jai ho!'],
      crate: ['chai time!', 'samosa supply!'],
    },
  },
  {
    id: 'australia',
    name: 'Australia',
    shape: 'sphere',
    accessory: 'cork_hat',
    upsideDown: true,
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['crikey!', "g'day, incoming!"],
      hurt: ['strewth!', 'drop bear got me!'],
      drown: ['saltwater croc!', 'glub, mate!'],
      victory: ['good on ya!', 'no worries, mate!'],
      crate: ['vegemite!', 'snag on the barbie!'],
    },
  },
  {
    id: 'south_korea',
    name: 'South Korea',
    shape: 'sphere',
    accessory: 'headset',
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips: {
      fire: ['gg ez!', 'skill shot!'],
      hurt: ['aigoo!', 'lag! that was lag!'],
      drown: ['need respawn!', 'glub... aigoo!'],
      victory: ['GG WP!', 'fighting!'],
      crate: ['kimchi supply!', 'loot box!'],
    },
  },
];

const ROSTER_BY_ID = new Map<string, NationDef>(ROSTER.map((nation) => [nation.id, nation]));

export const CUSTOM_NATION_RE = /^c_[A-Za-z0-9_-]{1,64}$/;
export const isCustomNationId = (id: string): boolean => CUSTOM_NATION_RE.test(id);
export const customNationId = (libraryId: string): string => 'c_' + libraryId;

export const GENERIC_QUIPS: Record<QuipCategory, readonly string[]> = {
  fire: ['Incoming!', 'Say cheese!', 'Special delivery!'],
  hurt: ['Ouch!', 'Hey, rude!', 'That tickled... badly!'],
  drown: ['Blub blub...', 'I forgot my floaties!', 'Splash landing!'],
  victory: ['Flag up!', 'Easy peasy!', 'Who is the champ?'],
  crate: ['Ooh, a present!', 'Finders keepers!', 'Shiny!'],
};

const PLACEHOLDER: CustomCountry = { name: 'Unknown', accessory: 'none', quips: {} };

function fromCustom(id: string, c: CustomCountry): NationDef {
  const quips = { ...GENERIC_QUIPS };
  for (const cat of Object.keys(GENERIC_QUIPS) as QuipCategory[]) {
    const own = c.quips[cat];
    if (own && own.length > 0) quips[cat] = own;
  }
  return {
    id,
    name: c.name,
    shape: 'sphere',
    accessory: c.accessory,
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    quips,
  };
}

/** Pure lookup: built-in, then `custom[id]`, then a placeholder for custom-syntax ids. */
export function resolveNation(
  id: string,
  custom?: Readonly<Record<string, CustomCountry>>,
): NationDef {
  const nation = ROSTER_BY_ID.get(id);
  if (nation) return nation;
  const def = custom && Object.hasOwn(custom, id) ? custom[id] : undefined;
  if (def) return fromCustom(id, def);
  if (isCustomNationId(id)) return fromCustom(id, PLACEHOLDER);
  throw new Error(`Unknown nation ID: "${id}"`);
}

// Client-only registry for UI/render lookups; game logic must pass its match's customNations instead.
const registry: Record<string, CustomCountry> = {};
let hiddenFlags = new Set<string>();
/** Merges per id (last write wins); entries always hold the full definition. */
export function registerCustomNations(defs: Readonly<Record<string, CustomCountry>>): void {
  Object.assign(registry, defs);
}
/** Removes just these ids (the editor preview's draft nation), leaving the rest registered. */
export function unregisterCustomNations(ids: Iterable<string>): void {
  for (const id of ids) delete registry[id];
}
/** Drops every registered definition and hidden flag (tests). */
export function clearCustomNations(): void {
  for (const k of Object.keys(registry)) delete registry[k];
  hiddenFlags = new Set();
}
/** Ids whose flag is hidden (other players' media is off): getCustomFlag returns undefined for them. */
export function setHiddenCustomFlags(ids: Iterable<string>): void {
  hiddenFlags = new Set(ids);
}

/** Uploaded flag asset id of a registered custom nation, if any and not hidden. */
export function getCustomFlag(id: string): string | undefined {
  return hiddenFlags.has(id) ? undefined : registry[id]?.flag;
}

/** Registered definitions for the given ids (unregistered/built-in ids are skipped). */
export function registeredCustomNations(ids: readonly string[]): Record<string, CustomCountry> {
  const out: Record<string, CustomCountry> = {};
  for (const id of ids) if (Object.hasOwn(registry, id)) out[id] = registry[id];
  return out;
}

/** Look up a nation definition by ID (built-ins plus the client registry). */
export function getNationDef(id: string): NationDef {
  return resolveNation(id, registry);
}

/**
 * Deterministically pick a comic quip for a nation and event category.
 */
export function pickQuip(
  nationId: string,
  category: QuipCategory,
  rng: () => number,
  custom: Readonly<Record<string, CustomCountry>>,
): string {
  const nation = resolveNation(nationId, custom);
  const options = nation.quips[category];
  if (options.length === 0) {
    return '...';
  }
  const index = Math.min(options.length - 1, Math.max(0, Math.floor(rng() * options.length)));
  return options[index];
}

export const MAX_BALL_NAME_LEN = 14;

/**
 * Display names for a team's balls. A non-blank custom name (trimmed, cut to
 * MAX_BALL_NAME_LEN) is used as is; the rest get the nation name, numbered from
 * the second repeat on among unnamed balls of that country
 * (['poland','usa','poland'] -> ['Poland','USA','Poland 2']).
 */
export function ballNames(
  nationIds: readonly string[],
  names?: readonly (string | undefined)[],
  custom?: Readonly<Record<string, CustomCountry>>,
): string[] {
  const counts = new Map<string, number>();
  return nationIds.map((id, i) => {
    const own = names?.[i]?.trim().slice(0, MAX_BALL_NAME_LEN).trim();
    if (own) return own;
    const n = (counts.get(id) ?? 0) + 1;
    counts.set(id, n);
    const name = (custom ? resolveNation(id, custom) : getNationDef(id)).name;
    return n === 1 ? name : `${name} ${n}`;
  });
}
