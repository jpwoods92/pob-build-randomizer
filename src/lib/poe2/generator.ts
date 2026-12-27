import { Rng } from '../rng.ts';
import { buildPoe2PobXml, encodePobCode } from './pob-export.ts';
import { generatePoe2PassiveTree, pickPoe2Archetype } from './tree.ts';
import type {
  Poe2BuildOptions,
  Poe2DamageStyle,
  Poe2DefenseStyle,
  Poe2GameData,
  Poe2GeneratedBuild,
} from './types.ts';

const DAMAGE_LABELS: Record<Poe2DamageStyle, string> = {
  attack: 'Attack',
  spell: 'Spell',
  minion: 'Minion',
  totem: 'Totem',
  dot: 'DoT',
};

const DEFENSE_LABELS: Record<Poe2DefenseStyle, string> = {
  armour: 'Armour',
  evasion: 'Evasion',
  es: 'ES',
  hybrid: 'Hybrid',
};

function makeTitle(
  ascName: string,
  damageStyle: Poe2DamageStyle,
  defenseStyle: Poe2DefenseStyle,
): string {
  return `${DEFENSE_LABELS[defenseStyle]} ${DAMAGE_LABELS[damageStyle]} ${ascName}`;
}

async function finalizePoe2Build(
  data: Poe2GameData,
  partial: Omit<Poe2GeneratedBuild, 'xml' | 'pobCode'>,
): Promise<Poe2GeneratedBuild> {
  const xml = buildPoe2PobXml(partial, data.tree);
  const pobCode = await encodePobCode(xml);
  return { ...partial, xml, pobCode };
}

export async function generatePoe2Build(
  data: Poe2GameData,
  opts: Poe2BuildOptions,
): Promise<Poe2GeneratedBuild> {
  const options: Poe2BuildOptions = { ...opts };
  const rng = new Rng(options.seed);
  const selection = pickPoe2Archetype(data.tree, options, rng.fork('archetype'));
  const tree = generatePoe2PassiveTree(data.tree, options, selection, rng.fork('tree'));
  const title = makeTitle(selection.ascendancy.name, selection.damageStyle, selection.defenseStyle);

  return finalizePoe2Build(data, {
    options,
    classData: selection.classData,
    ascendancy: selection.ascendancy,
    damageStyle: selection.damageStyle,
    defenseStyle: selection.defenseStyle,
    title,
    tree,
  });
}

export async function rerollPoe2Tree(
  data: Poe2GameData,
  build: Poe2GeneratedBuild,
  rerollSeed: string,
): Promise<Poe2GeneratedBuild> {
  const rng = new Rng(rerollSeed);
  const selection = {
    classData: build.classData,
    ascendancy: build.ascendancy,
    damageStyle: build.damageStyle,
    defenseStyle: build.defenseStyle,
  };
  const tree = generatePoe2PassiveTree(data.tree, build.options, selection, rng);
  return finalizePoe2Build(data, {
    options: { ...build.options },
    classData: build.classData,
    ascendancy: build.ascendancy,
    damageStyle: build.damageStyle,
    defenseStyle: build.defenseStyle,
    title: build.title,
    tree,
  });
}
